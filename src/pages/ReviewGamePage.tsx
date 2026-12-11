import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ReviewItem } from '@/repositories/reviewItemStore';
import { MASTERY_LABEL, MASTERY_MAX } from '@/repositories/reviewItemStore';
import {
  checkBoss,
  checkSlot,
  fallbackPack,
  loadGame,
  rateDialogue,
  requestPack,
  saveGame,
  sentenceBlanks,
  usesChunk,
  NATURAL_LABEL,
  R2_SECONDS,
  type BossResult,
  type GamePack,
  type GameSetup,
  type ItemOutcome,
  type SavedItem,
  type SlotResult,
} from '@/services/reviewGame';
import { fetchAiUsage } from '@/services/integrations/aiClient';
import { questionStore } from '@/repositories';
import { bookmarkIdOf } from '@/repositories/bookmarkStore';
import { questionsForBookmark, type SentenceQuestion } from '@/repositories/questionStore';
import { VERDICT_LABEL } from '@/services/questions';
import { useLiveData } from '@/hooks/useLiveData';
import { blankIndexes, blankPlanOf, normalizedRanks, tokensOf } from '@/services/prep/blanks';
import { REVIEW_RATING_LABEL, reviewDateLabel, type DialogueReviewItem } from '@/services/dialogueReview';
import type { Rating } from '@/types/models';
import type { AiUsageResponse } from '@/types/aiApi';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button, LinkButton } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';

/**
 * 오늘의 복습 게임 — 4라운드
 *  1 대화문 스피드 체크 (빈칸 70%+) · 2 속마음 트리거 퀴즈 (한국어 상황 → 영어, 5초) · 3 핵심 Chunk 3연타 · 4 AI 돌발 상황극 (보스전)
 *
 * AI(가벼운 텍스트 모델) 요청: 시작할 때 재료 1회(라운드 1을 하는 동안 받아 둠) + 라운드 3 채점 1회 + 보스전 답마다 1회.
 * AI를 쓸 수 없으면 AI 없이 진행하고(상황 대신 뜻, 스스로 채점) 화면에 그렇게 알린다.
 * 결과는 마지막에 문장마다 한 번 평가해 숙련도·다음 복습일에 반영한다.
 */

type Phase = 'intro' | 'r1' | 'r2' | 'r3' | 'r4' | 'done';
const ROUNDS: { key: Phase; no: number; name: string }[] = [
  { key: 'r1', no: 1, name: '대화문 스피드 체크' },
  { key: 'r2', no: 2, name: '속마음 트리거 퀴즈' },
  { key: 'r3', no: 3, name: '핵심 Chunk 3연타' },
  { key: 'r4', no: 4, name: 'AI 돌발 상황극' },
];

type PackState = { status: 'idle' | 'loading' | 'ready'; pack: GamePack | null; error: { code: string; message: string } | null; note: string };

export function ReviewGamePage() {
  const [setup, setSetup] = useState<GameSetup | null>(null);
  const [phase, setPhase] = useState<Phase>('intro');
  const [pack, setPack] = useState<PackState>({ status: 'idle', pack: null, error: null, note: '' });
  const [outcomes, setOutcomes] = useState<Record<string, ItemOutcome>>({});
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    void loadGame().then(setSetup);
    return () => abort.current?.abort();
  }, []);

  if (!setup) return <Loading />;
  const hasR3 = (p: GamePack | null) => !!(p?.slot || (setup.focus && p?.chunks[setup.focus.id]));
  const hasR4 = (p: GamePack | null) => setup.boss.length > 0 && !!p && setup.boss.some((b) => p.chunks[b.id]);

  const start = () => {
    setPhase('r1');
    if (!setup.items.length) return;
    // 라운드 1을 하는 동안 AI 재료를 받아 둔다 (기다림 줄이기)
    setPack({ status: 'loading', pack: null, error: null, note: '' });
    abort.current = new AbortController();
    void requestPack(setup, (note) => setPack((s) => ({ ...s, note })), abort.current.signal).then((r) => setPack({ status: 'ready', pack: r.pack, error: r.error, note: '' }));
  };
  const setOutcome = (id: string, patch: ItemOutcome) => setOutcomes((o) => ({ ...o, [id]: { ...o[id], ...patch } }));
  const after = (p: Phase): Phase => {
    const order: Phase[] = ['r1', 'r2', 'r3', 'r4', 'done'];
    for (let i = order.indexOf(p) + 1; i < order.length; i++) {
      const n = order[i];
      if (n === 'r2' && !setup.items.length) continue;
      if (n === 'r3' && (!setup.items.length || (pack.status === 'ready' && !hasR3(pack.pack)))) continue;
      if (n === 'r4' && (!setup.items.length || (pack.status === 'ready' && !hasR4(pack.pack)))) continue;
      return n;
    }
    return 'done';
  };
  const next = () => setPhase(after(phase));
  const skipAi = () => {
    abort.current?.abort();
    setPack((s) => ({ status: 'ready', pack: s.pack ?? fallbackOf(setup), error: { code: 'skipped', message: 'AI 재료를 기다리지 않고 AI 없이 진행해요.' }, note: '' }));
  };

  if (!setup.items.length && !setup.dialogues.length)
    return (
      <div className="space-y-5" data-testid="game-page">
        <PageHeader back={{ to: '/review', label: '복습' }} title="오늘의 복습 게임" />
        <Card className="space-y-3 p-5" data-testid="game-empty">
          <p className="font-bold">아직 게임에 쓸 문장이 없어요.</p>
          <p className="text-sm text-muted">대화문을 외우면서 영어를 드래그해 📌 북마크하거나, 틀린 곳을 ✗ 표시하면 내 문장 보관함에 모여요. 대화문을 5단계까지 외우면 복습할 대화문도 생겨요.</p>
          <LinkButton to="/review" variant="secondary" size="sm">
            복습 탭으로
          </LinkButton>
        </Card>
      </div>
    );

  return (
    <div className="space-y-4" data-testid="game-page">
      <PageHeader back={{ to: '/review', label: '복습' }} title="오늘의 복습 게임" description="대화문으로 맥락을 깨우고, 한국어 속마음에서 영어로 바로, 핵심 Chunk 3연타, 마지막은 AI 친구와 보스전!" />
      {phase !== 'intro' && phase !== 'done' && <RoundBar phase={phase} onQuit={() => setPhase('done')} />}
      {phase !== 'intro' && phase !== 'done' && pack.status === 'ready' && pack.error && (
        <p className="rounded-xl bg-warn-soft/60 px-3 py-2 text-sm text-warn" data-testid="game-ai-note">
          AI 없이 진행해요 — {pack.error.message} {pack.error.code === 'daily_cap' || pack.error.code === 'gemini_quota' ? '' : '(상황 대신 한국어 뜻, 채점은 스스로)'}
        </p>
      )}

      {phase === 'intro' && <Intro setup={setup} onStart={start} />}
      {phase === 'r1' && (setup.dialogues.length ? <R1Dialogues key="r1d" dialogues={setup.dialogues} onDone={next} /> : <R1Sentences key="r1s" items={setup.items} pack={pack.pack} onResult={(id, ok) => setOutcome(id, { r1: ok })} onDone={next} />)}
      {phase === 'r2' &&
        (pack.status !== 'ready' ? (
          <Waiting note={pack.note} onSkip={skipAi} />
        ) : (
          <R2Quiz key="r2" items={setup.items} pack={pack.pack!} onResult={(id, ok) => setOutcome(id, { r2: ok })} onDone={next} />
        ))}
      {phase === 'r3' && (pack.status !== 'ready' ? <Waiting note={pack.note} onSkip={skipAi} /> : <R3Slots key="r3" focus={setup.focus!} pack={pack.pack!} onResult={(ok) => setOutcome(setup.focus!.id, { r3: ok })} onDone={next} />)}
      {phase === 'r4' &&
        (pack.status !== 'ready' ? (
          <Waiting note={pack.note} onSkip={skipAi} />
        ) : (
          <R4Boss key="r4" boss={setup.boss.filter((b) => pack.pack!.chunks[b.id])} pack={pack.pack!} onResult={(r) => setOutcomes((o) => ({ ...o, ...Object.fromEntries(Object.entries(r).map(([id, v]) => [id, { ...o[id], r4: v }])) }))} onDone={next} />
        ))}
      {phase === 'done' && <Done items={setup.items} outcomes={outcomes} dialogues={setup.dialogues.length} />}
    </div>
  );
}

const fallbackOf = (setup: GameSetup): GamePack => fallbackPack(setup.items, setup.boss);

function RoundBar({ phase, onQuit }: { phase: Phase; onQuit: () => void }) {
  const cur = ROUNDS.find((r) => r.key === phase)!;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="game-round" data-round={cur.no}>
      <div className="flex gap-1">
        {ROUNDS.map((r) => (
          <span key={r.key} className={`h-2 w-8 rounded-full ${r.no < cur.no ? 'bg-ok' : r.no === cur.no ? 'bg-brand' : 'bg-line'}`} />
        ))}
      </div>
      <p className="min-w-0 flex-1 text-sm font-extrabold">
        Round {cur.no}. {cur.name}
      </p>
      <Button size="sm" variant="ghost" onClick={onQuit} data-testid="game-quit">
        여기까지 하고 결과 보기
      </Button>
    </div>
  );
}

function Intro({ setup, onStart }: { setup: GameSetup; onStart: () => void }) {
  const [usage, setUsage] = useState<AiUsageResponse | null | undefined>(undefined);
  useEffect(() => {
    // 읽기 전용 (Gemini를 부르지 않음)
    void fetchAiUsage().then(setUsage);
  }, []);
  const left = usage?.text ? Math.max(0, usage.text.cap - usage.text.used) : null;
  return (
    <Card className="space-y-4 p-5" data-testid="game-intro">
      <div className="grid gap-2 sm:grid-cols-2">
        {ROUNDS.map((r) => (
          <div key={r.key} className="rounded-2xl bg-canvas px-3.5 py-3">
            <p className="text-xs font-bold text-brand">Round {r.no}</p>
            <p className="font-extrabold">{r.name}</p>
            <p className="text-xs text-muted">
              {r.no === 1 && (setup.dialogues.length ? `오늘 복습할 대화문 ${setup.dialogues.length}개${setup.dueDialogueCount > setup.dialogues.length ? ` (전체 ${setup.dueDialogueCount}개 중)` : ''} · 빈칸 70%` : `보관함 문장 ${setup.items.length}개 · 빈칸 70%`)}
              {r.no === 2 && `한국어 상황만 보고 ${R2_SECONDS}초 안에 영어로`}
              {r.no === 3 && (setup.focus ? `가장 많이 틀린 표현 하나를 단어만 바꿔 3번` : '문장이 없어서 건너뛰어요')}
              {r.no === 4 && (setup.boss.length ? `오늘 표현 ${setup.boss.length}개를 넣어 AI 친구에게 대답` : '문장이 없어서 건너뛰어요')}
            </p>
          </div>
        ))}
      </div>
      <p className="text-sm text-muted" data-testid="game-items">
        오늘 문장 {setup.items.length}개{setup.items.length ? ` · ${setup.items.map((x) => (x.wrongCount ? `🔥${x.wrongCount}` : x.isBookmarked ? '📌' : '•')).join(' ')}` : ''}
      </p>
      {setup.items.length > 0 && (
        <p className="rounded-xl bg-brand-soft/50 px-3 py-2 text-xs text-muted" data-testid="game-ai-usage">
          AI 요청: 시작 1회 + Round 3 채점 1회 + 보스전 답 1회 (영상 분석과 따로 세는 ‘복습 게임’ 몫
          {left !== null ? ` · 오늘 남은 ${left}/${usage!.text!.cap}회` : usage === null ? ' · 남은 횟수를 확인하지 못했어요' : ''}). 같은 날 같은 문장이면 다시 시작해도 AI를 다시 부르지 않아요. AI를 쓸 수 없으면 AI 없이 진행해요.
        </p>
      )}
      <Button size="lg" className="w-full" onClick={onStart} data-testid="game-start">
        게임 시작
      </Button>
    </Card>
  );
}

function Waiting({ note, onSkip }: { note: string; onSkip: () => void }) {
  return (
    <Card className="space-y-3 p-5 text-center" data-testid="game-waiting">
      <p className="font-bold">AI가 오늘의 상황·미션을 만드는 중이에요…</p>
      <p className="text-sm text-muted">{note || '보통 몇 초~30초쯤 걸려요.'}</p>
      <Button size="sm" variant="secondary" onClick={onSkip} data-testid="game-skip-ai">
        기다리지 않고 AI 없이 하기
      </Button>
    </Card>
  );
}

// ─────────────────────────────────────────────
// Round 1
// ─────────────────────────────────────────────

function R1Dialogues({ dialogues, onDone }: { dialogues: DialogueReviewItem[]; onDone: () => void }) {
  const [i, setI] = useState(0);
  const [allHidden, setAllHidden] = useState(false);
  const [hint, setHint] = useState(true);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const x = dialogues[i];
  const plan = useMemo(() => blankPlanOf(x.dialogue), [x]);
  const rate = async (r: Rating) => {
    setSaving(true);
    await rateDialogue(x, r);
    setSaving(false);
    setRevealed(new Set());
    if (i + 1 < dialogues.length) setI(i + 1);
    else onDone();
  };
  return (
    <Card className="space-y-3 p-4 sm:p-5" data-testid="r1-dialogue" data-dialogue={x.dialogue.id}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="brand">
          대화문 {i + 1}/{dialogues.length}
        </Badge>
        <p className="min-w-0 flex-1 truncate font-bold">{x.label}</p>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={hint} onChange={(e) => setHint(e.target.checked)} /> 첫 글자 힌트
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={allHidden} onChange={(e) => setAllHidden(e.target.checked)} data-testid="r1-all-hidden" /> 전부 가리기(5단계)
        </label>
      </div>
      <p className="text-xs text-subtle">한국어를 보고 빠르게 말해 보세요. 빈칸을 누르면 정답이 보여요.</p>
      <ol className="space-y-2.5">
        {x.dialogue.lines.map((line) => {
          const en = line.segments.map((s) => s.text).join(' ');
          const ranks = normalizedRanks(plan, line.id);
          const blanks = blankIndexes(ranks, line.id, allHidden ? 5 : 4, 70);
          return (
            <li key={line.id} className="rounded-2xl bg-canvas px-3.5 py-2.5">
              <p className="en text-[16px] leading-relaxed">
                <b className="mr-1.5 text-brand">{line.speaker}</b>
                {tokensOf(en).map((t, k) => {
                  if (!t.word) return <span key={k}>{t.text}</span>;
                  const key = `${line.id}:${t.index}`;
                  if (blanks.has(t.index) && !revealed.has(key))
                    return (
                      <button key={k} type="button" onClick={() => setRevealed(new Set([...revealed, key]))} data-testid="r1-blank" className="mx-px inline-block rounded border-b-2 border-line-strong bg-surface px-0.5 align-baseline" style={{ minWidth: `${Math.max(2, t.text.length) * 0.62}em` }} aria-label="빈칸 — 눌러서 정답 보기">
                        <span className="text-subtle">{hint ? t.text[0] : ''}</span>
                      </button>
                    );
                  return (
                    <span key={k} className={blanks.has(t.index) ? 'font-semibold text-brand' : ''}>
                      {t.text}
                    </span>
                  );
                })}
              </p>
              {line.korean && <p className="mt-1 text-sm text-muted">{line.korean}</p>}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap gap-2">
        {(['wrong', 'hard', 'easy'] as Rating[]).map((r) => (
          <Button key={r} size="sm" variant={r === 'easy' ? 'primary' : r === 'hard' ? 'soft' : 'secondary'} disabled={saving} onClick={() => void rate(r)} data-testid={`r1-rate-${r}`}>
            {REVIEW_RATING_LABEL[r]}
          </Button>
        ))}
      </div>
      <p className="text-xs text-subtle">평가하면 대화문 복습 일정(1·3·7·14·30일)이 바로 다음 간격으로 정해져요.</p>
    </Card>
  );
}

function R1Sentences({ items, pack, onResult, onDone }: { items: ReviewItem[]; pack: GamePack | null; onResult: (id: string, ok: boolean) => void; onDone: () => void }) {
  const [i, setI] = useState(0);
  const [open, setOpen] = useState(false);
  const it = items[i];
  const chunk = pack?.chunks[it.id] || it.coreChunk || it.focus;
  const blanks = useMemo(() => sentenceBlanks(it.sentence, chunk), [it, chunk]);
  const done = (ok: boolean) => {
    onResult(it.id, ok);
    setOpen(false);
    if (i + 1 < items.length) setI(i + 1);
    else onDone();
  };
  return (
    <Card className="space-y-4 p-5" data-testid="r1-sentence">
      <p className="text-xs text-muted">오늘 복습할 대화문이 없어서 보관함 문장으로 스피드 체크해요 · {i + 1}/{items.length}</p>
      <p className="text-lg font-bold">{it.meaning || '(뜻 없음)'}</p>
      <p className="en text-[18px] leading-loose">
        {tokensOf(it.sentence).map((t, k) =>
          !t.word ? (
            <span key={k}>{t.text}</span>
          ) : blanks.has(t.index) && !open ? (
            <span key={k} className="mx-px inline-block rounded border-b-2 border-brand bg-brand-soft px-0.5 align-baseline text-subtle" style={{ minWidth: `${Math.max(2, t.text.length) * 0.62}em` }} data-testid="r1-blank">
              {t.text[0]}
            </span>
          ) : (
            <span key={k} className={blanks.has(t.index) ? 'font-semibold text-brand' : ''}>
              {t.text}
            </span>
          ),
        )}
      </p>
      {!open ? (
        <Button onClick={() => setOpen(true)} data-testid="r1-reveal">
          정답 보기
        </Button>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => done(false)} data-testid="r1-fail">
            ✗ 못 떠올렸어요
          </Button>
          <Button onClick={() => done(true)} data-testid="r1-pass">
            ✓ 기억났어요
          </Button>
        </div>
      )}
    </Card>
  );
}

// ─────────────────────────────────────────────
// Round 2
// ─────────────────────────────────────────────

function R2Quiz({ items, pack, onResult, onDone }: { items: ReviewItem[]; pack: GamePack; onResult: (id: string, ok: boolean) => void; onDone: () => void }) {
  const [i, setI] = useState(0);
  const [left, setLeft] = useState(R2_SECONDS);
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState('');
  const it = items[i];
  const sit = pack.situations[it.id];
  const chunk = pack.chunks[it.id];
  const questions = useLiveData(() => questionStore.list(), []);
  const confused = questionsForBookmark(questions ?? [], { id: bookmarkIdOf(it.sentence), dialogueId: it.dialogueId, lineIds: it.lineIds }).filter((q) => q.saved);
  useEffect(() => {
    if (open) return;
    if (left <= 0) {
      setOpen(true);
      return;
    }
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left, open]);
  const done = (ok: boolean) => {
    onResult(it.id, ok);
    setOpen(false);
    setMine('');
    setLeft(R2_SECONDS);
    if (i + 1 < items.length) setI(i + 1);
    else onDone();
  };
  const used = mine.trim() && chunk ? usesChunk(mine, chunk) : null;
  return (
    <Card className="space-y-4 p-5" data-testid="r2-card">
      <div className="flex items-center gap-3">
        <Badge tone="brand">
          {i + 1}/{items.length}
        </Badge>
        <span className="text-xs text-muted">{sit.fromAi ? '이럴 때 영어로 뭐라고 할까요?' : 'AI 상황이 없어 한국어 뜻으로 — 영어로 말해 보세요'}</span>
        <span className={`ml-auto grid size-12 place-items-center rounded-full text-xl font-extrabold tabular-nums ${open ? 'bg-canvas text-subtle' : left <= 2 ? 'bg-danger-soft text-danger' : 'bg-brand-soft text-brand'}`} data-testid="r2-timer" aria-live="polite">
          {open ? '⏱' : left}
        </span>
      </div>
      <p className="text-xl leading-relaxed font-extrabold" data-testid="r2-situation" data-ai={sit.fromAi ? '1' : '0'}>
        {sit.text}
      </p>
      <textarea value={mine} onChange={(e) => setMine(e.target.value)} rows={2} placeholder="입으로 말하거나 여기에 써 보세요 (선택)" className="w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[16px]" data-testid="r2-input" autoCapitalize="off" />
      {!open ? (
        <Button variant="secondary" onClick={() => setOpen(true)} data-testid="r2-reveal">
          정답 보기
        </Button>
      ) : (
        <div className="space-y-3">
          <div className="rounded-2xl bg-ok-soft/50 px-4 py-3">
            <p className="en text-[17px] font-bold" data-testid="r2-answer">
              {it.sentence}
            </p>
            {chunk && <p className="mt-1 text-sm text-muted">핵심 표현: <b className="en text-ink">{chunk}</b></p>}
            {used !== null && (
              <p className={`mt-1 text-sm font-bold ${used ? 'text-ok' : 'text-warn'}`} data-testid="r2-used">
                {used ? '✓ 핵심 표현을 썼어요' : '핵심 표현이 안 보여요'}
              </p>
            )}
          </div>
          {confused.length > 0 && <Confused list={confused} />}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => done(false)} data-testid="r2-fail">
              ✗ 실패
            </Button>
            <Button onClick={() => done(true)} data-testid="r2-pass">
              ✓ 통과
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** 💬 질문에서 ☆ 저장한 헷갈렸던 표현 — 정답을 본 뒤에만 작게 */
function Confused({ list }: { list: SentenceQuestion[] }) {
  return (
    <div className="space-y-1" data-testid="game-confused">
      {list.map((q) => (
        <p key={q.id} className="rounded-lg border border-dashed border-line px-2.5 py-1.5 text-xs text-muted">
          💭 헷갈렸던 표현 ·{' '}
          {q.mine ? (
            <>
              <span className="en font-semibold text-ink">{q.mine.en}</span> · {VERDICT_LABEL[q.mine.verdict]}
            </>
          ) : (
            <span className="font-semibold text-ink">Q. {q.question}</span>
          )}
        </p>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────
// Round 3
// ─────────────────────────────────────────────

function R3Slots({ focus, pack, onResult, onDone }: { focus: ReviewItem; pack: GamePack; onResult: (ok: boolean) => void; onDone: () => void }) {
  const slot = pack.slot;
  const chunk = slot?.chunk ?? pack.chunks[focus.id];
  const n = slot ? slot.missions.length : 3;
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<string[]>(Array(n).fill(''));
  const [shown, setShown] = useState(false);
  const [ai, setAi] = useState<{ busy: boolean; results: SlotResult[] | null; error: string | null }>({ busy: false, results: null, error: null });
  const finished = i >= n;
  const set = (v: string) => setAnswers((a) => a.map((x, k) => (k === i ? v : x)));
  const submit = () => {
    if (slot && !shown) return setShown(true);
    setShown(false);
    setI(i + 1);
  };
  const askAi = async () => {
    if (!slot) return;
    setAi({ busy: true, results: null, error: null });
    const r = await checkSlot(slot.chunk, slot.missions, answers);
    setAi(r.ok ? { busy: false, results: r.result, error: null } : { busy: false, results: null, error: r.message });
  };
  const finish = (ok: boolean) => {
    onResult(ok);
    onDone();
  };
  const okCount = ai.results?.filter((r) => r.ok).length ?? 0;
  return (
    <Card className="space-y-4 p-5" data-testid="r3-card">
      <div>
        <p className="text-xs font-bold text-brand">🔥 {focus.wrongCount ? `${focus.wrongCount}회 틀린 표현` : '오늘의 집중 표현'} · 이 표현은 그대로, 단어만 바꿔요</p>
        <p className="en mt-1 text-2xl font-extrabold" data-testid="r3-chunk">
          {chunk}
        </p>
        <p className="mt-1 text-sm text-muted en">{focus.sentence}</p>
        {pack.guessed.includes(focus.id) && (
          <p className="mt-1 text-xs text-subtle" data-testid="r3-guessed">
            핵심 표현이 저장돼 있지 않아 앱이 문장에서 골랐어요.
          </p>
        )}
      </div>
      {!slot && (
        <p className="rounded-xl bg-warn-soft/60 px-3 py-2 text-sm text-warn" data-testid="r3-fallback">
          AI 미션이 없어서, 이 표현을 넣어 내 문장 3개를 직접 만들어 봐요. 표현을 썼는지는 앱이 바로 표시하고, 자연스러운지는 스스로 판단해요.
        </p>
      )}
      {!finished ? (
        <div className="space-y-3">
          <p className="text-lg font-extrabold" data-testid="r3-mission">
            {i + 1}/{n}. {slot ? slot.missions[i].ko : ['오늘이나 이번 주에 할 일로', '친구·가족에게 하는 말로', '회사·학교에서 쓸 말로'][i]}
          </p>
          <textarea value={answers[i]} onChange={(e) => set(e.target.value)} rows={2} placeholder="영어로 말하거나 써 보세요" className="w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[16px]" data-testid="r3-input" autoCapitalize="off" />
          {answers[i].trim() && <ChunkCheck answer={answers[i]} chunk={chunk} />}
          {shown && slot && (
            <p className="rounded-2xl bg-ok-soft/50 px-4 py-2.5 text-sm" data-testid="r3-model">
              모범 답: <b className="en text-ink">{slot.missions[i].answerEn}</b>
            </p>
          )}
          <Button onClick={submit} data-testid="r3-submit">
            {slot && !shown ? '모범 답 보기' : i + 1 < n ? '다음 미션' : '3연타 끝!'}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <ul className="space-y-2">
            {answers.map((a, k) => (
              <li key={k} className="rounded-2xl bg-canvas px-3.5 py-2.5 text-sm" data-testid="r3-row">
                <p className="text-muted">{slot ? slot.missions[k].ko : `${k + 1}번째 내 문장`}</p>
                <p className="en font-semibold text-ink">{a.trim() || '(비워 둠)'}</p>
                {ai.results?.[k] && (
                  <div className={`mt-1.5 rounded-xl px-3 py-2 ${ai.results[k].ok ? 'bg-ok-soft/60' : 'bg-warn-soft/60'}`} data-testid="r3-result" data-ok={ai.results[k].ok ? '1' : '0'}>
                    <p className="font-bold">{ai.results[k].ok ? '✓ 좋아요' : '✗ 다시 보기'}</p>
                    {ai.results[k].corrected && <p className="en">{ai.results[k].corrected}</p>}
                    {ai.results[k].noteKo && <p className="text-muted">{ai.results[k].noteKo}</p>}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {slot && !ai.results && (
            <Button variant="soft" disabled={ai.busy} onClick={() => void askAi()} data-testid="r3-ai">
              {ai.busy ? 'AI가 채점하는 중…' : 'AI 피드백 받기 (3문장 한 번에 · 요청 1회)'}
            </Button>
          )}
          {ai.error && (
            <p className="text-sm text-danger" data-testid="r3-ai-error">
              {ai.error}
            </p>
          )}
          {ai.results ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 font-bold" data-testid="r3-score">
                {okCount}/{n} 통과 · {okCount * 3 >= n * 2 ? '라운드 클리어!' : '조금 더 연습해요'}
              </p>
              <Button onClick={() => finish(okCount * 3 >= n * 2)} data-testid="r3-continue">
                다음 라운드
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-sm text-muted">{slot ? 'AI 없이 스스로 채점할 수도 있어요:' : '스스로 채점해 주세요:'}</p>
              <Button size="sm" variant="secondary" onClick={() => finish(false)} data-testid="r3-self-fail">
                아직 어려워요
              </Button>
              <Button size="sm" onClick={() => finish(true)} data-testid="r3-self-pass">
                {n}개 중 {Math.ceil((n * 2) / 3)}개 이상 잘 했어요
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function ChunkCheck({ answer, chunk }: { answer: string; chunk: string }) {
  const ok = usesChunk(answer, chunk);
  return (
    <p className={`text-sm font-bold ${ok ? 'text-ok' : 'text-subtle'}`} data-testid="chunk-check" data-ok={ok ? '1' : '0'}>
      {ok ? `✓ ${chunk} 사용` : `${chunk} 을(를) 넣어 보세요`}
    </p>
  );
}

// ─────────────────────────────────────────────
// Round 4
// ─────────────────────────────────────────────

const MAX_BOSS_TRIES = 2;

function R4Boss({ boss, pack, onResult, onDone }: { boss: ReviewItem[]; pack: GamePack; onResult: (r: Record<string, boolean>) => void; onDone: () => void }) {
  const opener = pack.opener;
  /** AI 친구의 첫마디일 때만 AI 평가 (앱 기본 질문이면 스스로 평가) */
  const aiOpener = opener && !opener.local ? opener : null;
  const targets = opener?.targets ?? [...new Set(boss.map((b) => pack.chunks[b.id]).filter(Boolean))];
  const [mine, setMine] = useState('');
  const [showKo, setShowKo] = useState(false);
  const [tries, setTries] = useState<{ answer: string; result: BossResult }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = tries[tries.length - 1];
  const usedLocal = targets.map((t) => usesChunk(mine, t));
  const itemOf = (chunk: string) => boss.find((b) => pack.chunks[b.id] === chunk);
  const send = async () => {
    if (!aiOpener) return;
    setBusy(true);
    setError(null);
    const r = await checkBoss(aiOpener, mine);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setTries((t) => [...t, { answer: mine.trim(), result: r.result }]);
  };
  /** 통과: 실제로 쓴 표현의 문장만 보스전 통과(쓰지 않은 표현은 평가하지 않음) · 실패: 모든 보스 문장 실패 */
  const finish = (pass: boolean, answer: string, aiUsed: string[] = []) => {
    const out: Record<string, boolean> = {};
    for (const t of targets) {
      const it = itemOf(t);
      if (!it) continue;
      const used = aiUsed.includes(t) || usesChunk(answer, t);
      if (!pass) out[it.id] = false;
      else if (used) out[it.id] = true;
    }
    onResult(out);
    onDone();
  };
  return (
    <Card className="space-y-4 p-5" data-testid="r4-card">
      <p className="text-xs font-bold text-brand">👾 보스전 · 아래 표현을 넣어 대답해요</p>
      <div className="flex flex-wrap gap-1.5">
        {targets.map((t, k) => (
          <span key={t} className={`rounded-full px-3 py-1 text-sm font-bold ${usedLocal[k] ? 'bg-ok text-white' : 'bg-brand-soft text-brand'}`} data-testid="r4-target" data-used={usedLocal[k] ? '1' : '0'}>
            {usedLocal[k] ? '✓ ' : ''}
            <span className="en">{t}</span>
          </span>
        ))}
      </div>
      {opener?.local && (
        <p className="rounded-xl bg-warn-soft/60 px-3 py-2 text-sm text-warn" data-testid="r4-fallback">
          AI 친구 대신 앱의 기본 질문이에요. 위 표현을 넣어 2~3문장으로 대답한 뒤 스스로 평가해요.
        </p>
      )}
      {opener ? (
        <div className="flex items-start gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ink/80 text-sm font-bold text-white">🙋</span>
          <div className="max-w-[88%] rounded-2xl rounded-tl-md bg-canvas px-4 py-3">
            <p className="en text-[17px] font-semibold" data-testid="r4-opener">
              {opener.en}
            </p>
            {opener.ko && (
              <button type="button" className="mt-1 text-xs text-subtle underline decoration-dotted" onClick={() => setShowKo((v) => !v)}>
                {showKo ? opener.ko : '뜻 보기'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className="rounded-xl bg-warn-soft/60 px-3 py-2 text-sm text-warn" data-testid="r4-fallback">
          AI 친구의 첫마디가 없어서, 위 표현을 모두 넣어 친구에게 오늘 하루를 2~3문장으로 이야기해 봐요. 다 쓴 뒤 스스로 평가해요.
        </p>
      )}
      {tries.map((t, k) => (
        <div key={k} className="space-y-2">
          <div className="ml-auto max-w-[88%] rounded-2xl rounded-tr-md bg-brand-soft px-4 py-3">
            <p className="en text-[16px]">{t.answer}</p>
          </div>
          {t.result.replyEn && (
            <div className="flex items-start gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ink/80 text-sm font-bold text-white">🙋</span>
              <p className="en max-w-[88%] rounded-2xl rounded-tl-md bg-canvas px-4 py-3 text-[16px]" data-testid="r4-reply">
                {t.result.replyEn}
              </p>
            </div>
          )}
          <div className={`rounded-2xl px-4 py-3 text-sm ${t.result.pass ? 'bg-ok-soft/60' : 'bg-warn-soft/60'}`} data-testid="r4-feedback" data-pass={t.result.pass ? '1' : '0'}>
            <p className="font-extrabold">
              {t.result.pass ? '🏆 보스전 클리어!' : '아쉬워요, 한 번 더!'} · {NATURAL_LABEL[t.result.natural]}
            </p>
            {t.result.used.length > 0 && <p>쓴 표현: {t.result.used.join(' · ')}</p>}
            {t.result.corrected && t.result.corrected !== t.answer && <p className="en">고친 문장: {t.result.corrected}</p>}
            <p className="text-muted">{t.result.feedbackKo}</p>
          </div>
        </div>
      ))}
      {(!last || (!last.result.pass && tries.length < MAX_BOSS_TRIES)) && (
        <>
          <textarea value={mine} onChange={(e) => setMine(e.target.value)} rows={3} placeholder="영어로 대답해 보세요" className="w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[16px]" data-testid="r4-input" autoCapitalize="off" />
          {error && (
            <p className="text-sm text-danger" data-testid="r4-error">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {aiOpener && (
              <Button disabled={busy || mine.trim().length < 2} onClick={() => void send()} data-testid="r4-send">
                {busy ? 'AI가 듣는 중…' : last ? '다시 답하기 (AI 평가 1회)' : '보내기 (AI 평가 1회)'}
              </Button>
            )}
            {(!aiOpener || error) && (
              <>
                <Button variant="secondary" disabled={mine.trim().length < 2} onClick={() => finish(false, mine)} data-testid="r4-self-fail">
                  아직 어려워요
                </Button>
                <Button disabled={mine.trim().length < 2} onClick={() => finish(true, mine)} data-testid="r4-self-pass">
                  표현을 자연스럽게 썼어요
                </Button>
              </>
            )}
          </div>
        </>
      )}
      {last && (last.result.pass || tries.length >= MAX_BOSS_TRIES) && (
        <Button onClick={() => finish(last.result.pass, last.answer, last.result.used)} data-testid="r4-continue">
          결과 보기
        </Button>
      )}
    </Card>
  );
}

// ─────────────────────────────────────────────
// 결과
// ─────────────────────────────────────────────

const RATING_TEXT: Record<Rating, string> = { easy: '통과 · 숙련도 +1', hard: '아슬아슬 · 숙련도 그대로', wrong: '다시 · 숙련도 -1' };

function Done({ items, outcomes, dialogues }: { items: ReviewItem[]; outcomes: Record<string, ItemOutcome>; dialogues: number }) {
  const [saved, setSaved] = useState<SavedItem[] | null>(null);
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    void saveGame(items, outcomes).then(setSaved);
  }, [items, outcomes]);
  if (!saved) return <Loading />;
  const up = saved.filter((s) => s.rating === 'easy').length;
  return (
    <Card className="space-y-4 p-5" data-testid="game-done">
      <div>
        <p className="text-2xl font-extrabold">🎉 오늘의 복습 끝!</p>
        <p className="text-sm text-muted" data-testid="game-done-summary">
          {dialogues ? `대화문 ${dialogues}개 복습 · ` : ''}문장 {saved.length}개 평가 · 숙련도 오른 문장 {up}개
        </p>
      </div>
      {saved.length === 0 ? (
        <p className="text-sm text-muted">평가한 문장이 없어요.</p>
      ) : (
        <ul className="divide-y divide-line rounded-2xl border border-line">
          {saved.map((s) => (
            <li key={s.item.id} className="space-y-1 px-4 py-3" data-testid="game-result-row" data-rating={s.rating}>
              <p className="en font-semibold">{s.item.sentence}</p>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={s.rating === 'easy' ? 'ok' : s.rating === 'hard' ? 'warn' : 'danger'}>{RATING_TEXT[s.rating]}</Badge>
                <span className="text-muted" data-testid="game-result-mastery">
                  {MASTERY_LABEL[s.before.masteryLevel]} → <b className="text-ink">{s.after ? MASTERY_LABEL[s.after.masteryLevel] : '-'}</b>
                  {s.after?.masteryLevel === MASTERY_MAX ? ' 🏆' : ''}
                </span>
                <span className="text-subtle">다음 복습: {s.after ? reviewDateLabel(s.after.nextReviewDate) : '-'}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <LinkButton to="/review" data-testid="game-back">
          복습 탭으로
        </LinkButton>
        <LinkButton to="/chat" variant="soft" data-testid="game-to-chat">
          💬 오늘의 수다로 써 먹기
        </LinkButton>
        <Link to="/review?filter=wrong" className="self-center text-sm font-semibold text-muted underline">
          자주 틀린 표현 보기
        </Link>
      </div>
    </Card>
  );
}
