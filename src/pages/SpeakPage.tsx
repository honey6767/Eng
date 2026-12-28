import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { speakStore } from '@/repositories';
import {
  buildMine,
  buildTwists,
  chunkSpan,
  finishSpeak,
  loadSpeakSession,
  SPEAK_GRADE_LABEL,
  SPEAK_INTERVALS,
  SPEAK_GOAL_SECONDS,
  SPEAK_REVEAL_SECONDS,
  CUSHIONS,
  usedChunk,
  type SpeakCard,
  type SpeakGrade,
  type SpeakQuestion,
  type SpeakSession,
} from '@/services/speak';
import { missionHint, missionLabel, randomMission, type MissionKind } from '@/services/mission/mission';
import { recognitionSupported, speakEnglish, ttsSupported, useRecognition } from '@/hooks/useSpeech';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button, LinkButton } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';
import { EmptyState } from '@/components/ui/EmptyState';

/**
 * 🎤 바로 말하기 — 5단계로 넣은 표현을 입 밖으로 바로 꺼내는 3라운드 (AI 없음, 약 5분)
 * ① 순발력: 한국어 → 몇 초 안에 영어로 말하고 정답 확인 · 스스로 평가 (말하기 간격 반복에 반영)
 * ② 바꿔 말하기: 같은 표현 뒤에 because·but·so·when·내 얘기로 덧붙이기 (미션 1개)
 * ③ 내 얘기로 대답: 영어 질문에 오늘 표현 2개를 넣어 내 얘기로
 */

type Phase = 'intro' | 'recall' | 'twist' | 'mine' | 'done';

export function SpeakPage() {
  const [params] = useSearchParams();
  const dialogueId = params.get('dialogue');
  const [session, setSession] = useState<SpeakSession | undefined>(undefined);
  const [round, setRound] = useState(0);
  const [phase, setPhase] = useState<Phase>('intro');
  const [index, setIndex] = useState(0);
  const [grades, setGrades] = useState<Record<string, SpeakGrade>>({});
  const [twists, setTwists] = useState<{ card: SpeakCard; mission: MissionKind }[]>([]);
  const [mine, setMine] = useState<{ question: SpeakQuestion; use: SpeakCard[] }[]>([]);
  const finished = useRef(false);

  useEffect(() => {
    let alive = true;
    setSession(undefined);
    void loadSpeakSession(dialogueId).then((s) => alive && setSession(s));
    return () => {
      alive = false;
    };
  }, [dialogueId, round]);

  const restart = () => {
    finished.current = false;
    setPhase('intro');
    setIndex(0);
    setGrades({});
    setRound((r) => r + 1);
  };

  if (!session) return <Loading />;
  const cards = session.cards;
  const back = dialogueId ? { to: `/dialogues/${dialogueId}/memorize`, label: '5단계 암기' } : { to: '/', label: '홈' };

  if (!cards.length)
    return (
      <div className="space-y-4" data-testid="speak-page">
        <PageHeader title="🎤 바로 말하기" back={back} />
        <Card>
          <EmptyState icon="inbox" title="말해 볼 표현이 아직 없어요">
            <span data-testid="speak-empty">대화문을 5단계 암기로 한 단계 이상 외우면, 그 대화문의 표현으로 바로 말하기를 할 수 있어요.</span>
          </EmptyState>
          <div className="flex justify-center pb-6">
            <LinkButton to="/dialogues">외우기로 가기</LinkButton>
          </div>
        </Card>
      </div>
    );

  const finish = () => {
    if (!finished.current) {
      finished.current = true;
      void finishSpeak(cards.length, dialogueId);
    }
    setPhase('done');
  };
  const toMine = () => {
    const m = buildMine(cards);
    if (!m.length) return finish();
    setMine(m);
    setIndex(0);
    speakEnglish(m[0].question.en);
    setPhase('mine');
  };
  const next = () => {
    if (phase === 'recall') {
      if (index + 1 < cards.length) return setIndex(index + 1);
      const t = buildTwists(cards, grades);
      if (!t.length) return toMine();
      setTwists(t);
      setIndex(0);
      return setPhase('twist');
    }
    if (phase === 'twist') {
      if (index + 1 < twists.length) return setIndex(index + 1);
      return toMine();
    }
    if (phase === 'mine') {
      if (index + 1 < mine.length) {
        speakEnglish(mine[index + 1].question.en);
        return setIndex(index + 1);
      }
      finish();
    }
  };

  return (
    <div className="space-y-4" data-testid="speak-page">
      <PageHeader title="🎤 바로 말하기" back={back} description="외운 표현을 입 밖으로 바로 꺼내 보는 연습이에요. 머릿속으로만 하지 말고 꼭 소리 내어 말해요." />
      <RoundBar phase={phase} />
      {phase === 'intro' && <Intro session={session} onStart={() => setPhase('recall')} />}
      {phase === 'recall' && (
        <RecallCard
          key={`r${round}-${index}`}
          card={cards[index]}
          no={index + 1}
          total={cards.length}
          onGrade={async (g) => {
            await speakStore.rate(cards[index], g);
            setGrades((x) => ({ ...x, [cards[index].key]: g }));
            next();
          }}
        />
      )}
      {phase === 'twist' && twists[index] && <TwistCard key={`t${round}-${index}`} item={twists[index]} no={index + 1} total={twists.length} onNext={next} />}
      {phase === 'mine' && mine[index] && <MineCard key={`m${round}-${index}`} item={mine[index]} no={index + 1} total={mine.length} onNext={next} />}
      {phase === 'done' && <Done cards={cards} grades={grades} onAgain={restart} />}
    </div>
  );
}

const ROUNDS: { phase: Phase; label: string }[] = [
  { phase: 'recall', label: '① 순발력' },
  { phase: 'twist', label: '② 바꿔 말하기' },
  { phase: 'mine', label: '③ 내 얘기로 대답' },
];

function RoundBar({ phase }: { phase: Phase }) {
  const at = phase === 'done' ? 3 : ROUNDS.findIndex((r) => r.phase === phase);
  return (
    <ol className="flex gap-1.5" aria-label="라운드">
      {ROUNDS.map((r, i) => (
        <li
          key={r.phase}
          className={`flex-1 rounded-full px-3 py-1.5 text-center text-xs font-bold ${i < at ? 'bg-brand-soft text-brand' : i === at ? 'bg-brand text-white' : 'bg-canvas text-subtle'}`}
          aria-current={i === at ? 'step' : undefined}
        >
          {i < at ? '✓ ' : ''}
          {r.label}
        </li>
      ))}
    </ol>
  );
}

function Intro({ session, onStart }: { session: SpeakSession; onStart: () => void }) {
  return (
    <Card className="space-y-4 p-6" data-testid="speak-intro">
      <div className="space-y-1">
        <p className="text-xl font-extrabold">
          오늘 말해 볼 표현 <span data-testid="speak-count">{session.cards.length}</span>개
          {session.dueCount > 0 && (
            <Badge tone="info" className="ml-2 align-middle">
              다시 말할 때가 된 표현 {session.dueCount}
            </Badge>
          )}
        </p>
        {session.titles.length > 0 && <p className="text-sm text-muted">{session.titles.join(' · ')}에서</p>}
      </div>
      <ul className="space-y-1.5 text-[15px]">
        <li>
          <b>① 순발력</b> — 한국어를 보고 {SPEAK_GOAL_SECONDS}초 안에 영어로 말하기 (막히면 쿠션어로 시간 벌기 · {SPEAK_REVEAL_SECONDS}초에 정답 공개)
        </li>
        <li>
          <b>② 바꿔 말하기</b> — 같은 표현으로 과거형·의문문·because·부정문
        </li>
        <li>
          <b>③ 내 얘기로 대답</b> — 영어 질문에 오늘 표현을 넣어 내 얘기로
        </li>
      </ul>
      <p className="rounded-xl bg-canvas px-3.5 py-2.5 text-xs text-muted">
        ‘바로 나옴’이면 {SPEAK_INTERVALS.join('·')}일 간격으로 점점 늦게, ‘버벅임·못 함’이면 내일 다시 나와요.
        {recognitionSupported()
          ? ' 🎙를 누르면 내가 한 말을 글자로 보여 주고 표현을 썼는지 표시해요 (브라우저 음성 인식 — 사파리·크롬은 인식을 위해 음성을 애플·구글로 보낼 수 있어요).'
          : ' 이 브라우저는 음성 인식을 지원하지 않아요 — 소리 내어 말한 뒤 스스로 평가해요.'}
      </p>
      <Button size="lg" className="w-full" onClick={onStart} data-testid="speak-start">
        시작하기
      </Button>
    </Card>
  );
}

/** 정답 문장 — 표현 부분 강조 */
function Answer({ text, chunk, whole }: { text: string; chunk: string; whole?: boolean }) {
  const span = whole ? null : chunkSpan(text, chunk);
  return (
    <p className="en text-[20px] leading-relaxed font-semibold" data-testid="speak-answer">
      {span ? (
        <>
          {text.slice(0, span.start)}
          <mark className="rounded bg-key px-0.5 text-ink" data-testid="speak-chunk">
            {text.slice(span.start, span.end)}
          </mark>
          {text.slice(span.end)}
        </>
      ) : (
        text
      )}
    </p>
  );
}

function ListenButton({ text, label = '🔊 듣기' }: { text: string; label?: string }) {
  if (!ttsSupported()) return null;
  return (
    <Button size="sm" variant="soft" onClick={() => speakEnglish(text)} data-testid="speak-tts">
      {label}
    </Button>
  );
}

/** 🎙 말한 내용 → 글자 (선택) */
function MicBox({ chunks, children }: { chunks: string[]; children?: ReactNode }) {
  const rec = useRecognition();
  if (!rec.supported) return <>{children}</>;
  const used = chunks.filter((c) => usedChunk(rec.transcript, c));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={rec.listening ? 'primary' : 'secondary'} onClick={() => (rec.listening ? rec.stop() : rec.start())} aria-pressed={rec.listening} data-testid="speak-mic">
          {rec.listening ? '■ 그만 듣기' : '🎙 말하기'}
        </Button>
        {children}
      </div>
      {(rec.transcript || rec.listening) && (
        <p className="rounded-xl bg-canvas px-3.5 py-2.5 text-[15px]" data-testid="speak-transcript">
          <span className="text-xs font-semibold text-subtle">내가 한 말 · </span>
          <span className="en">{rec.transcript || '듣는 중…'}</span>
        </p>
      )}
      {rec.transcript && chunks.length > 0 && (
        <p className="flex flex-wrap gap-1.5 text-xs" data-testid="speak-used">
          {chunks.map((c) => (
            <span key={c} className={`rounded-full px-2 py-0.5 font-semibold ${used.includes(c) ? 'bg-ok-soft text-ok' : 'bg-canvas text-subtle'}`}>
              {used.includes(c) ? '✓' : '·'} <span className="en">{c}</span>
            </span>
          ))}
        </p>
      )}
      {rec.error && <p className="text-xs text-warn">{rec.error}</p>}
    </div>
  );
}

function RecallCard({ card, no, total, onGrade }: { card: SpeakCard; no: number; total: number; onGrade: (g: SpeakGrade) => Promise<void> }) {
  const [shown, setShown] = useState(false);
  const [hint, setHint] = useState(false);
  // 0.1초 단위로 남은 시간 (10초에 정답 자동 공개, 목표는 5초)
  const [left, setLeft] = useState(SPEAK_REVEAL_SECONDS * 10);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (shown) return;
    const t = window.setInterval(() => setLeft((x) => (x > 0 ? x - 1 : 0)), 100);
    return () => window.clearInterval(t);
  }, [shown]);
  const reveal = useCallback(() => setShown(true), []);
  const overGoal = left <= (SPEAK_REVEAL_SECONDS - SPEAK_GOAL_SECONDS) * 10;
  useEffect(() => {
    if (left === 0 && !shown) setShown(true);
  }, [left, shown]);
  return (
    <Card className="space-y-4 p-6" data-testid="speak-card" data-round="recall">
      <div className="flex items-center justify-between text-sm text-muted">
        <span className="font-bold text-ink">
          ① 순발력 {no}/{total}
        </span>
        {card.due && <Badge tone="info">다시 말할 때</Badge>}
      </div>
      <p className="text-[22px] leading-snug font-extrabold text-balance" data-testid="speak-prompt">
        {card.promptKo}
      </p>
      {card.whole ? (
        <p className="text-sm text-muted">이 문장을 통째로 영어로 말해요</p>
      ) : (
        <p className="text-sm text-muted">
          이 표현으로: <span className="font-semibold text-ink">{hint ? <span className="en">{card.chunk}</span> : card.chunkKo || '(뜻 없음)'}</span>
          {!hint && (
            <button type="button" className="ml-2 text-xs font-bold text-brand" onClick={() => setHint(true)} data-testid="speak-hint">
              영어 힌트
            </button>
          )}
        </p>
      )}
      {!shown && (
        <div className="space-y-1.5">
          <p className={`text-sm font-bold ${overGoal ? 'text-warn' : 'text-brand'}`} data-testid="speak-goal">
            {overGoal ? `괜찮아요, 쿠션어로 시간을 벌며 끝까지 말해 봐요 — ${Math.ceil(left / 10)}초 뒤 정답이 열려요` : `⏱ ${SPEAK_GOAL_SECONDS}초 안에 말해 보기`}
          </p>
          <div
            className="relative h-2 overflow-hidden rounded-full bg-canvas"
            role="progressbar"
            aria-label="생각 시간"
            aria-valuenow={Math.ceil(left / 10)}
            aria-valuemax={SPEAK_REVEAL_SECONDS}
            data-testid="speak-timer"
          >
            <div className={`h-full rounded-full transition-[width] duration-100 ${overGoal ? 'bg-warn' : 'bg-brand'}`} style={{ width: `${(left / (SPEAK_REVEAL_SECONDS * 10)) * 100}%` }} />
            <span className="absolute inset-y-0 w-0.5 bg-ink/30" style={{ left: `${((SPEAK_REVEAL_SECONDS - SPEAK_GOAL_SECONDS) / SPEAK_REVEAL_SECONDS) * 100}%` }} aria-hidden />
          </div>
        </div>
      )}
      {!shown && <Cushions />}
      <MicBox chunks={[card.chunk]}>
        {!shown && (
          <Button size="sm" onClick={reveal} data-testid="speak-reveal">
            정답 보기
          </Button>
        )}
      </MicBox>
      {shown && (
        <div className="space-y-3" data-testid="speak-revealed">
          <div className="rounded-2xl bg-brand-soft/60 px-4 py-3">
            <Answer text={card.answerEn} chunk={card.chunk} whole={card.whole} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ListenButton text={card.answerEn} />
            <span className="text-xs text-subtle">듣고 한 번 더 따라 말해요</span>
          </div>
          <p className="text-sm font-semibold">얼마나 바로 나왔어요?</p>
          <div className="grid grid-cols-3 gap-2">
            {(['fast', 'slow', 'fail'] as const).map((g) => (
              <Button
                key={g}
                variant={g === 'fast' ? 'primary' : g === 'slow' ? 'soft' : 'secondary'}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await onGrade(g);
                }}
                data-testid={`speak-grade-${g}`}
              >
                {SPEAK_GRADE_LABEL[g]}
              </Button>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

function TwistCard({ item, no, total, onNext }: { item: { card: SpeakCard; mission: MissionKind }; no: number; total: number; onNext: () => void }) {
  const [mission, setMission] = useState<MissionKind>(item.mission);
  return (
    <Card className="space-y-4 p-6" data-testid="speak-card" data-round="twist">
      <p className="text-sm font-bold">
        ② 바꿔 말하기 {no}/{total}
      </p>
      <div>
        <p className="en text-[22px] font-extrabold">{item.card.chunk}</p>
        {item.card.chunkKo && <p className="text-sm text-muted">{item.card.chunkKo}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-butter px-4 py-2 text-[17px] font-extrabold text-butter-ink" data-testid="speak-mission" data-kind={mission}>
          🎯 {missionLabel(mission)} <span className="text-sm font-semibold opacity-70">({missionHint(mission)})</span>
        </span>
        <button type="button" onClick={() => setMission((m) => randomMission(Math.random, [m]))} className="rounded-full px-3 py-1.5 text-sm font-bold text-brand hover:bg-brand-soft" data-testid="speak-mission-next">
          ↻ 다른 미션
        </button>
      </div>
      <MicBox chunks={[item.card.chunk]} />
      <Button className="w-full" onClick={onNext} data-testid="speak-next">
        {no < total ? '다음' : '③ 내 얘기로 대답으로'}
      </Button>
    </Card>
  );
}

/** 생각하는 동안 시간 벌기 — 누르면 소리로 들려줌 */
function Cushions() {
  return (
    <div className="space-y-1.5" data-testid="speak-cushions">
      <p className="text-xs font-semibold text-subtle">막히면 이렇게 시간 벌기 — 입으로 먼저 뱉어 봐요</p>
      <div className="flex flex-wrap gap-1.5">
        {CUSHIONS.map((c) => (
          <button
            key={c.en}
            type="button"
            onClick={() => speakEnglish(c.en)}
            className="rounded-full border border-line bg-surface px-3 py-1.5 text-left text-sm hover:border-brand"
            data-testid="speak-cushion"
          >
            <span className="en font-semibold">{c.en}</span> <span className="text-xs text-muted">{c.ko}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function MineCard({ item, no, total, onNext }: { item: { question: SpeakQuestion; use: SpeakCard[] }; no: number; total: number; onNext: () => void }) {
  const [ko, setKo] = useState(false);
  const [frame, setFrame] = useState(false);
  const first = item.use[0];
  return (
    <Card className="space-y-4 p-6" data-testid="speak-card" data-round="mine">
      <p className="text-sm font-bold">
        ③ 내 얘기로 대답 {no}/{total}
      </p>
      <div className="flex items-start gap-2">
        <p className="en flex-1 text-[22px] leading-snug font-extrabold" data-testid="speak-question">
          {item.question.en}
        </p>
        <ListenButton text={item.question.en} label="🔊" />
      </div>
      {ko ? (
        <p className="-mt-2 text-sm text-muted">{item.question.ko}</p>
      ) : (
        <button type="button" className="-mt-2 text-xs font-bold text-brand" onClick={() => setKo(true)}>
          한국어로 보기
        </button>
      )}
      <div className="space-y-1.5">
        <p className="text-sm font-semibold">이 표현을 넣어서 2~3문장으로 대답해요</p>
        <div className="flex flex-wrap gap-1.5">
          {item.use.map((c) => (
            <span key={c.key} className="rounded-full bg-key/60 px-3 py-1 text-sm" data-testid="speak-use-chip">
              <span className="en font-semibold">{c.chunk}</span>
              {c.chunkKo && <span className="ml-1 text-xs text-muted">{c.chunkKo}</span>}
            </span>
          ))}
        </div>
      </div>
      <MicBox chunks={item.use.map((c) => c.chunk)}>
        {!frame && (
          <Button size="sm" variant="soft" onClick={() => setFrame(true)} data-testid="speak-frame-toggle">
            막히면 답변 틀 보기
          </Button>
        )}
      </MicBox>
      {frame && first && (
        <div className="rounded-2xl bg-canvas px-4 py-3 text-[15px]" data-testid="speak-frame">
          <p className="en">
            Well, … <b>{first.chunk}</b> … because …
            {item.use[1] && (
              <>
                {' '}
                So … <b>{item.use[1].chunk}</b> …
              </>
            )}
          </p>
          <p className="mt-1 text-xs text-subtle">(답변 틀 — … 자리를 내 얘기로 채우고, 표현은 문장에 맞게 바꿔 말해요)</p>
        </div>
      )}
      <Button className="w-full" onClick={onNext} data-testid="speak-next">
        {no < total ? '다음 질문' : '끝내기'}
      </Button>
    </Card>
  );
}

function Done({ cards, grades, onAgain }: { cards: SpeakCard[]; grades: Record<string, SpeakGrade>; onAgain: () => void }) {
  const count = (g: SpeakGrade) => cards.filter((c) => grades[c.key] === g).length;
  const weak = cards.filter((c) => grades[c.key] && grades[c.key] !== 'fast');
  return (
    <Card className="space-y-4 p-6 text-center" data-testid="speak-done">
      <p className="text-4xl" aria-hidden>
        🎉
      </p>
      <p className="text-xl font-extrabold">오늘 바로 말하기 끝!</p>
      <p className="text-[15px] text-muted" data-testid="speak-summary">
        바로 나옴 <b className="text-ink">{count('fast')}</b> · 버벅임 <b className="text-ink">{count('slow')}</b> · 못 함 <b className="text-ink">{count('fail')}</b>
      </p>
      {weak.length > 0 && (
        <div className="rounded-2xl bg-canvas px-4 py-3 text-left text-sm">
          <p className="font-semibold">내일 다시 나올 표현</p>
          <p className="en mt-1 text-muted">{weak.map((c) => c.chunk).join(' · ')}</p>
        </div>
      )}
      <p className="text-xs text-subtle">바로 나온 표현은 {SPEAK_INTERVALS.join('·')}일 간격으로 점점 늦게 다시 나와요.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <LinkButton to="/" data-testid="speak-home">
          홈으로 · 다음 코스
        </LinkButton>
        <Button variant="secondary" onClick={onAgain} data-testid="speak-again">
          한 판 더
        </Button>
      </div>
    </Card>
  );
}
