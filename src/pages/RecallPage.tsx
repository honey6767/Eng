import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { poolStore, repos, speakStore } from '@/repositories';
import { dueRecall, nextRecallDate, RECALL_GRADE_LABEL, RECALL_ROUND, studyStreak, type RecallCard, type RecallGrade } from '@/services/recall/recall';
import { initialsHint, partialHint } from '@/services/notebook/notebook';
import { speakEnglish, ttsSupported } from '@/hooks/useSpeech';
import { useLiveData } from '@/hooks/useLiveData';
import { addDays, toDateKey } from '@/utils/date';
import { createId } from '@/utils/id';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button, LinkButton } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';

/**
 * 🗣 한글 보고 영어로 뱉기 — 내가 만들고 저장한 내 문장 누적 복습 (AI 없음)
 * 한 판 5문장 · 💡 힌트(첫 글자 → 앞 2단어) → 정답 · 바로 나왔어요 / 좀 헷갈렸어요
 */
export function RecallPage() {
  const data = useLiveData(async () => {
    const [chunks, stats, logs] = await Promise.all([poolStore.listChunks(), speakStore.stats(), repos.studyLogs.listSince(toDateKey(addDays(new Date(), -400)))]);
    return { chunks, stats, dates: logs.map((l) => l.date) };
  }, []);
  const [round, setRound] = useState<RecallCard[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [fast, setFast] = useState(0);
  const [rounds, setRounds] = useState(0);

  useEffect(() => {
    if (data && round === null) setRound(dueRecall(data.chunks, data.stats).slice(0, RECALL_ROUND));
  }, [data, round]);

  if (!data || !round) return <Loading />;
  const left = dueRecall(data.chunks, data.stats);
  const done = round.length > 0 && idx >= round.length;

  const rate = async (card: RecallCard, grade: RecallGrade) => {
    await speakStore.rate({ key: card.key, chunk: card.en, chunkKo: card.ko, promptKo: card.ko, answerEn: card.en }, grade);
    if (grade === 'fast') setFast((n) => n + 1);
    if (idx + 1 >= round.length) {
      const now = new Date();
      const date = toDateKey(now);
      await repos.studyLogs.add({ id: createId(), timestamp: now.toISOString(), date, activity: 'recall', itemType: 'expression', itemId: 'recall', isReview: true, accuracy: (fast + (grade === 'fast' ? 1 : 0)) / round.length });
      await speakStore.mark(date, 'recall', 'done');
      setRounds((n) => n + 1);
    }
    setIdx((i) => i + 1);
  };
  const again = () => {
    setRound(left.slice(0, RECALL_ROUND));
    setIdx(0);
    setFast(0);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="🗣 한글 보고 영어로 뱉기" description="내가 만들어 저장한 문장을 한국어만 보고 영어로 소리 내어 말해요. 한 판에 딱 5문장." back={{ to: '/', label: '홈' }} />
      {round.length === 0 ? (
        <Empty chunks={data.chunks} next={nextRecallDate(data.chunks, data.stats)} />
      ) : done ? (
        <Done count={round.length} fast={fast} streak={studyStreak([...data.dates, toDateKey(new Date())])} left={left.length} rounds={rounds} onAgain={again} />
      ) : (
        <>
          <ol className="flex gap-1.5" aria-label="이번 판 진행" data-testid="recall-progress">
            {round.map((c, i) => (
              <li key={c.key} className={`h-2 flex-1 rounded-full ${i < idx ? 'bg-ok' : i === idx ? 'bg-brand' : 'bg-line'}`} />
            ))}
          </ol>
          <RecallItem key={round[idx].key} card={round[idx]} no={idx + 1} total={round.length} onRate={(g) => void rate(round[idx], g)} />
        </>
      )}
    </div>
  );
}

function RecallItem({ card, no, total, onRate }: { card: RecallCard; no: number; total: number; onRate: (g: RecallGrade) => void }) {
  const [hint, setHint] = useState<0 | 1 | 2>(0);
  const [shown, setShown] = useState(false);
  return (
    <Card className="space-y-5 p-6" data-testid="recall-card" data-new={card.isNew ? '1' : '0'}>
      <p className="text-sm font-bold text-muted">
        오늘의 미션 {no}/{total} {card.isNew && <span className="ml-1 rounded-full bg-butter px-2 py-0.5 text-xs text-butter-ink">첫 복습</span>}
      </p>
      <div>
        <p className="text-[22px] leading-snug font-extrabold" data-testid="recall-ko">
          {card.ko}
        </p>
        <p className="mt-1 text-sm text-subtle">영어로 소리 내어 말해 보세요</p>
      </div>

      {!shown ? (
        <div className="space-y-3">
          {hint > 0 && (
            <p className="en rounded-xl bg-canvas px-4 py-3 text-[19px] font-semibold tracking-wide text-brand" data-testid="recall-hint-text" data-level={hint}>
              {hint === 1 ? initialsHint(card.en) : partialHint(card.en)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {hint < 2 && (
              <Button variant="secondary" onClick={() => setHint((h) => (h === 0 ? 1 : 2))} data-testid="recall-hint">
                💡 힌트 {hint === 0 ? '· 첫 글자' : '· 앞 2단어'}
              </Button>
            )}
            <Button className="flex-1" onClick={() => setShown(true)} data-testid="recall-reveal">
              정답 보기
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-start gap-2 rounded-2xl bg-brand-soft/60 px-4 py-3">
            <p className="en min-w-0 flex-1 text-[21px] font-extrabold text-brand" data-testid="recall-answer">
              {card.en}
            </p>
            {ttsSupported() && (
              <Button size="sm" variant="soft" onClick={() => speakEnglish(card.en)} data-testid="recall-tts">
                🔊
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" size="lg" className="h-auto! flex-col gap-0! py-3" onClick={() => onRate('slow')} data-testid="recall-slow">
              😅 {RECALL_GRADE_LABEL.slow}
              <span className="block text-xs font-normal text-muted">내일 다시</span>
            </Button>
            <Button size="lg" className="h-auto! flex-col gap-0! py-3" onClick={() => onRate('fast')} data-testid="recall-fast">
              😎 {RECALL_GRADE_LABEL.fast}
              <span className="block text-xs font-normal opacity-80">다음 간격으로</span>
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function Done({ count, fast, streak, left, rounds, onAgain }: { count: number; fast: number; streak: number; left: number; rounds: number; onAgain: () => void }) {
  return (
    <Card className="flex flex-col items-center gap-3 p-8 text-center" data-testid="recall-done">
      <p className="text-5xl" aria-hidden>
        🎉
      </p>
      <p className="text-2xl font-extrabold" data-testid="recall-done-count">
        오늘 {count}/{count} 완료!
      </p>
      <p className="text-sm text-muted">
        바로 나온 문장 {fast}개 · 헷갈린 {count - fast}개는 내일 다시 나와요{rounds > 1 ? ` · 오늘 ${rounds}판째` : ''}
      </p>
      {streak > 0 && (
        <p className="rounded-full bg-butter px-4 py-1.5 font-extrabold text-butter-ink" data-testid="recall-streak">
          🔥 연속 {streak}일째 공부 중!
        </p>
      )}
      <div className="mt-2 flex w-full flex-col gap-2 sm:flex-row">
        {left > 0 ? (
          <Button size="lg" className="flex-1" onClick={onAgain} data-testid="recall-more">
            한 판 더! ({Math.min(left, RECALL_ROUND)}문장)
          </Button>
        ) : (
          <p className="flex-1 self-center text-sm font-semibold text-ok" data-testid="recall-all-done">
            오늘 꺼낼 문장은 다 했어요
          </p>
        )}
        <LinkButton to="/" size="lg" variant="secondary" className="flex-1" data-testid="recall-home">
          홈으로
        </LinkButton>
      </div>
    </Card>
  );
}

function Empty({ chunks, next }: { chunks: { createdAt: string; ko: string }[]; next: string | null }) {
  const today = toDateKey(new Date());
  const savedToday = chunks.filter((c) => c.ko.trim() && toDateKey(new Date(c.createdAt)) === today).length;
  return (
    <Card className="space-y-3 p-6 text-center" data-testid="recall-empty">
      <p className="text-4xl" aria-hidden>
        🌱
      </p>
      {chunks.length === 0 ? (
        <p className="font-bold">아직 저장한 내 문장이 없어요.</p>
      ) : (
        <p className="font-bold">오늘 꺼낼 내 문장은 없어요.</p>
      )}
      <p className="text-sm text-muted">
        {savedToday > 0 && `오늘 저장한 ${savedToday}문장은 내일부터 나와요. `}
        {next && `다음 복습: ${next}`}
        {!next && chunks.length === 0 && '대화문에서 배운 표현으로 내 얘기 문장을 만들어 저장하면, 다음 날부터 1·3·7·14·30일 간격으로 돌아와요.'}
      </p>
      <p className="text-sm">
        <Link to="/mine" className="font-bold text-brand" data-testid="recall-go-mine">
          ✍️ 내 문장 만들기 ›
        </Link>
      </p>
    </Card>
  );
}
