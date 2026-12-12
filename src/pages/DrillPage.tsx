import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { DrillResult, DrillSession, DrillTurn } from '@/repositories/drillStore';
import { finishDrill, loadDrillSource, localTurnCheck, missionTags, partOf, saveAnswer, scoreOf, startDrill, todayDrill, type DrillChunk, type DrillSource } from '@/services/drill';
import { fetchAiUsage } from '@/services/integrations/aiClient';
import type { AiUsageResponse, DrillTurnSpec } from '@/types/aiApi';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button, LinkButton } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';
import { TextArea } from '@/components/ui/Field';
import { NotFoundPage } from './NotFoundPage';

/**
 * 학습 마무리: 청크 변형 & 연결고리 대화 훈련
 * 친구와 4턴 티키타카 — Part 1(3턴) [시제 × 문장 형태] 미션, Part 2(1턴) [연결고리]로 두 문장 잇기.
 * AI는 시작할 때 미션 세트 1회, 다 답한 뒤 채점 1회 (가벼운 AI 하루 몫). 못 쓰면 앱 기본 미션·앱 확인으로 끝까지 진행.
 */
export function DrillPage() {
  const [params] = useSearchParams();
  const q = useMemo(() => ({ dialogue: params.get('dialogue'), item: params.get('item') }), [params]);
  const [src, setSrc] = useState<DrillSource | null | undefined>(undefined);
  const [picked, setPicked] = useState<string[]>([]);
  const [session, setSession] = useState<DrillSession | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<'start' | 'grade' | null>(null);
  const [wait, setWait] = useState('');
  const [note, setNote] = useState<{ kind: 'start' | 'grade'; message: string } | null>(null);
  const [usage, setUsage] = useState<AiUsageResponse | null | undefined>(undefined);

  useEffect(() => {
    void fetchAiUsage().then(setUsage); // 읽기 전용 (Gemini를 부르지 않음)
  }, []);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const s = await loadDrillSource(q);
      if (!alive) return;
      setSrc(s);
      setPicked(s ? s.candidates.slice(0, 2).map((c) => c.text) : []);
      // 오늘 하던 훈련이 있으면 이어서 (끝낸 것도 결과·도장을 보여 줌)
      if (s) setSession(await todayDrill(s));
    })();
    return () => {
      alive = false;
    };
  }, [q]);

  if (src === undefined) return <Loading />;
  if (!src) return <NotFoundPage message="훈련할 대화문이나 문장을 찾을 수 없어요." />;
  const left = usage?.text ? Math.max(0, usage.text.cap - usage.text.used) : null;
  const back = src.kind === 'dialogue' ? { to: `/dialogues/${src.id}/memorize`, label: '← 암기 화면으로' } : { to: '/review', label: '← 복습으로' };

  const refreshUsage = () => void fetchAiUsage().then(setUsage);
  const start = async () => {
    const chunks: DrillChunk[] = picked.map((t) => src.candidates.find((c) => c.text === t)!).filter(Boolean);
    if (!chunks.length) return;
    setBusy('start');
    setNote(null);
    setWait('');
    try {
      const r = await startDrill(src, chunks, { onWait: setWait });
      setSession(r.session);
      setDraft('');
      if (r.error) setNote({ kind: 'start', message: r.error.message });
    } finally {
      setBusy(null);
      refreshUsage();
    }
  };
  const send = async () => {
    if (!session || draft.trim().length < 2) return;
    const next = await saveAnswer(session, session.answers.length, draft);
    setSession(next);
    setDraft('');
  };
  const grade = async () => {
    if (!session) return;
    setBusy('grade');
    setNote(null);
    setWait('');
    try {
      const r = await finishDrill(session, { onWait: setWait });
      setSession(r.session);
      if (r.error) setNote({ kind: 'grade', message: r.error.message });
    } finally {
      setBusy(null);
      refreshUsage();
    }
  };
  const again = () => {
    setSession(null);
    setNote(null);
    setDraft('');
  };

  const answered = session?.answers.length ?? 0;
  const allAnswered = !!session && answered >= session.turns.length;

  return (
    <div className="space-y-5" data-testid="drill-page">
      <PageHeader title="학습 마무리 · 청크 변형 대화" description="오늘 외운 핵심 표현으로 친구와 짧게 주고받아요. 시제·문장 형태를 바꿔 말하고, 마지막엔 연결고리로 두 문장을 이어요." />

      <Card className="space-y-2 p-4">
        <p className="text-sm text-muted">
          {src.kind === 'dialogue' ? '오늘의 대화문' : '보관함 문장'} · <span className={src.kind === 'item' ? 'en text-ink' : 'font-semibold text-ink'}>{src.title}</span>
        </p>
        {session ? (
          <p className="flex flex-wrap items-center gap-1.5 text-sm" data-testid="drill-chunks">
            <span className="mr-0.5 text-xs font-bold text-subtle">핵심 표현</span>
            {session.chunks.map((c) => (
              <span key={c.text} className="en rounded-md bg-key px-1.5 py-0.5 font-semibold text-key-ink">
                {c.text}
              </span>
            ))}
          </p>
        ) : (
          <div className="space-y-1.5" data-testid="drill-picker">
            <p className="text-xs font-bold text-subtle">훈련할 핵심 표현 (최대 2개 · 틀렸던 표현이 먼저 골라져 있어요)</p>
            {src.candidates.length === 0 ? (
              <p className="text-sm text-warn">이 대화문에는 핵심 표현 정보가 없어요.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {src.candidates.map((c) => {
                  const on = picked.includes(c.text);
                  return (
                    <button
                      key={c.text}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setPicked((p) => (on ? p.filter((x) => x !== c.text) : p.length >= 2 ? [p[1], c.text] : [...p, c.text]))}
                      className={`en rounded-full border px-3 py-1.5 text-sm font-semibold transition ${on ? 'border-key-ink bg-key text-key-ink' : 'border-line bg-surface text-muted'}`}
                      data-testid="drill-chunk-option"
                    >
                      {on ? '✓ ' : ''}
                      {c.text}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </Card>

      {!session && (
        <Card className="space-y-3 p-4 sm:p-5" data-testid="drill-intro">
          <ol className="space-y-1 text-sm text-muted">
            <li>
              <b className="text-ink">Part 1 · 변형 (3턴)</b> — 친구 말에 [시제 × 문장 형태] 미션대로 대답하고, 한 번은 거꾸로 물어봐요.
            </li>
            <li>
              <b className="text-ink">Part 2 · 연결고리 (1턴)</b> — if · when · before/after · although · because로 두 문장을 한 문장으로 이어요.
            </li>
            <li>다 답하면 한 번에 채점 → ‘오늘의 학습 완료!’ 도장</li>
          </ol>
          <UsageNote left={left} usage={usage} text="시작할 때 1회 + 채점할 때 1회" />
          <Button onClick={() => void start()} disabled={!!busy || picked.length === 0} data-testid="drill-start">
            {busy === 'start' ? '미션 만드는 중…' : '🎯 훈련 시작'}
          </Button>
        </Card>
      )}

      {busy && wait && (
        <p className="text-sm text-muted" data-testid="drill-wait">
          {wait}
        </p>
      )}
      {note && (
        <p className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn" role="status" data-testid="drill-note">
          {note.kind === 'start' ? 'AI 미션을 받지 못해 앱 기본 미션으로 진행해요' : 'AI 채점을 받지 못해 앱이 표현·연결고리·문장 형태만 확인했어요'} — {note.message}
        </p>
      )}

      {session && (
        <Card className="space-y-4 p-4 sm:p-5" data-testid="drill-chat" data-ai={session.aiMissions ? '1' : '0'}>
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-sm font-semibold text-info" data-testid="drill-topic">
              💬 {session.topicKo || '친구와 수다'}
            </p>
            {!session.aiMissions && <Badge tone="warn">앱 기본 미션</Badge>}
          </div>
          <ol className="flex flex-col gap-3">
            {session.turns.slice(0, Math.min(answered + 1, session.turns.length)).map((t, i) => (
              <TurnView key={i} index={i} turn={t} answer={session.answers[i]} result={session.grade?.results[i]} showPartHeader={i === 0 || partOf(t) !== partOf(session.turns[i - 1])} />
            ))}
          </ol>

          {!allAnswered && (
            <div className="space-y-2">
              <TextArea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={2}
                placeholder="미션대로 영어로 써 보세요"
                aria-label="내 대답 (영어)"
                className="en"
                data-testid="drill-input"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
              <LiveCheck spec={session.turns[answered]} text={draft} />
              <Button onClick={() => void send()} disabled={draft.trim().length < 2} data-testid="drill-send">
                보내기 ({answered + 1}/{session.turns.length})
              </Button>
            </div>
          )}

          {allAnswered && !session.grade && (
            <div className="space-y-2">
              <UsageNote left={left} usage={usage} text="채점 1회" />
              <Button onClick={() => void grade()} disabled={!!busy} data-testid="drill-grade">
                {busy === 'grade' ? '채점하는 중…' : '✅ 한 번에 채점 받기'}
              </Button>
            </div>
          )}

          {session.grade && (
            <div className="space-y-3" data-testid="drill-result" data-ai={session.grade.ai ? '1' : '0'}>
              <div className="flex flex-col items-center gap-1 rounded-2xl border-2 border-ok/50 bg-ok-soft px-4 py-4 text-center" data-testid="drill-stamp">
                <span className="text-3xl" aria-hidden>
                  🏅
                </span>
                <p className="text-lg font-extrabold text-ok">오늘의 학습 완료!</p>
                <p className="text-sm text-ok" data-testid="drill-score">
                  미션 성공 {scoreOf(session.grade)}/{session.turns.length}턴{session.grade.ai ? '' : ' (앱 확인)'}
                </p>
              </div>
              {session.grade.summaryKo && (
                <p className="text-sm text-ink" data-testid="drill-summary">
                  {session.grade.summaryKo}
                </p>
              )}
              {!session.grade.ai && (
                <div className="space-y-2">
                  <p className="text-xs text-warn">앱이 확인한 결과예요. 문법·자연스러움 첨삭은 AI 채점을 받아야 볼 수 있어요{session.source.kind === 'item' ? ' (복습 기록은 남기지 않았어요)' : ''}.</p>
                  <Button size="sm" variant="secondary" onClick={() => void grade()} disabled={!!busy} data-testid="drill-regrade">
                    {busy === 'grade' ? '채점하는 중…' : 'AI 채점 다시 받기'}
                  </Button>
                </div>
              )}
              {session.grade.ai && session.source.kind === 'item' && <p className="text-xs text-subtle">이 문장의 복습 기록에도 반영했어요.</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={again} disabled={!!busy} data-testid="drill-again">
                  새 미션으로 한 번 더
                </Button>
                <LinkButton to={back.to} variant="ghost">
                  {back.label}
                </LinkButton>
              </div>
            </div>
          )}
        </Card>
      )}

      {!session?.grade && (
        <LinkButton to={back.to} variant="ghost" size="sm">
          {back.label}
        </LinkButton>
      )}
    </div>
  );
}

function UsageNote({ left, usage, text }: { left: number | null; usage: AiUsageResponse | null | undefined; text: string }) {
  return (
    <p className="text-xs text-subtle" data-testid="drill-usage">
      AI 요청 {text} (복습 게임·오늘의 수다와 같은 가벼운 AI 하루 몫{left !== null ? ` · 오늘 남은 ${left}/${usage!.text!.cap}회` : usage === null ? ' · 남은 횟수를 확인하지 못했어요' : ''}) · 한도가 차거나 AI가 바쁘면 앱 기본 미션·앱 확인으로 끝까지 할 수 있어요
    </p>
  );
}

function Check({ ok, label, testid }: { ok: boolean | null; label: string; testid?: string }) {
  if (ok === null) return null;
  return (
    <Badge tone={ok ? 'ok' : 'warn'} className="font-semibold">
      <span data-testid={testid} data-ok={ok ? '1' : '0'}>
        {ok ? '✓' : '✗'} {label}
      </span>
    </Badge>
  );
}

/** 입력하는 동안 앱이 바로 확인 (AI 요청 없음) */
function LiveCheck({ spec, text }: { spec: DrillTurnSpec; text: string }) {
  if (!text.trim()) return null;
  const c = localTurnCheck(spec, text);
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="drill-live">
      <Check ok={c.usedChunk} label={`‘${spec.chunk}’`} testid="live-chunk" />
      {spec.role === 'connect' && <Check ok={c.connector} label={spec.connector!.replace('/', ' / ')} testid="live-connector" />}
      <Check ok={c.form} label="문장 형태" testid="live-form" />
      <Check ok={c.tense} label="시제" testid="live-tense" />
    </div>
  );
}

const NATURAL_TEXT = { great: { label: '자연스러워요', tone: 'ok' }, ok: { label: '괜찮아요', tone: 'info' }, awkward: { label: '어색해요', tone: 'warn' } } as const;

function TurnView({ index, turn: t, answer, result: r, showPartHeader }: { index: number; turn: DrillTurn; answer?: string; result?: DrillResult; showPartHeader: boolean }) {
  return (
    <>
      {showPartHeader && (
        <li className="text-xs font-extrabold tracking-wide text-subtle" data-testid="drill-part">
          {partOf(t) === 1 ? 'PART 1 · 시제 × 문장 형태 변형' : 'PART 2 · 연결고리로 길게 말하기'}
        </li>
      )}
      <li className="flex items-start gap-2.5" data-testid="drill-friend">
        <span className="mt-1 grid size-8 shrink-0 place-items-center rounded-full bg-brand text-sm font-bold text-white">친</span>
        <div className="max-w-[85%] rounded-2xl rounded-tl-md bg-brand-soft px-4 py-3">
          <p className="en text-[16px] leading-relaxed text-ink">{t.friendEn}</p>
          {t.friendKo && <p className="mt-1 text-[14px] text-muted">{t.friendKo}</p>}
        </div>
      </li>
      <li className="rounded-2xl border border-dashed border-key-ink/60 bg-key/20 px-3.5 py-2.5" data-testid="drill-mission">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-subtle">미션 {index + 1}</span>
          {t.role === 'ask' && <Badge tone="peach">내가 질문하기</Badge>}
          {missionTags(t).map((x) => (
            <Badge key={x} tone="key" className="tag">
              <span data-testid="drill-tag">{x}</span>
            </Badge>
          ))}
          <span className="en rounded-md bg-surface px-1.5 text-xs font-semibold text-key-ink">{t.chunk}</span>
        </div>
        <p className="mt-1.5 text-[15px] font-semibold" data-testid="drill-hint">
          💡 {t.hintKo}
        </p>
      </li>
      {answer !== undefined && (
        <li className="flex flex-row-reverse items-start gap-2.5" data-testid="drill-answer">
          <span className="mt-1 grid size-8 shrink-0 place-items-center rounded-full bg-ink/80 text-sm font-bold text-white">나</span>
          <div className="max-w-[85%] space-y-2 rounded-2xl rounded-tr-md border border-line bg-surface px-4 py-3">
            <p className="en text-[16px] leading-relaxed text-ink">{answer}</p>
            {r ? <ResultView r={r} spec={t} answer={answer} /> : <Local spec={t} answer={answer} />}
          </div>
        </li>
      )}
    </>
  );
}

function Local({ spec, answer }: { spec: DrillTurnSpec; answer: string }) {
  const c = localTurnCheck(spec, answer);
  return (
    <div className="flex flex-wrap gap-1.5">
      <Check ok={c.usedChunk} label="표현" />
      {spec.role === 'connect' && <Check ok={c.connector} label="연결고리" />}
    </div>
  );
}

function ResultView({ r, spec, answer }: { r: DrillResult; spec: DrillTurn; answer: string }) {
  return (
    <div className="space-y-1.5 border-t border-line pt-2 text-sm" data-testid="drill-turn-result">
      <div className="flex flex-wrap gap-1.5">
        <Check ok={r.usedChunk} label="표현" testid="res-chunk" />
        {spec.role === 'connect' && <Check ok={r.local.connector} label={spec.connector!.replace('/', ' / ')} testid="res-connector" />}
        <Check ok={r.missionOk} label="미션" testid="res-mission" />
        {r.natural && <Badge tone={NATURAL_TEXT[r.natural].tone}>{NATURAL_TEXT[r.natural].label}</Badge>}
      </div>
      {r.corrected && r.corrected.trim() !== answer.trim() && (
        <p>
          <span className="text-xs font-semibold text-subtle">고친 문장 </span>
          <span className="en font-semibold text-danger" data-testid="res-corrected">
            {r.corrected}
          </span>
        </p>
      )}
      {r.native && (
        <p>
          <span className="text-xs font-semibold text-subtle">{r.natural ? '원어민이라면 ' : '모범 답 '}</span>
          <span className="en font-semibold text-ok" data-testid="res-native">
            {r.native}
          </span>
        </p>
      )}
      {r.noteKo && <p className="text-muted">{r.noteKo}</p>}
    </div>
  );
}
