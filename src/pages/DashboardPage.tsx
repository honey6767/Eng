import { Link, useSearchParams } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { bookmarkStore, chatStore, contentStore, poolStore, repos, speakStore } from '@/repositories';
import type { CourseStepId } from '@/repositories/speakStore';
import { buildFlipCards } from '@/services/notebook/notebook';
import { isSpeakDue } from '@/services/speak/speak';
import { dueRecall, isRecallKey, RECALL_ROUND } from '@/services/recall/recall';
import { normKey } from '@/repositories/mistakeStore';
import { dialogueReviewSchedule, reviewDateLabel, todaySentence } from '@/services/dialogueReview';
import { useLiveData } from '@/hooks/useLiveData';
import { loadDashboardStats, type DashboardStats } from '@/services/statsService';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { LinkButton } from '@/components/ui/Button';
import { StepBar } from '@/components/ui/ProgressBar';
import { Icon } from '@/components/ui/Icon';
import { Loading } from '@/components/ui/Loading';
import { Toki, tokiProgress } from '@/components/brand/Toki';
import { joinSegments } from '@/utils/text';
import { toDateKey } from '@/utils/date';
import { STEP_NAMES } from '@/utils/labels';

/**
 * 홈 — "오늘은 이 대화문 하나만 해볼까?"
 * 화면 표시만 담당한다. 데이터는 기존 통계(loadDashboardStats)를 읽기만 하고 아무것도 저장하지 않는다.
 */

/** 같은 문구가 이어지지 않도록 날짜마다 바뀌고, 톡이를 누르면 다음 문구 */
const CHEERS = [
  '딱 한 단계만 해볼까?',
  '오늘도 조금씩 쌓이는 중!',
  '완벽하게 외우지 않아도 괜찮아.',
  '3분이면 충분해요.',
  '어제 못 했어도 괜찮아요. 오늘 하나면 돼요.',
  '틀려도 괜찮아요. 확인하면서 외우는 거예요.',
  '천천히 해도 기억은 쌓여요.',
];

function todayLabel(d = new Date()) {
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${'일월화수목금토'[d.getDay()]}요일`;
}

function dayIndex(d = new Date()) {
  const start = new Date(d.getFullYear(), 0, 0);
  return Math.floor((d.getTime() - start.getTime()) / 86400000);
}

export function DashboardPage() {
  const stats = useLiveData(() => loadDashboardStats(repos), []);
  const hasSample = useLiveData(() => repos.maintenance.hasSampleData(), []);
  const [cheerOffset, setCheerOffset] = useState(0);
  const cheer = useMemo(() => CHEERS[(dayIndex() + cheerOffset) % CHEERS.length], [cheerOffset]);

  if (!stats) return <Loading />;
  const toki = tokiProgress(stats.memorizedDialogues);

  return (
    <div className="space-y-5">
      <h1 className="sr-only">오늘의 학습</h1>
      <header className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => setCheerOffset((n) => n + 1)}
          className="shrink-0 rounded-2xl transition-transform active:scale-95"
          aria-label="톡이에게 다른 응원 듣기"
        >
          <Toki stage={toki.current.stage} size={64} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] text-muted">{todayLabel()}</p>
          <p className="text-2xl font-extrabold tracking-tight text-balance" data-testid="home-cheer" aria-live="polite">
            {cheer}
          </p>
        </div>
        <Link
          to="/videos#video-list"
          className="shrink-0 self-start rounded-full border border-line bg-surface px-3.5 py-2 text-sm font-bold text-ink hover:border-brand hover:text-brand"
          data-testid="home-videos"
        >
          🎬 영상 고르기
        </Link>
      </header>

      {hasSample && (
        <p className="flex items-start gap-2 rounded-2xl bg-info-soft px-4 py-3 text-sm text-info">
          <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
          <span>
            지금 보이는 대화문과 기록은 기능 확인용 <b>샘플 데이터</b>예요.{' '}
            <Link to="/settings" className="font-semibold underline underline-offset-2">
              설정
            </Link>
            에서 한 번에 지울 수 있어요.
          </span>
        </p>
      )}

      <Course stats={stats} />

      <GrowthLine stats={stats} />
    </div>
  );
}

// ─────────────────────────────────────────────

/** 핵심 루틴 — 오늘의 주제 대화 → 원어민 대화문 → 5단계 암기 */
function TodayChatCard() {
  const today = toDateKey(new Date());
  const sessions = useLiveData(() => chatStore.list(), []);
  const todays = (sessions ?? []).filter((s) => s.date === today);
  const saved = todays.filter((s) => s.savedDialogueId);
  const open = [...todays].reverse().find((s) => !s.savedDialogueId && s.messages.some((m) => m.role === 'me'));
  return (
    <Card className="flex flex-wrap items-center gap-4 border-brand/40 bg-brand-soft/40 p-5 sm:p-6" data-testid="home-chat">
      <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand text-2xl" aria-hidden>
        💬
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-lg font-extrabold">오늘의 수다 → 대화문 만들기</p>
        <p className="text-sm text-muted">주제 하나로 AI 친구와 3번 주고받으면, 원어민 대화문으로 다듬어 5단계로 외워요.</p>
        {saved.length > 0 && (
          <p className="mt-1 text-sm font-semibold text-ok" data-testid="home-chat-done">
            ✓ 오늘 대화문 {saved.length}개 만들었어요
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <LinkButton to="/chat" size="lg" data-testid="home-chat-open">
          {open ? '이어서 하기' : saved.length ? '한 번 더' : '주제 고르기'}
        </LinkButton>
        <LinkButton to="/chat?mode=pool" size="lg" variant="secondary" data-testid="home-pool-open">
          🧩 내 표현으로
        </LinkButton>
      </div>
    </Card>
  );
}

function TodayDialogueCard({ stats }: { stats: DashboardStats }) {
  const c = stats.continueDialogue;

  if (!c) {
    const hasVideos = stats.totalVideos > 0;
    return (
      <Card className="flex flex-col items-center gap-3 p-8 text-center shadow-[0_10px_30px_rgba(91,79,209,0.10)]" data-testid="today-dialogue">
        <Toki stage="egg" size={96} />
        <p className="text-xl font-extrabold">{hasVideos ? '대화문을 준비해 볼까요?' : '학습할 대화문이 없어요'}</p>
        <p className="max-w-sm text-[15px] text-muted">
          {hasVideos
            ? '영상의 학습 자료(핵심 Chunk · 통합 대화문)가 준비되면 여기에 오늘 외울 대화문이 나타나요.'
            : '영상을 등록하고 핵심 표현을 정리하면, 여기에 오늘 외울 대화문이 나타나요.'}
        </p>
        <LinkButton to="/videos" size="lg" className="mt-2">
          콘텐츠 준비하기
        </LinkButton>
      </Card>
    );
  }

  const { dialogue, progress } = c;
  const done = progress?.highestCompletedStep ?? 0;
  const nextStep = progress?.currentStep ?? 1;
  const minutes = Math.max(2, Math.round(dialogue.lines.length * 0.6));
  const preview = dialogue.lines.slice(0, 2);

  return (
    <Card className="flex flex-col gap-5 p-6 shadow-[0_10px_30px_rgba(91,79,209,0.10)] sm:p-7 min-w-0 lg:self-start" data-testid="today-dialogue">
      <div className="flex items-center justify-between gap-3">
        <Badge tone="brand" className="px-3 py-1 text-sm">
          오늘의 대화문
        </Badge>
        <span className="inline-flex items-center gap-1.5 text-[15px] text-muted">
          <Icon name="clock" className="size-4" />약 {minutes}분
        </span>
      </div>

      <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <h2 className="text-[30px] leading-tight font-extrabold tracking-tight text-balance">{dialogue.title}</h2>
          <p className="mt-2 line-clamp-2 text-base text-muted">{dialogue.situation}</p>
          {dialogue.expressionIds.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Badge tone="key">핵심 표현 {dialogue.expressionIds.length}</Badge>
            </div>
          )}
        </div>
        <div className="flex w-full min-w-0 shrink-0 flex-col gap-2 rounded-3xl bg-brand-soft/70 p-4 sm:w-56" aria-hidden="true">
          {preview.map((l, i) => (
            <span
              key={l.id}
              className={`en max-w-full truncate rounded-2xl px-3 py-2 text-[13px] font-semibold ${
                i % 2 === 0 ? 'self-start rounded-bl-md bg-surface' : 'self-end rounded-br-md bg-brand text-white'
              }`}
            >
              {joinSegments(l.segments)}
            </span>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <StepBar completed={done} current={nextStep} />
        <p className="text-[15px] text-muted" data-testid="today-step">
          {done > 0 ? (
            <>
              지난번 <b className="text-ink">{done}단계</b>까지 했어요 · 다음은 <b className="text-ink">{nextStep}단계 {STEP_NAMES[nextStep]}</b>
            </>
          ) : (
            <>
              처음이에요 · <b className="text-ink">1단계 {STEP_NAMES[1]}</b>부터 가볍게
            </>
          )}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <LinkButton to={`/dialogues/${dialogue.id}/memorize`} size="xl" className="w-full" data-testid="today-memorize">
          <Icon name="play" className="size-5" />
          {done > 0 ? `${nextStep}단계 이어서 외우기` : '5단계 암기 시작'}
        </LinkButton>
        <Link to={`/dialogues/${dialogue.id}`} className="text-center text-sm font-semibold text-brand">
          대화문 먼저 읽어 보기
        </Link>
      </div>
    </Card>
  );
}

// ─────────────────────────────────────────────
// 오늘의 루틴 — 한 줄기 3단계 (대화문 → 내 문장 → 한글 보고 영어로)
// 예전 코스(1분 뒤집기 · 대화문 복습 · 바로 말하기 · 오늘의 수다)는 아래 '더 해보기'에 접어 둔다
// ─────────────────────────────────────────────

type RoutineId = Extract<CourseStepId, 'dialogue' | 'mine' | 'recall'>;
type ExtraId = Extract<CourseStepId, 'flip' | 'review' | 'speak' | 'chat'>;

const ROUTINE: { id: RoutineId; icon: string; label: string; why: string }[] = [
  { id: 'dialogue', icon: '📖', label: '오늘의 대화문', why: '대화문 하나를 5단계로 가볍게 외워요.' },
  { id: 'mine', icon: '✍️', label: '내 문장 만들기', why: '방금 외운 표현 1~2개로 내 얘기를 만들고 AI 교정을 받아 저장해요.' },
  { id: 'recall', icon: '🗣', label: '한글 보고 영어로', why: '저장한 내 문장을 한국어만 보고 영어로 — 한 판 5문장, 1·3·7·14·30일 간격.' },
];

const EXTRAS: { id: ExtraId; icon: string; label: string }[] = [
  { id: 'flip', icon: '🃏', label: '1분 뒤집기' },
  { id: 'review', icon: '🔁', label: '대화문 복습' },
  { id: 'speak', icon: '🎤', label: '바로 말하기' },
  { id: 'chat', icon: '💬', label: '오늘의 수다' },
];

/** done: 끝냄 · skip: 건너뜀 · none: 오늘 할 것이 없음 · todo: 아직 */
type StepStatus = 'done' | 'skip' | 'none' | 'todo';

function useCourseStatus(stats: DashboardStats) {
  const today = toDateKey(new Date());
  return useLiveData(async () => {
    const [course, review, logs, mine, bookmarks, expressions, speak] = await Promise.all([
      speakStore.course(today),
      contentStore.readReviewInput().then((i) => dialogueReviewSchedule(i)),
      repos.studyLogs.listSince(today),
      poolStore.listChunks(),
      bookmarkStore.list(),
      repos.expressions.list(),
      speakStore.stats(),
    ]);
    const flipCards = buildFlipCards({ mine, bookmarks, favorites: expressions }).cards.length;
    const recallDue = dueRecall(mine, speak).length;
    const savedToday = mine.filter((c) => toDateKey(new Date(c.createdAt)) === today).length;
    const todayLogs = logs.filter((l) => l.date === today);
    const auto: Record<RoutineId, StepStatus> = {
      dialogue: todayLogs.some((l) => l.activity === 'dialogue_step' && !l.isReview) ? 'done' : stats.continueDialogue ? 'todo' : 'none',
      mine: savedToday > 0 ? 'done' : 'todo',
      recall: todayLogs.some((l) => l.activity === 'recall') ? 'done' : recallDue ? 'todo' : 'none',
    };
    const status = Object.fromEntries(ROUTINE.map((c) => [c.id, course.marks[c.id] ?? auto[c.id]])) as Record<RoutineId, StepStatus>;
    const speakDue = Object.entries(speak).filter(([k, x]) => !isRecallKey(k) && isSpeakDue(x)).length;
    const speakReady = (await repos.dialogueProgress.list()).some((p) => p.highestCompletedStep >= 1);
    return { status, flipCards, speakDue, speakReady, dueReviews: review.due.length, recallDue, savedToday, totalMine: mine.length };
  }, [today, stats.continueDialogue?.dialogue.id]);
}

function Course({ stats }: { stats: DashboardStats }) {
  const today = toDateKey(new Date());
  const data = useCourseStatus(stats);
  const [params, setParams] = useSearchParams();
  if (!data) return null;
  const { status } = data;
  const open = (id: CourseStepId | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (id) n.set('step', id);
        else n.delete('step');
        return n;
      },
      { replace: true },
    );
  const current = ROUTINE.find((c) => status[c.id] === 'todo')?.id ?? null;
  const asked = params.get('step') as CourseStepId | null;
  const extra = EXTRAS.find((c) => c.id === asked)?.id ?? null;
  const shown = asked && ROUTINE.some((c) => c.id === asked) ? (asked as RoutineId) : extra ? null : current;
  const finished = ROUTINE.filter((c) => status[c.id] !== 'todo').length;
  const step = ROUTINE.find((c) => c.id === shown);
  const idx = step ? ROUTINE.indexOf(step) : -1;
  const after = ROUTINE.slice(idx + 1).filter((c) => status[c.id] === 'todo');

  return (
    <section className="space-y-4" aria-label="오늘의 루틴" data-testid="course">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-extrabold">
          오늘의 루틴 <span className="num text-brand" data-testid="course-progress">{finished}/{ROUTINE.length}</span>
        </h2>
        <p className="text-sm text-muted" data-testid="small-goal">
          {stats.todayCount > 0 ? `오늘 ${stats.todayCount}번 학습했어요 · 더 해도, 쉬어도 좋아요` : '한 단계만 해도 충분해요'}
        </p>
      </div>
      <ol className="grid grid-cols-3 gap-2" aria-label="루틴 단계">
        {ROUTINE.map((c, i) => {
          const st = status[c.id];
          const on = c.id === shown;
          return (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => open(c.id === current && !asked ? null : c.id)}
                className={`flex h-full w-full flex-col items-center gap-0.5 rounded-2xl border px-1 py-2.5 text-center transition ${
                  on ? 'border-brand bg-brand text-white shadow-[0_3px_0_var(--color-brand-strong)]' : st === 'done' ? 'border-ok/30 bg-ok-soft text-ok' : st === 'todo' ? 'border-line bg-surface text-ink' : 'border-line bg-canvas text-subtle'
                }`}
                aria-current={on ? 'step' : undefined}
                data-testid={`course-step-${c.id}`}
                data-status={st}
              >
                <span className="text-xl" aria-hidden>
                  {st === 'done' && !on ? '✓' : c.icon}
                </span>
                <span className="text-xs leading-tight font-bold sm:text-sm">
                  {i + 1}. {c.label}
                </span>
                {!on && st !== 'todo' && <span className="text-[10px]">{st === 'done' ? '완료' : st === 'skip' ? '건너뜀' : '오늘 없음'}</span>}
              </button>
            </li>
          );
        })}
      </ol>

      {step ? (
        <div className="space-y-3" data-testid="course-open" data-step={step.id}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 text-sm text-muted">
              <b className="text-ink">
                {idx + 1}단계 · {step.icon} {step.label}
              </b>{' '}
              — {step.why}
            </p>
            {status[step.id] === 'done' && <Badge tone="ok">오늘 완료</Badge>}
            {status[step.id] === 'none' && <Badge>오늘 할 것 없음</Badge>}
          </div>
          {step.id === 'dialogue' && <TodayDialogueCard stats={stats} />}
          {step.id === 'mine' && <MineStep savedToday={data.savedToday} />}
          {step.id === 'recall' && <RecallStep due={data.recallDue} total={data.totalMine} savedToday={data.savedToday} />}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {after.length > 0 && (
              <span className="text-muted" data-testid="course-next-preview">
                다음: {after.map((c) => `${c.icon} ${c.label}`).join(' → ')}
              </span>
            )}
            {status[step.id] === 'todo' ? (
              <button type="button" className="ml-auto rounded-full px-3 py-1.5 font-semibold text-subtle hover:bg-canvas hover:text-ink" onClick={() => void speakStore.mark(today, step.id, 'skip').then(() => open(null))} data-testid="course-skip">
                오늘은 건너뛰기 ›
              </button>
            ) : (
              <span className="ml-auto flex gap-1">
                {status[step.id] === 'skip' && (
                  <button type="button" className="rounded-full px-3 py-1.5 font-semibold text-subtle hover:bg-canvas hover:text-ink" onClick={() => void speakStore.mark(today, step.id, null)} data-testid="course-unskip">
                    건너뛰기 취소
                  </button>
                )}
                {current && current !== step.id && (
                  <button type="button" className="rounded-full bg-brand-soft px-3 py-1.5 font-bold text-brand" onClick={() => open(null)} data-testid="course-go-current">
                    지금 할 단계로 ›
                  </button>
                )}
              </span>
            )}
          </div>
        </div>
      ) : (
        !extra && (
          <Card className="flex flex-col items-center gap-2 p-8 text-center" data-testid="course-complete">
            <p className="text-4xl" aria-hidden>
              🎉
            </p>
            <p className="text-xl font-extrabold">오늘 루틴 완주!</p>
            <p className="text-sm text-muted">더 하고 싶으면 위 단계를 다시 열거나, 아래 ‘더 해보기’를 골라요. 내일 또 만나요.</p>
          </Card>
        )
      )}

      <details className="group rounded-2xl border border-line bg-surface" open={!!extra} data-testid="course-more">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-bold text-muted hover:text-ink" data-testid="course-more-toggle">
          ➕ 더 해보기 <span className="font-normal text-subtle">1분 뒤집기 · 대화문 복습 · 바로 말하기 · 오늘의 수다 · 추가 훈련</span>
          <span className="ml-auto transition group-open:rotate-180" aria-hidden>
            ▾
          </span>
        </summary>
        <div className="space-y-3 border-t border-line px-4 py-3">
          <div className="flex flex-wrap gap-1.5">
            {EXTRAS.map((c) => {
              const badge = c.id === 'review' ? data.dueReviews : c.id === 'speak' ? data.speakDue : c.id === 'flip' ? data.flipCards : 0;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => open(extra === c.id ? null : c.id)}
                  className={`rounded-full border px-3 py-1.5 text-sm font-semibold transition ${extra === c.id ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line bg-surface text-muted hover:border-brand hover:text-ink'}`}
                  aria-pressed={extra === c.id}
                  data-testid={`course-extra-${c.id}`}
                >
                  {c.icon} {c.label}
                  {badge > 0 && <span className="num ml-1 text-xs text-brand">{badge}</span>}
                </button>
              );
            })}
            <Link to="/review#extra" className="rounded-full border border-line px-3 py-1.5 text-sm font-semibold text-muted hover:border-brand hover:text-ink" data-testid="course-extra-training">
              🎯 추가 훈련 ›
            </Link>
          </div>
          {extra && (
            <div data-testid="course-extra-open" data-step={extra}>
              {extra === 'flip' && <FlipStep cards={data.flipCards} />}
              {extra === 'review' && <TodayReviewCard />}
              {extra === 'speak' && <SpeakStep due={data.speakDue} ready={data.speakReady} />}
              {extra === 'chat' && <TodayChatCard />}
            </div>
          )}
        </div>
      </details>
    </section>
  );
}

function MineStep({ savedToday }: { savedToday: number }) {
  return (
    <Card className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center" data-testid="course-mine">
      <div className="min-w-0 flex-1">
        <p className="text-xl font-extrabold">✍️ 내 문장 만들기</p>
        <p className="mt-1 text-sm text-muted">
          🎯 <b>연습 모드</b>: 준비된 한국어 예문(AI 0회)을 보고 영어로 떠올린 뒤 정답을 확인해 저장 · ✍️ <b>직접 모드</b>: 내가 쓰고 AI 교정. 마음에 드는 문장만 <b>+ 내 문장</b>.
          {savedToday > 0 && <b className="text-ok"> 오늘 {savedToday}문장 저장했어요.</b>}
        </p>
      </div>
      <LinkButton to="/mine" size="lg" data-testid="course-mine-open">
        만들기 ›
      </LinkButton>
    </Card>
  );
}

function RecallStep({ due, total, savedToday }: { due: number; total: number; savedToday: number }) {
  return (
    <Card className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center" data-testid="course-recall">
      <div className="min-w-0 flex-1">
        <p className="text-xl font-extrabold">🗣 한글 보고 영어로 뱉기</p>
        <p className="mt-1 text-sm text-muted">
          {due > 0
            ? `오늘 꺼낼 내 문장 ${due}개 · 한 판에 ${Math.min(due, RECALL_ROUND)}문장. 막히면 💡 힌트, 다 말하면 ‘바로 나왔어요 / 좀 헷갈렸어요’만 눌러요.`
            : total > 0
              ? `오늘 꺼낼 내 문장은 없어요.${savedToday ? ` 오늘 저장한 ${savedToday}문장은 내일부터 나와요.` : ''}`
              : '아직 저장한 내 문장이 없어요. ✍️ 내 문장 만들기로 저장하면 다음 날부터 나와요.'}
        </p>
      </div>
      {due > 0 && (
        <LinkButton to="/recall" size="lg" data-testid="course-recall-open">
          오늘의 미션 {Math.min(due, RECALL_ROUND)}문장 ›
        </LinkButton>
      )}
    </Card>
  );
}

function FlipStep({ cards }: { cards: number }) {
  return (
    <Card className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center" data-testid="course-flip">
      <div className="min-w-0 flex-1">
        <p className="text-xl font-extrabold">🃏 1분 한→영 뒤집어 보기</p>
        <p className="mt-1 text-sm text-muted">{cards ? `내 청크 · 북마크 · 즐겨찾기 표현 ${cards}장 중 10장 — 한국어를 보고 영어를 먼저 말한 뒤 탭해요. 10장을 다 뒤집으면 완료.` : '뜻이 있는 표현이 아직 없어요. 대화문 보기의 ‘사용한 Chunk’ ☆로 모으면 카드가 생겨요.'}</p>
      </div>
      {cards > 0 && (
        <LinkButton to="/expressions?flip=1" size="lg" data-testid="home-flip">
          시작하기 ›
        </LinkButton>
      )}
    </Card>
  );
}

function SpeakStep({ due, ready }: { due: number; ready: boolean }) {
  return (
    <Card className="flex flex-col gap-4 p-6" data-testid="course-speak">
      <div>
        <p className="text-xl font-extrabold">🎤 바로 말하기 (약 5분)</p>
        <p className="mt-1 text-sm text-muted">외운 표현을 입 밖으로 꺼내는 연습이에요. 꼭 소리 내어 말해요.</p>
      </div>
      <ol className="grid gap-2 text-sm sm:grid-cols-3">
        <li className="rounded-2xl bg-canvas px-3 py-2.5">
          <b>① 순발력</b>
          <span className="block text-muted">한국어 → 5초 목표로 영어로</span>
        </li>
        <li className="rounded-2xl bg-canvas px-3 py-2.5">
          <b>② 바꿔 말하기</b>
          <span className="block text-muted">because·but·so·when 붙이기</span>
        </li>
        <li className="rounded-2xl bg-canvas px-3 py-2.5">
          <b>③ 내 얘기로 대답</b>
          <span className="block text-muted">영어 질문에 오늘 표현으로</span>
        </li>
      </ol>
      {due > 0 && <p className="text-sm font-semibold text-info">다시 말할 때가 된 표현 {due}개가 먼저 나와요</p>}
      {ready ? (
        <LinkButton to="/speak" size="lg" className="w-full" data-testid="course-speak-open">
          🎤 바로 말하기 시작
        </LinkButton>
      ) : (
        <p className="text-sm text-muted">대화문을 5단계 암기로 한 단계 이상 외우면 열려요.</p>
      )}
    </Card>
  );
}

/** 누적 복습 — 오늘 복습할 대화문 (통합 대화문 전체 단위). 없으면 다음 복습 예정일 */
function TodayReviewCard() {
  const sched = useLiveData(async () => dialogueReviewSchedule(await contentStore.readReviewInput()), []);
  if (!sched) return null;
  const { due, upcoming } = sched;
  return (
    <Card className="flex flex-col gap-3 p-5" data-testid="today-review">
      <p className="text-lg font-extrabold">오늘의 복습</p>
      {due.length > 0 ? (
        <>
          <p className="text-[15px] font-semibold text-ink" data-testid="review-sentence">
            {todaySentence(due)}
          </p>
          <ul className="flex flex-col gap-2" aria-label="오늘 복습할 대화문">
            {due.map((x) => (
              <li key={x.dialogue.id}>
                <Link to={`/dialogues/${x.dialogue.id}/memorize`} className="flex items-center gap-3 rounded-2xl bg-info-soft/60 px-3.5 py-3 hover:bg-info-soft" data-testid="review-due">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface text-info">
                    <Icon name="review" className="size-4.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{x.label}</span>
                    <span className="block truncate text-xs text-muted">{x.dialogue.title}</span>
                  </span>
                  <span className="shrink-0 text-right text-xs text-muted">
                    {x.reviewNo}번째 복습
                    <span className="block font-bold text-info">복습하기 ›</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : upcoming.length > 0 ? (
        <Link to={`/dialogues/${upcoming[0].dialogue.id}/memorize`} className="block rounded-2xl bg-canvas px-4 py-3 text-sm text-muted hover:bg-info-soft/60" data-testid="review-next-date">
          오늘 복습할 대화문은 없어요. 다음 복습은 <b className="text-ink">{reviewDateLabel(upcoming[0].dueAt)}</b> · {upcoming.filter((x) => x.dueAt.slice(0, 10) === upcoming[0].dueAt.slice(0, 10)).map((x) => x.label).join(', ')}
          <span className="ml-1 font-bold text-info">미리 보기 ›</span>
        </Link>
      ) : (
        <p className="rounded-2xl bg-canvas px-4 py-3 text-sm text-muted" data-testid="review-empty">
          아직 복습할 대화문이 없어요. 대화문을 5단계까지 외우면 1일 · 3일 · 7일 · 14일 · 30일 뒤 복습이 자동으로 잡혀요.
        </p>
      )}
      {upcoming.length > 0 && due.length > 0 && (
        <p className="text-xs text-subtle">
          그다음 복습: {reviewDateLabel(upcoming[0].dueAt)} · {upcoming[0].label}
        </p>
      )}
      <p className="text-sm text-muted">
        <Link to="/review" className="font-semibold text-brand">
          복습 일정 전체 보기
        </Link>
      </p>
    </Card>
  );
}

/** 나의 성장 기록 — 한 줄 요약 (모은 표현 = 영상 표현 + 내 청크 + 북마크, 같은 표현은 하나로) */
function GrowthLine({ stats }: { stats: DashboardStats }) {
  const collected = useLiveData(async () => {
    const [expressions, mine, bookmarks] = await Promise.all([repos.expressions.list(), poolStore.listChunks(), bookmarkStore.list()]);
    const keys = new Set<string>();
    for (const e of expressions) keys.add(normKey(e.text));
    for (const c of mine) keys.add(normKey(c.en));
    for (const b of bookmarks) if (!b.autoFromMistake) keys.add(normKey(b.text));
    keys.delete('');
    return keys.size;
  }, []);
  const items = [
    { label: '외운 대화문', value: stats.memorizedDialogues, unit: '개' },
    { label: '모은 표현', value: collected ?? stats.totalExpressions, unit: '개' },
    { label: '이번 주', value: stats.weekTotal, unit: '번' },
  ];
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl bg-surface px-4 py-3 text-sm text-muted ring-1 ring-line" data-testid="growth">
      <span className="font-bold text-ink">나의 성장</span>
      {items.map((it, i) => (
        <span key={it.label}>
          {i > 0 && <span className="mr-2 text-subtle">·</span>}
          {it.label}{' '}
          <b className="num text-ink" data-testid={`stat-${it.label}`}>
            {it.value.toLocaleString()}
          </b>
          {it.unit}
        </span>
      ))}
      <Link to="/collection" className="ml-auto font-bold text-brand">
        컬렉션 ›
      </Link>
    </p>
  );
}
