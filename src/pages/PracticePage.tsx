import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { mistakeStore, practiceSources, repos } from '@/repositories';
import { qaStore } from '@/services/qa';
import { usefulModelOf, type UsefulModel } from '@/services/phrases/usefulPhrases';
import { buildBoxPractice, buildDialoguePractice, checkAnswer, type AnswerCheck, type PracticeQuestion } from '@/services/mistakes/practice';
import { createId } from '@/utils/id';
import { toDateKey } from '@/utils/date';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button, LinkButton } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';
import { EmptyState } from '@/components/ui/EmptyState';
import { syncReviewItems } from '@/services/reviewItems';

/**
 * 실전 영작 5문제 — 저장된 예문·대화문으로 만든다 (AI 호출 없음)
 * - ?dialogue=<id>: 5단계 암기 마무리 (이 대화문의 틀린 표현 → 핵심 Chunk → 추가 표현)
 * - ?from=box: 틀린 표현 보관함 복습
 * 맞았는지는 모범 답안과 비교해 사용자가 고른다 (자동 확인은 참고). 틀리면 보관함에 담고, 맞히면 연속 정답을 센다.
 */

interface Loaded {
  questions: PracticeQuestion[];
  title: string;
  back: { to: string; label: string };
  /** 보관함에 있는(아직 못 외운) 표현 id — '틀렸던 표현' 표시용 */
  openMistakes: Set<string>;
}

export type Grade = 'right' | 'wrong';

export function PracticePage() {
  const [params] = useSearchParams();
  const dialogueId = params.get('dialogue');
  const fromBox = params.get('from') === 'box';
  const [loaded, setLoaded] = useState<Loaded | null | undefined>(undefined);
  const [index, setIndex] = useState(0);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [round, setRound] = useState(0);
  /** 이번 화면에서 이미 낸 문제 — '5문제 더 하기'에서는 다른 문제부터 */
  const asked = useRef(new Set<string>());

  const load = useCallback(async (): Promise<Loaded | null> => {
    const mistakes = await mistakeStore.list();
    const ids = dialogueId ? [dialogueId] : mistakes.map((m) => m.dialogueId);
    const { dialogues, learningItems } = await practiceSources(ids);
    const useful = new Map<string, UsefulModel>();
    for (const d of dialogues) useful.set(d.id, usefulModelOf(d, (await qaStore.getPhraseSet(d.id).catch(() => undefined))?.phrases ?? null));
    const ctx = { dialogues, learningItems, useful };
    const openMistakes = new Set(mistakes.filter((m) => !m.resolvedAt).map((m) => m.id));
    if (dialogueId) {
      const d = dialogues[0];
      if (!d) return null;
      return { questions: buildDialoguePractice(d, ctx, mistakes, 5, asked.current), title: `실전 영작 · ${d.title}`, back: { to: `/dialogues/${d.id}/memorize`, label: '5단계 암기' }, openMistakes };
    }
    return { questions: buildBoxPractice(mistakes, ctx, 5, asked.current), title: '실전 영작 · 틀린 표현 보관함', back: { to: '/review', label: '복습' }, openMistakes };
  }, [dialogueId]);

  useEffect(() => {
    let cancelled = false;
    setLoaded(undefined);
    setIndex(0);
    setGrades([]);
    void load().then((l) => {
      if (cancelled) return;
      l?.questions.forEach((q) => asked.current.add(q.id));
      setLoaded(l);
    });
    return () => {
      cancelled = true;
    };
  }, [load, round]);

  if (loaded === undefined) return <Loading />;
  if (loaded === null || (!dialogueId && !fromBox)) {
    return (
      <div className="space-y-4">
        <PageHeader title="실전 영작" back={{ to: '/review', label: '복습' }} />
        <Card>
          <EmptyState icon="alert" title="대화문을 찾을 수 없어요" />
        </Card>
      </div>
    );
  }
  const { questions } = loaded;

  if (!questions.length) {
    return (
      <div className="space-y-4" data-testid="practice-page">
        <PageHeader title={loaded.title} back={loaded.back} />
        <Card>
          <EmptyState icon="inbox" title="낼 문제가 없어요">
            {fromBox ? '보관함에 복습할 표현이 없어요. 암기할 때 틀린 곳을 ✗ 표시하면 여기서 연습할 수 있어요.' : '이 대화문에는 영작에 쓸 Chunk·예문 정보가 없어요.'}
          </EmptyState>
        </Card>
      </div>
    );
  }

  const done = grades.length >= questions.length;
  return (
    <div className="space-y-4" data-testid="practice-page">
      <PageHeader title={loaded.title} back={loaded.back} description="한국어를 보고 배운 표현으로 영어 문장을 써 보세요. 소리 내어 말해 봐도 좋아요." />
      {done ? (
        <PracticeSummary questions={questions} grades={grades} back={loaded.back} onAgain={() => setRound((r) => r + 1)} />
      ) : (
        <QuestionCard
          key={`${round}-${index}`}
          q={questions[index]}
          no={index + 1}
          total={questions.length}
          wasWrong={!!questions[index].mistakeId && loaded.openMistakes.has(questions[index].mistakeId!)}
          onGraded={(g) => {
            setGrades((x) => [...x, g]);
            setIndex((i) => i + 1);
          }}
        />
      )}
    </div>
  );
}

function Highlighted({ text, spans }: { text: string; spans: [number, number][] }) {
  if (!spans.length) return <>{text}</>;
  const out: ReactNode[] = [];
  let pos = 0;
  spans.forEach(([s, e], i) => {
    if (s > pos) out.push(text.slice(pos, s));
    out.push(
      <mark key={i} className="rounded bg-key px-0.5 text-ink">
        {text.slice(s, e)}
      </mark>,
    );
    pos = e;
  });
  out.push(text.slice(pos));
  return <>{out}</>;
}

export function QuestionCard({ q, no, total, wasWrong, onGraded }: { q: PracticeQuestion; no: number; total: number; wasWrong: boolean; onGraded: (g: Grade) => void }) {
  const [mine, setMine] = useState('');
  const [hint, setHint] = useState(false);
  const [check, setCheck] = useState<AnswerCheck | null>(null);
  const [saving, setSaving] = useState(false);
  const suggest: Grade | null = check && check.usedTarget !== null && mine.trim() ? (check.usedTarget && check.overlap >= 0.6 ? 'right' : 'wrong') : null;

  const grade = async (g: Grade) => {
    setSaving(true);
    try {
      if (g === 'wrong') await mistakeStore.addWrong(q.input, { composition: true });
      else if (q.mistakeId) await mistakeStore.recordRight(q.mistakeId);
      if (g === 'wrong') void syncReviewItems().catch(() => undefined);
      const now = new Date();
      await repos.studyLogs.add({ id: createId(), timestamp: now.toISOString(), date: toDateKey(now), activity: 'composition', itemType: 'dialogue', itemId: q.input.dialogueId, rating: g === 'right' ? 'easy' : 'wrong', accuracy: g === 'right' ? 1 : 0, isReview: true });
    } finally {
      setSaving(false);
    }
    onGraded(g);
  };

  return (
    <Card className="space-y-4 p-5" data-testid="practice-question">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="brand">
          {no} / {total}
        </Badge>
        {wasWrong && <Badge tone="danger">틀렸던 표현</Badge>}
        <Badge>{q.source === 'example' ? '새 상황' : '대화문 속 문장'}</Badge>
      </div>
      <p className="text-xl leading-relaxed font-extrabold" data-testid="practice-prompt">
        {q.promptKo}
      </p>
      {q.target.kind !== 'line' && (
        <div className="text-sm">
          {hint ? (
            <p className="rounded-xl bg-key/40 px-3 py-2" data-testid="practice-hint">
              써 볼 표현: <b className="en">{q.target.text}</b>
              {q.target.meaningKo && <span className="text-muted"> · {q.target.meaningKo}</span>}
            </p>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setHint(true)} data-testid="practice-show-hint">
              힌트 보기
            </Button>
          )}
        </div>
      )}
      <textarea
        value={mine}
        onChange={(e) => setMine(e.target.value)}
        disabled={!!check}
        rows={3}
        lang="en"
        autoCapitalize="sentences"
        autoCorrect="off"
        spellCheck={false}
        placeholder="영어로 써 보세요 (말로만 해 봐도 돼요)"
        className="en w-full rounded-2xl border border-line bg-surface p-3 text-[17px] leading-relaxed outline-none focus:border-brand disabled:bg-canvas"
        data-testid="practice-input"
      />
      {!check ? (
        <Button onClick={() => setCheck(checkAnswer(q, mine))} data-testid="practice-check">
          {mine.trim() ? '정답 확인' : '말로 해 봤어요 · 정답 보기'}
        </Button>
      ) : (
        <div className="space-y-3">
          <div className="rounded-2xl bg-ok-soft/60 p-3.5">
            <p className="text-xs font-bold text-ok">모범 답안</p>
            <p className="en mt-1 text-[17px] leading-relaxed" data-testid="practice-answer">
              <Highlighted text={q.answerEn} spans={check.answerSpans} />
            </p>
          </div>
          {mine.trim() && (
            <p className="text-sm text-muted" data-testid="practice-auto">
              {check.usedTarget === true && <span className="font-semibold text-ok">✓ ‘{q.target.text}’을(를) 썼어요 · </span>}
              {check.usedTarget === false && <span className="font-semibold text-danger">△ ‘{q.target.text}’이(가) 안 보여요 · </span>}
              모범 답안 단어 {Math.round(check.overlap * 100)}% 일치 · 뜻이 통하면 다른 표현도 괜찮아요
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant={suggest === 'wrong' ? 'primary' : 'secondary'} disabled={saving} onClick={() => void grade('wrong')} data-testid="practice-wrong">
              틀렸어요 (보관함에 담기)
            </Button>
            <Button variant={suggest === 'right' || suggest === null ? 'primary' : 'secondary'} disabled={saving} onClick={() => void grade('right')} data-testid="practice-right">
              맞았어요
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function PracticeSummary({ questions, grades, back, onAgain }: { questions: PracticeQuestion[]; grades: Grade[]; back: { to: string; label: string }; onAgain: () => void }) {
  const right = grades.filter((g) => g === 'right').length;
  const wrong = questions.filter((_, i) => grades[i] === 'wrong');
  return (
    <Card className="space-y-4 p-5" data-testid="practice-summary">
      <p className="text-2xl font-extrabold">
        {right} / {questions.length} 맞혔어요 {right === questions.length ? '🎉' : ''}
      </p>
      {wrong.length > 0 ? (
        <div className="space-y-2">
          <p className="text-sm font-semibold">틀린 표현 {wrong.length}개를 보관함에 담았어요</p>
          <ul className="space-y-1.5 text-sm">
            {wrong.map((q) => (
              <li key={q.id} className="rounded-xl bg-canvas p-2.5">
                <p className="en font-semibold">{q.answerEn}</p>
                <p className="text-muted">{q.promptKo}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-muted">배운 패턴을 새 문장에서도 잘 썼어요.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={onAgain} data-testid="practice-again">
          5문제 더 하기
        </Button>
        <LinkButton to="/review?filter=wrong" variant="secondary">
          보관함 보기
        </LinkButton>
        <LinkButton to={back.to} variant="ghost">
          {back.label}(으)로
        </LinkButton>
      </div>
    </Card>
  );
}
