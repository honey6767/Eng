import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { prepController } from '@/services/prep';
import { fetchAiUsage } from '@/services/integrations/aiClient';
import type { AiUsageResponse } from '@/types/aiApi';
import type { PrepSnapshot } from '@/services/prep/prepController';
import type { PrepRow, PrepStage } from '@/services/prep/prepRunner';
import type { KeySentence } from '@/types/models';
import { daySentenceLabel, daySentenceProblem, DAY_SENTENCE_MAX, excludedDaySentences, includedDaySentences, isOriginalCandidate, isSubtitleNumbered, isVideoNumbered } from '@/services/days/daySeries';
import { normalizeExpressionKey } from '@/utils/text';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

/** 학습 자료 자동 생성 상태 (영상 등록 → 자동 대기열 → 순차 생성 → 저장) */

/** 오늘 Gemini 사용량 (읽기 전용 조회 — Gemini를 부르지 않음). 대기열 상태가 바뀔 때 다시 읽는다 */
function useAiUsage(dep: unknown): AiUsageResponse | null {
  const [usage, setUsage] = useState<AiUsageResponse | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchAiUsage().then((u) => alive && setUsage(u));
    return () => {
      alive = false;
    };
  }, [dep]);
  return usage;
}

const resetLabel = (iso: string) => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function UsageLine({ usage }: { usage: AiUsageResponse | null }) {
  if (!usage) return null;
  const left = Math.max(0, usage.dailyRequests - usage.requests);
  return (
    <p className="text-xs text-muted" data-testid="prep-usage">
      오늘 Gemini 요청 {usage.requests}/{usage.dailyRequests}회 (남은 {left}회) · 자동 준비 {usage.auto?.used ?? 0}/{usage.auto?.cap ?? usage.dailyRequests}회
      {usage.resetAt && ` · 초기화 ${resetLabel(usage.resetAt)}`}
    </p>
  );
}

export function usePrep(): PrepSnapshot {
  const [snap, setSnap] = useState<PrepSnapshot>(prepController.getSnapshot());
  useEffect(() => {
    const off = prepController.subscribe(setSnap);
    void prepController.refresh();
    return off;
  }, []);
  // 진행 중이면 경과 시간 표시를 위해 1초마다 다시 그림
  const [, tick] = useState(0);
  useEffect(() => {
    if (snap.status.kind !== 'running') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [snap.status.kind]);
  return snap;
}

export const STAGE_LABEL: Record<PrepStage, string> = { transcript: '자막', pack: '문장·Chunk·대화문', daypack: '공통 Chunk·대화문', dayuser: 'Day 자료', daysentences: 'Day 번호 문장 찾기', done: '완료' };

const elapsed = (since: string) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(since)) / 1000));
  return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`;
};
const when = (iso: string) => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function StatusLine({ snap }: { snap: PrepSnapshot }) {
  const st = snap.status;
  if (st.kind === 'running')
    return (
      <p className="text-sm" data-testid="prep-running">
        <Badge tone="brand">생성 중</Badge> <b>{st.title}</b> · {STAGE_LABEL[st.stage]} · {elapsed(st.since)}
        {st.note && <span className="mt-0.5 block text-xs text-subtle">{st.note}</span>}
      </p>
    );
  if (st.kind === 'paused' && st.code === 'stopped')
    return (
      <div role="status" className="rounded-2xl bg-warn-soft p-3 text-sm text-warn" data-testid="prep-paused">
        <p>멈춤 — {st.message}</p>
        <Button className="mt-2" size="sm" variant="secondary" onClick={() => void prepController.continueQueue()} data-testid="prep-continue">
          이어서 만들기
        </Button>
      </div>
    );
  if (st.kind === 'paused')
    return (
      <p role="status" className="rounded-2xl bg-warn-soft p-3 text-sm text-warn" data-testid="prep-paused">
        잠시 멈춤{st.httpStatus ? ` · HTTP ${st.httpStatus}` : ''} · {st.code} — {st.message}
        {st.until && ` (${when(st.until)} 이후 앱을 열면 이어서 해요)`}
      </p>
    );
  if (st.kind === 'other_tab') return <p className="text-sm text-muted">다른 탭에서 자료를 만드는 중이에요.</p>;
  return null;
}

/** 자료 생성 상태 카드 — full이면 실패 목록·다시 시도·기존 영상 시작 버튼까지 */
export function PrepStatusCard({ full = false }: { full?: boolean }) {
  const snap = usePrep();
  const usage = useAiUsage(`${snap.status.kind}:${snap.summary?.ready ?? 0}:${snap.summary?.failed ?? 0}`);
  const s = snap.summary;
  if (!s || (s.total === 0 && s.day.total === 0)) return null;
  if (!full && s.queued === 0 && s.failed === 0 && snap.status.kind !== 'running' && snap.status.kind !== 'paused') return null;
  // 실패·건너뜀 목록과 '실패만 다시 시도'는 일반 영상만 (Day 영상은 각 영상의 'Day 자료 만들기')
  const failed = snap.rows.filter((r) => r.series === 'general' && r.status === 'failed');
  const skipped = snap.rows.filter((r) => r.series === 'general' && r.status === 'skipped');
  const notStarted = !snap.state?.allStarted && s.notQueued > 0;
  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="prep-status">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold text-ink">학습 자료 자동 생성</p>
        {!full && (
          <Link to="/extraction" className="text-sm font-semibold text-brand">
            자세히
          </Link>
        )}
      </div>
      <p className="text-sm text-muted" data-testid="prep-counts">
        일반 영상 · 완료 {s.ready} · 대기 {s.queued} · 실패 {s.failed}
        {s.skipped > 0 && ` · 건너뜀 ${s.skipped}`}
        {s.notQueued > 0 && ` · 시작 전 ${s.notQueued}`}
      </p>
      {s.day.total > 0 && (
        <p className="text-sm text-muted" data-testid="prep-day-counts">
          Day 1~100 · 완료 {s.day.done}
          {s.day.finding > 0 && ` · 문장 찾는 중 ${s.day.finding}`}
          {` · 문장 입력 전 ${s.day.noSentences}`}
          {s.day.canMake > 0 && ` · 만들 수 있음 ${s.day.canMake}`}
          {s.day.queued > 0 && ` · 만드는 중 ${s.day.queued}`}
          {s.day.failed > 0 && ` · 실패 ${s.day.failed}`}
          <span className="block text-xs text-subtle">
            문장이 없는 Day 영상은 Gemini가 영상을 보고 번호 문장을 자동으로 찾아요 (하루 자동 몫 안에서 차례대로). 대화문은 찾은 문장을 확인한 뒤 영상 화면의 ‘Day 자료 만들기’로 만들어요.
          </span>
        </p>
      )}
      <StatusLine snap={snap} />
      {full && <UsageLine usage={usage} />}
      {full && notStarted && (
        <div className="rounded-2xl bg-canvas p-3">
          <p className="text-sm">
            이미 등록된 일반 영상 <b>{s.notQueued}개</b>는 아직 자료를 만들지 않았어요. 한 번 누르면 이후에는 하루 사용 한도 안에서 자동으로 차례대로 만들어요 (Day 1~100 영상은 제외).
          </p>
          <Button className="mt-2" size="sm" onClick={() => void prepController.startAll()} data-testid="prep-start-all">
            기존 영상 자료 만들기 시작
          </Button>
        </div>
      )}
      {full && failed.length > 0 && (
        <section data-testid="prep-failed">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold">실패 {failed.length}개</p>
            <Button size="sm" variant="secondary" onClick={() => void prepController.retryFailed()} data-testid="prep-retry-all">
              실패만 다시 시도
            </Button>
          </div>
          <ul className="divide-y divide-line rounded-2xl border border-line">
            {failed.map((r) => (
              <FailRow key={r.video.id} row={r} />
            ))}
          </ul>
        </section>
      )}
      {full && skipped.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold text-muted">건너뛴 영상 {skipped.length}개 (긴 영상 등)</summary>
          <ul className="mt-1 space-y-1">
            {skipped.map((r) => (
              <li key={r.video.id} className="text-xs text-subtle">
                <Link to={`/videos/${r.video.id}?tab=transcript`} className="text-brand underline">
                  {r.video.title}
                </Link>{' '}
                — {r.failure?.error.message}
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="text-xs text-subtle">앱이 열려 있는 동안 한 영상씩 만들어요. 앱을 닫거나 iPad가 잠기면 멈췄다가, 다시 열면 이어서 해요. 한 번 만든 자료는 다른 기기에서도 다시 만들지 않고 받아 와요.</p>
    </Card>
  );
}

function FailRow({ row }: { row: PrepRow }) {
  const e = row.failure!.error;
  return (
    <li className="flex flex-wrap items-start gap-2 p-3" data-testid="prep-fail-row">
      <div className="min-w-0 flex-1">
        <Link to={`/videos/${row.video.id}`} className="block truncate text-sm font-semibold">
          {row.video.title}
        </Link>
        <p className="text-xs text-danger">
          {STAGE_LABEL[row.failure!.stage]} 단계 실패{e.httpStatus ? ` · HTTP ${e.httpStatus}` : ''} · {e.code}
        </p>
        <p className="text-xs text-muted">{e.message}</p>
      </div>
      <Button size="sm" variant="soft" onClick={() => void prepController.retryFailed([row.video.id])}>
        다시 시도
      </Button>
    </li>
  );
}

/** 영상 1개의 자료 상태 (학습 화면용 — 생성은 대기열이 하고, 여기서는 Gemini를 직접 부르지 않음) */
export function VideoPrepStatus({ videoId }: { videoId: string }) {
  const snap = usePrep();
  const usage = useAiUsage(snap.status.kind);
  const row = snap.rows.find((r) => r.video.id === videoId);
  // Day 1~100 영상은 DayMaterialCard가 대신 보여 준다
  if (!row || row.status === 'ready' || row.series === 'day') return null;
  const running = snap.status.kind === 'running' && snap.status.videoId === videoId;
  // 자동 준비 몫을 다 써서 자동 영상이 기다리는 중 → 사용자가 직접 시작할 수 있게 (사용자 작업으로 셈)
  const st = snap.state;
  const autoWaiting = row.status === 'queued' && !running && !!st?.autoPausedUntil && Date.parse(st.autoPausedUntil) > Date.now() && !(st.manual ?? []).includes(videoId);
  return (
    <Card className="p-4" data-testid="video-prep">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-bold">학습 자료</p>
        {running ? <Badge tone="brand">생성 중 · {STAGE_LABEL[(snap.status as { stage: PrepStage }).stage]}</Badge> : <PrepBadgeView row={row} />}
      </div>
      {running && snap.status.kind === 'running' && snap.status.note && <p className="mt-1 text-xs text-subtle">{snap.status.note}</p>}
      {row.status === 'failed' && row.failure && (
        <p className="mt-1 text-sm text-danger" data-testid="video-prep-error">
          {STAGE_LABEL[row.failure.stage]} 단계 실패{row.failure.error.httpStatus ? ` · HTTP ${row.failure.error.httpStatus}` : ''} · {row.failure.error.code} — <span className="text-muted">{row.failure.error.message}</span>
        </p>
      )}
      {row.status === 'skipped' && row.failure && <p className="mt-1 text-sm text-muted">{row.failure.error.message}</p>}
      {row.status === 'queued' && !running && !autoWaiting && <p className="mt-1 text-sm text-muted">대기열에 있어요. 차례가 되면 자동으로 만들어요.</p>}
      {autoWaiting && (
        <p className="mt-1 text-sm text-muted" data-testid="video-prep-auto-wait">
          오늘 자동 준비 몫을 다 써서 기다리는 중이에요. 지금 바로 만들려면 ‘지금 만들기’를 누르세요 (AI 요청 1회
          {usage ? ` · 오늘 남은 요청 ${Math.max(0, usage.dailyRequests - usage.requests)}회` : ''}).
        </p>
      )}
      {row.status === 'not_queued' && row.stage !== 'transcript' && (
        <p className="mt-1 text-sm text-muted" data-testid="video-prep-ready-hint">
          자막이 준비됐어요. ‘이 영상 자료 만들기’를 누르면 학습 자료를 만들어요 (AI 요청 1회
          {usage ? ` · 오늘 남은 요청 ${Math.max(0, usage.dailyRequests - usage.requests)}회` : ''}).
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {autoWaiting && (
          <Button size="sm" onClick={() => void prepController.enqueue([videoId], { manual: true })} data-testid="video-prep-now">
            지금 만들기
          </Button>
        )}
        {row.status === 'not_queued' && (
          <Button size="sm" onClick={() => void prepController.enqueue([videoId], { manual: true })} data-testid="video-prep-enqueue">
            이 영상 자료 만들기
          </Button>
        )}
        {row.status === 'failed' && (
          <Button size="sm" variant="secondary" onClick={() => void prepController.retryFailed([videoId])} data-testid="video-prep-retry">
            다시 시도
          </Button>
        )}
      </div>
    </Card>
  );
}

function PrepBadgeView({ row }: { row: PrepRow }) {
  if (row.series === 'day' && row.stage === 'daysentences') {
    if (row.status === 'queued') return <Badge tone="info">문장 찾기 대기</Badge>;
    if (row.status === 'skipped') return <Badge>번호 문장 못 찾음</Badge>;
    return <Badge tone="danger">문장 찾기 실패</Badge>;
  }
  if (row.series === 'day') {
    switch (row.status) {
      case 'ready':
        return <Badge tone="ok">Day 자료 완료</Badge>;
      case 'queued':
        return <Badge tone="info">Day 자료 만드는 중</Badge>;
      case 'failed':
      case 'skipped':
        return <Badge tone="danger">Day 자료 실패</Badge>;
      default:
        return row.daySentences ? <Badge tone="info">문장 {row.daySentences}개 · 만들기 전</Badge> : <Badge>문장 입력 전</Badge>;
    }
  }
  switch (row.status) {
    case 'ready':
      return <Badge tone="ok">자료 준비됨</Badge>;
    case 'queued':
      return <Badge tone="info">대기 · {STAGE_LABEL[row.stage]}</Badge>;
    case 'failed':
      return <Badge tone="danger">자료 실패</Badge>;
    case 'skipped':
      return <Badge>자료 건너뜀</Badge>;
    default:
      return <Badge>자료 시작 전</Badge>;
  }
}

/** 영상 목록용 작은 표시 */
export function PrepBadge({ videoId }: { videoId: string }) {
  const snap = usePrep();
  const row = snap.rows.find((r) => r.video.id === videoId);
  if (!row) return null;
  if (snap.status.kind === 'running' && snap.status.videoId === videoId) return <Badge tone="brand">자료 생성 중</Badge>;
  return <PrepBadgeView row={row} />;
}

/**
 * Day 1~100 영상의 Day 자료 — 사용자가 입력하거나 자막에서 고른 핵심 문장(1~20개)으로, 버튼을 눌렀을 때만 AI 요청 1회.
 * AI가 뽑은 문장·자막은 보내지 않는다. 이미 Day 자료가 있으면 다시 만들지 않는다.
 */
export function DayMaterialCard({
  videoId,
  dayNumber,
  sentences,
  hasMaterial,
  excludedIds = new Set(),
  savedCount = null,
  rebuildInfo,
}: {
  videoId: string;
  dayNumber: number;
  sentences: KeySentence[];
  hasMaterial: boolean;
  excludedIds?: ReadonlySet<string>;
  /** 이미 저장된 Day 자료의 문장 수 (자료가 있을 때만) — 새 Day 자료 재료 수와 따로 보여 준다 */
  savedCount?: number | null;
  /** 현재 Day 자료 정보 (자료가 있을 때만) — '기존 자료 보관하고 새로 만들기' 확인 창용 */
  rebuildInfo?: { dialogueTitle: string; savedTexts: string[]; savedCount: number; progressLabel: string };
}) {
  const snap = usePrep();
  const usage = useAiUsage(snap.status.kind);
  const row = snap.rows.find((r) => r.video.id === videoId);
  // Day 자료에 쓰는 문장 = 사용자 문장 중 뺀 것 제외
  const mine = includedDaySentences(sentences, excludedIds);
  const left = excludedDaySentences(sentences, excludedIds);
  const problem = daySentenceProblem(mine);
  const running = snap.status.kind === 'running' && snap.status.videoId === videoId;
  const done = hasMaterial || row?.status === 'ready';
  const queued = !done && row?.status === 'queued';
  const failure = !done && row?.status === 'failed' ? row.failure : null;
  const remain = usage ? Math.max(0, usage.dailyRequests - usage.requests) : null;
  const state = done ? '완료' : running ? '만드는 중' : queued ? '대기 중' : failure ? '실패' : mine.length ? '만들기 전' : '문장 입력 전';
  if (!done && row?.stage === 'daysentences') return <DayFindCard videoId={videoId} dayNumber={dayNumber} remain={remain} />;
  return (
    <Card className="p-4" data-testid="day-material" data-state={done ? 'done' : running || queued ? 'queued' : failure ? 'failed' : mine.length ? 'ready_to_make' : 'no_sentences'}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-bold">Day 자료</p>
        <Badge tone="brand">Day {dayNumber}</Badge>
        <span data-testid="day-material-state">
          <Badge tone={done ? 'ok' : failure ? 'danger' : running || queued ? 'info' : undefined}>{state}</Badge>
        </span>
        {done ? (
          // 기존 자료가 있으면: 저장된 자료의 문장 수와 지금 재료로 새로 만든다면 쓸 문장 수를 따로 (서로 대체하지 않음)
          <span className="ml-auto text-xs text-muted" data-testid="day-sentence-count">
            {savedCount !== null && <span data-testid="day-saved-count">기존 저장 자료 {savedCount}개</span>}
            {savedCount !== null && ' · '}
            <span data-testid="day-new-material-count">새 Day 자료 재료 {mine.length}개</span>
            {left.length > 0 && ` · 뺀 문장 ${left.length}`}
          </span>
        ) : (
          <span className="ml-auto text-xs text-muted" data-testid="day-sentence-count">
            핵심 문장 {mine.length}/{DAY_SENTENCE_MAX}
            {left.length > 0 && ` · 뺀 문장 ${left.length}`}
          </span>
        )}
      </div>
      {done ? (
        <>
          <p className="mt-1 text-sm text-muted">
            이 Day의 학습 자료가 있어요{savedCount !== null ? ` (저장된 자료의 문장 ${savedCount}개)` : ''}. 이미 만든 자료는 덮어쓰지 않아요.
            {mine.length !== savedCount && <span className="mt-0.5 block text-xs text-subtle">새 Day 자료 재료 {mine.length}개는 지금의 번호 문장·직접 넣은 문장 기준이에요. 기존 자료에는 반영되지 않아요.</span>}
          </p>
          {rebuildInfo && <DayRebuildControls videoId={videoId} mine={mine} problem={problem} info={rebuildInfo} remain={remain} />}
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">
            영상 번호 문장(자막에 번호와 함께 나온 문장 전체 · 예전에 AI가 찾은 번호 문장)과 직접 입력하거나 자막에서 고른 문장(합쳐서 1~{DAY_SENTENCE_MAX}개)으로 공통 핵심 Chunk와 Day 대화문을 만들어요. 넣은 문장은 모두 원문 그대로 대화문에 들어가요. 뺀 문장, 주요 표현의 짧은 표현(Chunk), 자막 전체는 보내지 않아요.
            {mine.length > 0 && (
              <span className="mt-0.5 block text-xs text-subtle" data-testid="day-material-breakdown">
                보낼 문장: 영상 번호 문장 {mine.filter(isOriginalCandidate).length}개 + 직접 넣은 문장 {mine.filter((x) => !isOriginalCandidate(x)).length}개
              </span>
            )}
            {sentences.some((x) => x.numberReview) && (
              <span className="mt-0.5 block text-xs text-warn" data-testid="day-material-review-held">
                확인 필요 {sentences.filter((x) => x.numberReview).length}개는 확인하기 전까지 보내지 않아요.
              </span>
            )}
          </p>
          {running && snap.status.kind === 'running' && snap.status.note && <p className="mt-1 text-xs text-subtle">{snap.status.note}</p>}
          {failure && (
            <p className="mt-1 text-sm text-danger" data-testid="day-material-error">
              실패{failure.error.httpStatus ? ` · HTTP ${failure.error.httpStatus}` : ''} · {failure.error.code} — <span className="text-muted">{failure.error.message}</span>
            </p>
          )}
          {problem && !running && !queued && (
            <p className="mt-1 text-sm text-warn" data-testid="day-material-problem">
              {problem}
            </p>
          )}
          {!running && !queued && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={!!problem} onClick={() => void prepController.makeDay(videoId)} data-testid="day-make">
                {failure ? 'Day 자료 다시 만들기' : 'Day 자료 만들기'}
              </Button>
              <span className="text-xs text-subtle">AI 요청 1회 · 보낼 문장 {mine.length}개{left.length ? ` (뺀 문장 ${left.length}개 제외)` : ''}{remain !== null ? ` · 오늘 남은 요청 ${remain}회` : ''}</span>
            </div>
          )}
          {queued && !running && <p className="mt-1 text-sm text-muted">대기열에 있어요. 차례가 되면 만들어요.</p>}
        </>
      )}
      {left.length > 0 && (
        <div className="mt-2 rounded-xl bg-canvas p-2.5 text-sm" data-testid="day-excluded">
          <p className="text-xs font-semibold text-subtle">Day 자료에서 뺀 문장 {left.length}개 — {done ? 'Day 자료에 쓰지 않았어요' : 'AI 요청에 넣지 않아요'} (문장·학습 기록은 그대로)</p>
          <ul className="mt-1 space-y-0.5">
            {left.map((s) => (
              <li key={s.id} className="truncate text-muted">
                <b className="text-ink">{daySentenceLabel(s)}</b> <span className="en">{s.english}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/**
 * 문장이 없는 Day 영상 — Gemini가 영상을 보고 번호 문장을 찾는다 (자동 대기열, '지금 찾기'로 먼저).
 * 찾은 문장은 '영상 원문 후보'로 저장되고, 확인한 뒤 'Day 자료 만들기'로 대화문을 만든다
 */
function DayFindCard({ videoId, dayNumber, remain }: { videoId: string; dayNumber: number; remain: number | null }) {
  const snap = usePrep();
  const row = snap.rows.find((r) => r.video.id === videoId);
  const running = snap.status.kind === 'running' && snap.status.videoId === videoId;
  const manual = (snap.state?.manual ?? []).includes(videoId);
  const failure = row && (row.status === 'failed' || row.status === 'skipped') ? row.failure : null;
  const state = running ? '찾는 중' : failure ? (row?.status === 'skipped' ? '못 찾음' : '실패') : manual ? '먼저 찾기 대기' : '자동 찾기 대기';
  return (
    <Card className="p-4" data-testid="day-material" data-state={running ? 'finding' : failure ? 'find_failed' : 'find_queued'}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-bold">Day 자료</p>
        <Badge tone="brand">Day {dayNumber}</Badge>
        <span data-testid="day-material-state">
          <Badge tone={failure ? 'danger' : 'info'}>번호 문장 {state}</Badge>
        </span>
      </div>
      <p className="mt-1 text-sm text-muted">
        이 영상에는 아직 핵심 문장이 없어요. Gemini가 영상을 보고 번호와 함께 가르친 영어 문장을 찾아 ‘영상 원문 후보’로 넣어 줘요 (대화문은 만들지 않아요). 찾은 문장을 확인한 뒤 ‘Day 자료 만들기’를 누르면 대화문을 만들어요. 핵심 문장 탭에서 직접 넣어도 돼요.
      </p>
      {running && snap.status.kind === 'running' && snap.status.note && <p className="mt-1 text-xs text-subtle">{snap.status.note}</p>}
      {failure && (
        <p className="mt-1 text-sm text-danger" data-testid="day-material-error">
          {failure.error.httpStatus ? `HTTP ${failure.error.httpStatus} · ` : ''}
          {failure.error.code} — <span className="text-muted">{failure.error.message}</span>
        </p>
      )}
      {!running && (failure || !manual) && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void prepController.makeDay(videoId)} data-testid="day-find">
            {failure ? '다시 찾기' : '지금 먼저 찾기'}
          </Button>
          <span className="text-xs text-subtle">AI 요청 1회{remain !== null ? ` · 오늘 남은 요청 ${remain}회` : ''}{failure ? '' : ' · 누르지 않아도 차례가 되면 자동으로 찾아요'}</span>
        </div>
      )}
    </Card>
  );
}

/**
 * '기존 자료 보관하고 새로 만들기' — 현재 Day 자료를 지우지 않고 보관한 뒤 지금 재료(번호 문장 + 직접 넣은 문장)로 새 자료를 만든다.
 * 확인 창: 보관될 자료(제목·문장 수·암기 진도), 새 재료, 같은 문장 경고, AI 요청 1회. 새 자료 저장이 끝나야 보관된다.
 * 대기·진행 중에는 누를 수 없고, 실패하면 같은 작업으로 다시 시도한다
 */
function DayRebuildControls({ videoId, mine, problem, info, remain }: { videoId: string; mine: KeySentence[]; problem: string | null; info: { dialogueTitle: string; savedTexts: string[]; savedCount: number; progressLabel: string }; remain: number | null }) {
  const snap = usePrep();
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const row = snap.rows.find((r) => r.video.id === videoId);
  const running = snap.status.kind === 'running' && snap.status.videoId === videoId;
  const queued = !!row?.rebuild && row.status === 'queued';
  const failure = row?.rebuild && row.status === 'failed' ? row.failure : null;
  const saved = new Set(info.savedTexts.map(normalizeExpressionKey));
  const same = mine.filter((x) => saved.has(normalizeExpressionKey(x.english)));
  const allSame = mine.length > 0 && same.length === mine.length && mine.length === saved.size;
  return (
    <div className="mt-2" data-testid="day-rebuild">
      {(running || queued) && (
        <p className="text-sm text-info" data-testid="day-rebuild-progress">
          새 자료를 만드는 중이에요. 새 자료가 저장될 때까지 기존 자료가 그대로 현재 자료예요.
        </p>
      )}
      {failure && (
        <p className="text-sm text-danger" data-testid="day-rebuild-error">
          새 자료를 만들지 못했어요 (기존 자료는 그대로){failure.error.httpStatus ? ` · HTTP ${failure.error.httpStatus}` : ''} · {failure.error.code} — <span className="text-muted">{failure.error.message}</span>
        </p>
      )}
      {!running && !queued && (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || !!problem || mine.length === 0}
            data-testid="day-rebuild-start"
            onClick={async () => {
              const ok = await confirm({
                title: '기존 자료를 보관하고 새로 만들까요?',
                message: [
                  '지금 자료를 지우지 않고 ‘이전 Day 자료’로 보관한 뒤, 새 재료로 새 Day 자료를 만들어요.',
                  '',
                  `보관될 자료: “${info.dialogueTitle}” · 문장 ${info.savedCount}개 · ${info.progressLabel}`,
                  '· 대화문, 암기 진도, 복습 기록, 직접 넣은 문장은 그대로 보관돼요. 오늘 복습에서만 빠지고, 되돌리면 이어서 써요.',
                  '',
                  `새 자료 재료: 영상 번호 문장 ${mine.filter(isOriginalCandidate).length}개 + 직접 넣은 문장 ${mine.filter((x) => !isOriginalCandidate(x)).length}개`,
                  `AI 요청 1회${remain !== null ? ` (오늘 남은 요청 ${remain}회)` : ''}. 새 자료 저장이 끝나야 보관돼요 — 실패하면 기존 자료가 그대로 현재 자료예요.`,
                  ...(allSame
                    ? ['', '⚠ 새 재료가 기존 자료와 같은 문장으로만 이루어져 있어요. 그래도 새로 만들 수 있어요.']
                    : same.length
                      ? ['', `⚠ 기존 자료와 같은 문장 ${same.length}개가 들어 있어요: ${same.map((x) => `“${x.english}”`).join(', ')}`]
                      : []),
                ].join('\n'),
                confirmLabel: '보관하고 새로 만들기',
              });
              if (!ok) return;
              setBusy(true);
              try {
                const r = await prepController.rebuildDay(videoId);
                if (r.status !== 'ok') toast(r.status === 'busy' ? 'Day 자료 요청이 대기·진행 중이에요.' : '현재 Day 자료가 없어요.', 'error');
              } finally {
                setBusy(false);
              }
            }}
          >
            {failure ? '새 자료 다시 만들기 (같은 작업)' : '기존 자료 보관하고 새로 만들기'}
          </Button>
          <span className="text-xs text-subtle">기존 자료는 지우지 않고 보관해요 · AI 요청 1회</span>
        </div>
      )}
      {(same.length > 0 || allSame) && !running && !queued && (
        <p className="mt-1 text-xs text-warn" data-testid="day-rebuild-same">
          {allSame ? '새 재료가 기존 자료와 같은 문장으로만 이루어져 있어요.' : `새 재료에 기존 자료와 같은 문장 ${same.length}개가 들어 있어요.`}
        </p>
      )}
    </div>
  );
}

/**
 * Day 자료에서 빼기·다시 넣기 버튼 (핵심 문장 카드용). appMeta 'dayExclusions'만 바꾼다.
 * Day 자료가 이미 있으면 보여 주지 않고, 요청 대기·진행 중에는 누를 수 없다.
 */
export function DayExclusionToggle({ videoId, sentenceId, excluded, hasMaterial }: { videoId: string; sentenceId: string; excluded: boolean; hasMaterial: boolean }) {
  const snap = usePrep();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const row = snap.rows.find((r) => r.video.id === videoId);
  // Day 자료가 있어도 보여 준다 — 새로 만들 자료의 재료에만 영향 (기존 자료는 그대로)
  void hasMaterial;
  const running = snap.status.kind === 'running' && snap.status.videoId === videoId;
  const locked = running || row?.status === 'queued';
  return (
    <Button
      size="sm"
      variant={excluded ? 'soft' : 'ghost'}
      disabled={busy || locked}
      title={locked ? 'Day 자료 요청이 대기·진행 중이라 바꿀 수 없어요' : undefined}
      data-testid={excluded ? 'day-include' : 'day-exclude'}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await prepController.setDayExcluded(videoId, sentenceId, !excluded);
          if (r !== 'ok') toast(r === 'busy' ? 'Day 자료 요청이 대기·진행 중이라 바꿀 수 없어요.' : r === 'has_material' ? '이미 Day 자료가 있어 바꿀 수 없어요.' : '바꿀 수 없는 문장이에요.', 'error');
        } finally {
          setBusy(false);
        }
      }}
    >
      {excluded ? 'Day 자료에 다시 넣기' : 'Day 자료에서 빼기'}
    </Button>
  );
}

/**
 * 확인 필요 자막 번호 문장: 확인하고 Day 자료에 넣기 / 확인 취소. appMeta 'dayReviewConfirmed'만 바꾼다.
 * Day 자료가 이미 있으면 보여 주지 않고, 요청 대기·진행 중에는 누를 수 없다.
 */
export function DayReviewConfirmToggle({ videoId, sentenceId, confirmed, hasMaterial }: { videoId: string; sentenceId: string; confirmed: boolean; hasMaterial: boolean }) {
  const snap = usePrep();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const row = snap.rows.find((r) => r.video.id === videoId);
  // Day 자료가 있어도 보여 준다 — 새로 만들 자료의 재료에만 영향
  void hasMaterial;
  const running = snap.status.kind === 'running' && snap.status.videoId === videoId;
  const locked = running || row?.status === 'queued';
  return (
    <Button
      size="sm"
      variant={confirmed ? 'ghost' : 'soft'}
      disabled={busy || locked}
      title={locked ? 'Day 자료 요청이 대기·진행 중이라 바꿀 수 없어요' : undefined}
      data-testid={confirmed ? 'day-review-unconfirm' : 'day-review-confirm'}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await prepController.setDayReviewConfirmed(videoId, sentenceId, !confirmed);
          if (r !== 'ok') toast(r === 'busy' ? 'Day 자료 요청이 대기·진행 중이라 바꿀 수 없어요.' : r === 'has_material' ? '이미 Day 자료가 있어 바꿀 수 없어요.' : '바꿀 수 없는 문장이에요.', 'error');
        } finally {
          setBusy(false);
        }
      }}
    >
      {confirmed ? '확인 취소 (다시 제외)' : '확인했어요 · Day 자료에 넣기'}
    </Button>
  );
}

/**
 * 영상 원문 후보 — 예전에 AI가 자막에서 찾아 저장한 번호 문장. 실제 영상 원문이라고 확정하지 않는다.
 * 기본으로 Day 자료에 포함되고, 틀리거나 원하지 않는 문장은 뺄 수 있다 (문장 자체는 고치거나 지우지 않음)
 */
export function DayCandidatesCard({
  videoId,
  candidates,
  excludedIds,
  hasMaterial,
  materialTexts,
}: {
  videoId: string;
  candidates: KeySentence[];
  excludedIds: ReadonlySet<string>;
  hasMaterial: boolean;
  /** 이미 Day 자료가 있을 때: 그 자료에 들어간 문장(정규화한 글자) — 자료에 없는 번호 문장을 알려 준다 */
  materialTexts?: ReadonlySet<string>;
}) {
  if (!candidates.length) return null;
  // 포함 = 뺀 문장도 아니고, 확인 필요(확인 전)도 아님
  const used = candidates.filter((c) => !excludedIds.has(c.id) && !c.numberReview).length;
  const fromSubtitle = candidates.every((c) => isSubtitleNumbered(c));
  const fromVideo = candidates.every((c) => isVideoNumbered(c));
  const missing = materialTexts ? candidates.filter((c) => !materialTexts.has(normalizeExpressionKey(c.english))).length : 0;
  return (
    <Card className="p-4" data-testid="day-candidates">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold">{fromSubtitle ? '영상 번호 문장 (자막에서 그대로 가져옴)' : fromVideo ? '영상 원문 후보 (Gemini가 영상에서 찾음 · 확인 필요)' : '영상 원문 후보 (AI가 자막에서 찾음 · 확인 필요)'}</h3>
        <span className="ml-auto text-xs text-muted" data-testid="day-candidates-count">
          {candidates.length}개 중 {used}개 포함
        </span>
      </div>
      <p className="mt-1 text-sm text-muted">
        {fromSubtitle
          ? '저장된 자막에서 번호가 붙은 문장 전체를 그대로 가져왔어요 (AI가 만들거나 고치지 않음). 자막이 틀렸을 수 있으니 확인해 주세요. '
          : fromVideo
            ? 'Gemini가 영상을 보고 번호와 함께 나온 문장을 찾았어요. 잘못 보거나 들었을 수 있으니 영상과 비교해 확인해 주세요. '
            : '예전에 AI가 자막에서 찾은 번호 문장이에요. 실제 영상 원문과 다를 수 있으니 확인해 주세요. '}
        기본으로 Day 자료에 포함되고, 틀리거나 원하지 않는 문장은 ‘Day 자료에서 빼기’를 눌러 주세요 (문장은 고치거나 지우지 않아요). 주요 표현의 짧은 표현(Chunk)은 핵심 문장에 넣지 않아요.
      </p>
      {candidates.some((c) => c.numberReview) && (
        <p className="mt-2 rounded-xl bg-warn-soft p-2.5 text-sm text-warn" data-testid="day-candidates-review">
          확인 필요 {candidates.filter((c) => c.numberReview).length}개는 Day 자료에서 기본으로 제외했어요 (요청에 보내지 않음). 자막에서 번호 문장이 끝맺음 없이 끊겼고, 다음 줄이 이어지는 말인지 설명인지 확실하지 않아 합치지 않았어요. 자막 탭에서 확인하고 문장이 맞으면 ‘확인했어요 · Day 자료에 넣기’를, 잘린 문장이면 자막에서 골라 넣어 주세요.
        </p>
      )}
      {hasMaterial && missing > 0 && (
        <p className="mt-2 rounded-xl bg-warn-soft p-2.5 text-sm text-warn" data-testid="day-candidates-missing">
          이미 만든 Day 자료에는 이 중 {missing}개 문장이 들어 있지 않아요. 기존 자료와 학습·복습 기록은 그대로 두며, 자동으로 다시 만들지 않아요.
        </p>
      )}
      <ol className="mt-3 space-y-2">
        {candidates.map((c) => {
          const excluded = excludedIds.has(c.id);
          return (
            <li key={c.id} className={`rounded-xl border border-line p-3 ${excluded ? 'opacity-70' : ''}`} data-testid="day-candidate" data-excluded={String(excluded)}>
              <div className="flex items-start gap-2.5">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-canvas text-sm font-bold text-ink">{c.aiNumber}</span>
                <div className="min-w-0 flex-1">
                  <p className="en text-[16px] font-semibold leading-snug text-ink">{c.english}</p>
                  {c.korean && <p className="mt-0.5 text-sm text-muted">{c.korean}</p>}
                  {(c.numberReview || c.numberReviewConfirmed) && (
                    <p className="mt-1 text-xs text-warn" data-testid="day-candidate-review-reason">
                      확인 필요 사유: 자막의 이 번호 문장이 끝맺음 없이 끊겼고, 다음 줄이 이어지는 말인지 설명인지 확실하지 않아 합치지 않았어요. 자막 탭에서 원문을 확인해 주세요.
                    </p>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <Badge tone="info">{isSubtitleNumbered(c) ? '자막 번호 문장' : isVideoNumbered(c) ? 'Gemini가 영상에서 찾음' : '영상 원문 후보'}</Badge>
                    {excluded && <Badge tone="warn">Day 자료에서 뺌</Badge>}
                    {c.numberReview && (
                      <span data-testid="day-candidate-review">
                        <Badge tone="warn">확인 필요 · Day 자료에서 제외됨</Badge>
                      </span>
                    )}
                    {c.numberReviewConfirmed && (
                      <span data-testid="day-candidate-review-confirmed">
                        <Badge tone="ok">확인함</Badge>
                      </span>
                    )}
                    {materialTexts && !materialTexts.has(normalizeExpressionKey(c.english)) && (
                      <span data-testid="day-candidate-not-in-material">
                        <Badge tone="warn">기존 자료에 없음</Badge>
                      </span>
                    )}
                    {c.numberReview || c.numberReviewConfirmed ? (
                      <DayReviewConfirmToggle videoId={videoId} sentenceId={c.id} confirmed={!!c.numberReviewConfirmed} hasMaterial={hasMaterial} />
                    ) : null}
                    {!c.numberReview && <DayExclusionToggle videoId={videoId} sentenceId={c.id} excluded={excluded} hasMaterial={hasMaterial} />}
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/**
 * 자막에 번호 목록이 있지만 어느 것이 예문인지 확실하지 않아 자동으로 넣지 않은 경우 (읽기 전용 안내)
 * - multiple_lists: 문장처럼 보이는 번호 목록이 둘 이상
 * - not_sentences: 문장으로 끝맺는 목록이 없음 (표현 목록일 수 있음)
 */
export function DayNumberedHeldCard({ lists, reason }: { lists: { number: number; text: string }[][]; reason: 'multiple_lists' | 'not_sentences' | null }) {
  if (!lists.length) return null;
  return (
    <Card className="p-4" data-testid="day-numbered-held" data-reason={reason ?? ''}>
      <h3 className="font-bold">번호 목록 후보 (자동으로 넣지 않음)</h3>
      <p className="mt-1 text-sm text-muted">
        {reason === 'multiple_lists'
          ? `자막에 문장처럼 보이는 번호 목록이 ${lists.length}개 있어 어느 것이 예문인지 확실하지 않아요.`
          : '자막의 번호 목록이 문장으로 끝맺지 않아 예문인지 짧은 표현(Chunk) 목록인지 확실하지 않아요.'}{' '}
        Day 자료에 자동으로 넣지 않았어요. 예문이 맞다면 아래 ‘자막에서 고르기’로 넣어 주세요.
      </p>
      <div className="mt-3 space-y-3">
        {lists.map((l, li) => (
          <ol key={li} className="space-y-1 rounded-xl bg-canvas p-2.5 text-sm" data-testid="day-numbered-held-list">
            {l.map((x) => (
              <li key={x.number} className="en">
                {x.number}. {x.text}
              </li>
            ))}
          </ol>
        ))}
      </div>
    </Card>
  );
}
