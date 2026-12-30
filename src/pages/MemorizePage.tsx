import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { contentStore, mistakeStore, poolStore, repos } from '@/repositories';
import { finishedToday } from '@/services/drill';
import { syncMistakeLines } from '@/services/bookmarks';
import type { MistakeItem } from '@/repositories/mistakeStore';
import { lineTargets, targetAt, targetKey, toMistakeInput, wholeLineTarget, type MarkTarget } from '@/services/mistakes/practice';
import { useLiveData } from '@/hooks/useLiveData';
import { useToast } from '@/hooks/useToast';
import { blankIndexes, blankPlanOf, DEFAULT_BLANK_LEVELS, normalizedRanks, tokensOf } from '@/services/prep/blanks';
import type { DialogueProgress, MemorizeStep, Rating, ReviewState, StudyLog } from '@/types/models';
import { dayLabelOf, isReviewDue, memorizedDate, recordReview, REVIEW_RATING_LABEL, reviewDateLabel, scheduleAfterMemorized, virtualState } from '@/services/dialogueReview';
import { intervalDaysForIndex } from '@/services/scheduler';
import { createId } from '@/utils/id';
import { toDateKey } from '@/utils/date';
import { STEP_NAMES } from '@/utils/labels';
import { wordsOf } from '@/utils/chunkMatch';
import { useUseful } from '@/components/dialogue/UsefulPanel';
import { AskPanel } from '@/components/questions/AskPanel';
import { LineSaveButtons } from '@/components/mine/LineSaveButtons';
import { normKey } from '@/repositories/mistakeStore';
import type { AskContext } from '@/services/questions';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button, LinkButton } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';
import { TapText } from '@/components/ui/TapText';
import { NotFoundPage } from './NotFoundPage';

/**
 * 5단계 대화문 암기 — 저장된 대화문과 빈칸 자료만 쓴다 (Gemini 호출 없음)
 * 1 전체 대화문 → 2 핵심 Chunk 빈칸 → 3 주요 단어 빈칸 → 4 대부분 빈칸 → 5 보지 않고 말하기
 * 빈칸 양(3·4단계)은 사용자가 조절하고, 진도·조절값은 이 기기에 저장한다.
 */

const STEPS: MemorizeStep[] = [1, 2, 3, 4, 5];
const ACCURACY: Record<Rating, number> = { easy: 1, hard: 0.6, wrong: 0.2 };

export function MemorizePage() {
  const { id = '' } = useParams();
  const toast = useToast();
  const data = useLiveData(async () => {
    const study = await contentStore.readDialogueStudy(id);
    return study ? { ...study, review: (await repos.reviewStates.get('dialogue', id)) ?? null } : study;
  }, [id]);
  /** 오늘 이 대화문으로 마무리 훈련(청크 변형 대화)을 끝냈는지 */
  const drillDone = useLiveData(() => finishedToday('dialogue', id), [id]);
  /** 내 문장(내 청크 리스트)에 이미 담긴 영어 — 줄 옆 `✓ 저장됨` 표시용 */
  const mineKeys = useLiveData(async () => new Set((await poolStore.listChunks()).map((c) => normKey(c.en))), []);
  const [step, setStep] = useState<MemorizeStep | null>(null);
  const [levels, setLevels] = useState<Record<3 | 4, number>>(DEFAULT_BLANK_LEVELS);
  const [firstLetter, setFirstLetter] = useState(true);
  const [korean, setKorean] = useState(true);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [revealAll, setRevealAll] = useState(false);
  /** 이번 단계에서 '틀림' 표시한 표현 (키: 표현) — 표시하는 순간 보관함에 담고, 다시 누르면 되돌린다 */
  const [marks, setMarks] = useState<Map<string, { id: string; previous: MistakeItem | null; label: string }>>(new Map());
  /** 💬 AI에게 물어볼 줄 (오른쪽 패널) */
  const [askLine, setAskLine] = useState<string | null>(null);
  const askRef = useRef<HTMLDivElement>(null);

  // 저장된 진도·빈칸 양으로 시작
  useEffect(() => {
    if (!data || step !== null) return;
    const p = data.progress;
    // 오늘 복습할 차례면 5단계(보지 않고 말하기)로 바로 연다
    const at = memorizedDate(p);
    const review = data.review ?? (at ? virtualState(id, at) : null);
    setStep(p?.memorized && isReviewDue(review) ? 5 : (p?.currentStep ?? 1));
    setLevels({ 3: p?.blankLevels?.[3] ?? DEFAULT_BLANK_LEVELS[3], 4: p?.blankLevels?.[4] ?? DEFAULT_BLANK_LEVELS[4] });
  }, [data, step]);
  useEffect(() => {
    setRevealed(new Set());
    setRevealAll(false);
    setMarks(new Map());
  }, [step]);

  const plan = useMemo(() => (data ? blankPlanOf(data.dialogue) : null), [data]);
  // ✨ 유용한 회화 표현 — 1단계 표시용 (기존 대화문의 분석 결과는 빈칸 자료를 바꾸지 않음)
  const useful = useUseful(data?.dialogue);
  const targetsByLine = useMemo(() => new Map((data?.dialogue.lines ?? []).map((l) => [l.id, lineTargets(data!.dialogue, l, useful.model)])), [data, useful.model]);
  if (data === undefined || step === null) return <Loading />;
  if (data === null || !plan) return <NotFoundPage message="대화문을 찾을 수 없어요." />;
  const { dialogue, progress } = data;
  const level = step === 3 || step === 4 ? levels[step] : 0;
  const memorizedAt = memorizedDate(progress);
  const reviewState: ReviewState | null = data.review ?? (memorizedAt ? virtualState(dialogue.id, memorizedAt) : null);

  const rateReview = async (rating: Rating) => {
    const next = recordReview(dialogue.id, data.review, memorizedAt, rating);
    await repos.reviewStates.put(next);
    await log(rating, true);
    toast(rating === 'wrong' ? '오늘 한 번 더 복습해요. 다시 외운 뒤 평가해 주세요.' : `복습 완료 — 다음 복습: ${reviewDateLabel(next.nextReviewAt)}`);
  };
  /** 틀림 표시 켜기·끄기 */
  const toggleMark = async (lineId: string, target: MarkTarget) => {
    const line = dialogue.lines.find((l) => l.id === lineId);
    if (!line || step === null) return;
    const key = targetKey(target);
    const cur = marks.get(key);
    const next = new Map(marks);
    if (cur) {
      next.delete(key);
      setMarks(next);
      await mistakeStore.revert(cur.id, cur.previous);
      // 줄 전체 표시를 취소하면 자동으로 들어간 북마크 복습에서도 뺀다 (아직 복습 전일 때)
      // 줄 전체 → 북마크 복습에서도 빼고, 통합 보관함 맞추기 (모든 종류)
      void syncMistakeLines().catch(() => undefined);
      return;
    }
    const label = target.kind === 'line' ? '줄 전체' : target.text;
    next.set(key, { id: '', previous: null, label });
    setMarks(next);
    const r = await mistakeStore.addWrong(toMistakeInput(dialogue, line, target), { step });
    setMarks((m) => (m.has(key) ? new Map(m).set(key, { id: r.id, previous: r.previous, label }) : m));
    // '✗ 이 줄 틀렸어요' → 북마크 문장 복습에도 (Chunk 설명·예문은 잠시 뒤 묶어서 요청)
    void syncMistakeLines(target.kind === 'line' ? { userAction: true } : {}).catch(() => undefined);
  };
  const canMark = step >= 2;
  const askContext = ((): AskContext | null => {
    const i = dialogue.lines.findIndex((l) => l.id === askLine);
    if (i < 0) return null;
    const textOf = (n: number) => dialogue.lines[n].segments.map((s) => s.text).join(' ');
    const around = [i - 1, i, i + 1].filter((n) => n >= 0 && n < dialogue.lines.length).map((n) => `${dialogue.lines[n].speaker}: ${textOf(n)}`);
    return { sentenceEn: textOf(i), sentenceKo: dialogue.lines[i].korean ?? '', contextEn: around.join(' / '), dialogueId: dialogue.id, dialogueTitle: dialogue.title, lineIds: [dialogue.lines[i].id] };
  })();
  const openAsk = (lineId: string) => {
    setAskLine(lineId);
    // 좁은 화면에서는 패널이 아래에 있으니 그쪽으로
    if (window.matchMedia('(max-width: 767px)').matches) requestAnimationFrame(() => askRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const numberOf = new Map(data.sentences.map((s) => [s.id, s.aiNumber ?? s.order]));

  const save = async (patch: Partial<DialogueProgress>) => {
    const now = new Date().toISOString();
    const base: DialogueProgress = progress ?? { id: dialogue.id, dialogueId: dialogue.id, currentStep: 1, highestCompletedStep: 0, stepResults: [], memorized: false, memorizedAt: null, blankMastery: {}, updatedAt: now };
    await contentStore.putDialogueProgress({ ...base, ...patch, blankLevels: { ...base.blankLevels, ...levels, ...patch.blankLevels }, updatedAt: now });
  };

  /** 학습 기록 한 줄 (홈의 '오늘 학습' 횟수) */
  const log = (rating: Rating, isReview: boolean) => {
    const now = new Date();
    const entry: StudyLog = { id: createId(), timestamp: now.toISOString(), date: toDateKey(now), activity: 'dialogue_step', itemType: 'dialogue', itemId: dialogue.id, step, rating, accuracy: ACCURACY[rating], isReview };
    return repos.studyLogs.add(entry);
  };

  const rate = async (rating: Rating) => {
    const done = rating !== 'wrong';
    const highest = (done ? Math.max(progress?.highestCompletedStep ?? 0, step) : (progress?.highestCompletedStep ?? 0)) as DialogueProgress['highestCompletedStep'];
    const next = (done && step < 5 ? step + 1 : step) as MemorizeStep;
    const memorized = (progress?.memorized ?? false) || (step === 5 && rating === 'easy');
    await save({
      stepResults: [...(progress?.stepResults ?? []), { step, accuracy: ACCURACY[rating], rating, completedAt: new Date().toISOString() }],
      highestCompletedStep: highest,
      currentStep: next,
      memorized,
      memorizedAt: memorized ? (progress?.memorizedAt ?? new Date().toISOString()) : null,
    });
    await log(rating, false);
    // 처음 암기를 마친 순간: 1일 뒤 첫 복습 일정 (이미 일정이 있으면 그대로)
    const first = memorized && !progress?.memorized ? scheduleAfterMemorized(dialogue.id, data.review) : null;
    if (first) await repos.reviewStates.put(first);
    if (first) toast('대화문을 통째로 외웠어요! 내일 첫 복습이 잡혔어요.');
    else if (memorized && step === 5) toast('대화문을 통째로 외웠어요!');
    else if (done) toast(`${step}단계 완료 — 다음 단계로 넘어가요`);
    else toast('이 단계를 한 번 더 해 봐요');
    if (next !== step) setStep(next);
  };

  return (
    <div className="space-y-4" data-testid="memorize-page">
      <PageHeader back={{ to: `/dialogues/${dialogue.id}`, label: '대화문' }} title={dialogue.title} description="대화문을 통째로 외워요. 단계마다 빈칸이 늘어나요." />
      {dialogue.archivedAt && (
        <p className="mb-3 rounded-xl bg-canvas p-2.5 text-sm text-muted" data-testid="memorize-archived">
          보관된 Day 자료예요 · 오늘 복습에는 나오지 않아요. 연습은 계속할 수 있고, 진도는 이 대화문에만 기록돼요.
        </p>
      )}

      {reviewState && progress?.memorized && (
        <ReviewCard
          due={isReviewDue(reviewState)}
          label={dayLabelOf(dialogue.sourceDays ?? [], '이 대화문')}
          state={reviewState}
          onRate={(r) => void rateReview(r)}
        />
      )}

      <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label="암기 단계">
        {STEPS.map((s) => {
          const done = (progress?.highestCompletedStep ?? 0) >= s;
          return (
            <button
              key={s}
              role="tab"
              aria-selected={step === s}
              onClick={() => setStep(s)}
              data-testid={`step-${s}`}
              className={`shrink-0 rounded-full px-3 py-2 text-sm font-semibold transition-colors ${step === s ? 'bg-ink text-white' : done ? 'bg-ok-soft text-ok' : 'border border-line bg-surface text-muted'}`}
            >
              {done ? '✓ ' : ''}
              {s}. {STEP_NAMES[s]}
            </button>
          );
        })}
      </div>

      <Card className="space-y-3 p-4">
        {(step === 3 || step === 4) && (
          <label className="flex flex-wrap items-center gap-3 text-sm" data-testid="blank-level">
            빈칸 양
            <input
              type="range"
              min={step === 3 ? 10 : 40}
              max={step === 3 ? 60 : 100}
              step={5}
              value={levels[step]}
              onChange={(e) => setLevels({ ...levels, [step]: Number(e.target.value) })}
              onPointerUp={() => void save({})}
              onKeyUp={() => void save({})}
              className="w-44"
              aria-label="빈칸 양"
            />
            <b className="tabular-nums">{levels[step]}%</b>
          </label>
        )}
        <div className="flex flex-wrap gap-2 text-sm">
          {step >= 2 && step <= 4 && (
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={firstLetter} onChange={(e) => setFirstLetter(e.target.checked)} /> 첫 글자 힌트
            </label>
          )}
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={korean} onChange={(e) => setKorean(e.target.checked)} /> 한국어 보기
          </label>
          {step >= 2 && (
            <Button size="sm" variant="ghost" onClick={() => setRevealAll((v) => !v)} data-testid="reveal-all">
              {revealAll ? '다시 가리기' : step === 5 ? '영어 전체 보기' : '정답 모두 보기'}
            </Button>
          )}
        </div>
        <p className="text-xs text-subtle">
          {step === 1 && '노란 표시 = 강사가 가르친 ★ 핵심 Chunk, 하늘색 표시 = ✨ 유용한 회화 표현이에요. 소리 내어 몇 번 읽어 보세요.'}
          {step === 2 && '핵심 Chunk가 빈칸이에요. 빈칸을 누르면 정답이 보여요.'}
          {step === 3 && '핵심 Chunk에 더해 ✨ 유용한 회화 표현과 주요 단어가 빈칸이에요. 빈칸 양을 조절할 수 있어요.'}
          {step === 4 && '문장 대부분이 빈칸이에요. 한국어를 보고 영어로 말해 보세요.'}
          {step === 5 && '영어를 보지 않고 한국어만 보고 대화 전체를 말해 보세요. 줄을 누르면 영어가 보여요.'}
          {step >= 2 && step <= 4 && ' 틀린 곳은 정답을 한 번 더 누르면 ✗ 표시되고 ‘틀린 표현 보관함’에 담겨요.'}
          {step === 5 && ' 틀린 줄은 ‘✗ 이 줄 틀렸어요’, 틀린 표현은 그 단어를 누르면 보관함에 담겨요.'}
        </p>
      </Card>

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_300px] lg:grid-cols-[minmax(0,1fr)_330px]">
      <Card className="min-w-0 p-4 sm:p-5">
        <ol className="flex flex-col gap-3" data-testid="memorize-lines">
          {dialogue.lines.map((line) => {
            const en = line.segments.map((s) => s.text).join(' ');
            const ranks = normalizedRanks(plan, line.id);
            const wpos = wordsOf(en);
            const uspans = useful.model?.spans.get(line.id) ?? [];
            const blanks = blankIndexes(ranks, line.id, step, level);
            const lineOpen = revealAll || revealed.has(`${line.id}:all`);
            const isA = line.speaker === 'A';
            return (
              <li key={line.id} className={`flex items-start gap-2.5 ${isA ? '' : 'flex-row-reverse'}`} data-bm-line={line.id} data-bm-ko={line.korean} data-bm-dialogue={dialogue.id} data-bm-title={dialogue.title}>
                <span className={`mt-1 grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold text-white ${isA ? 'bg-brand' : 'bg-ink/80'}`}>{line.speaker}</span>
                <div className={`max-w-[88%] rounded-2xl px-4 py-3 ${isA ? 'rounded-tl-md bg-brand-soft' : 'rounded-tr-md border border-line bg-surface'} ${askLine === line.id ? 'ring-2 ring-info' : ''}`}>
                  {line.sourceSentenceId && numberOf.has(line.sourceSentenceId) && <p className="mb-1 text-[11px] font-bold text-brand">원문 {numberOf.get(line.sourceSentenceId)}번 문장</p>}
                  {step === 5 && !lineOpen ? (
                    <button type="button" className="en text-left text-[15px] text-subtle underline decoration-dotted" onClick={() => setRevealed(new Set([...revealed, `${line.id}:all`]))} data-testid="line-hidden">
                      (영어 보기)
                    </button>
                  ) : (
                    <p className="en text-[16.5px] leading-relaxed text-ink" data-testid="memorize-line" data-bm-en={en} spellCheck={false}>
                      {tokensOf(en).map((t, i) => {
                        if (!t.word) return <span key={i}>{t.text}</span>;
                        const isChunk = ranks[t.index] === 1;
                        const isExtra = ranks[t.index] === 2 || (step === 1 && !isChunk && uspans.some((u) => wpos[t.index] && wpos[t.index].start >= u.s && wpos[t.index].end <= u.e));
                        const key = `${line.id}:${t.index}`;
                        const hidden = step !== 5 && blanks.has(t.index) && !revealAll && !revealed.has(key);
                        if (hidden)
                          return (
                            <TapText
                              key={i}
                              onTap={() => setRevealed(new Set([...revealed, key]))}
                              testId="blank"
                              className={`mx-px inline-block rounded border-b-2 px-0.5 text-left align-baseline ${isChunk ? 'border-key-ink bg-key/60' : isExtra ? 'border-info bg-info-soft' : 'border-line-strong bg-canvas'}`}
                              style={{ minWidth: `${Math.max(2, t.text.length) * 0.62}em` }}
                              ariaLabel="빈칸 — 눌러서 정답 보기"
                            >
                              <span className="text-subtle">{firstLetter ? t.text[0] : ''}</span>
                            </TapText>
                          );
                        if (canMark && blanks.has(t.index)) {
                          const w = wpos[t.index];
                          const target = targetAt(targetsByLine.get(line.id) ?? [], en, w.start, w.end);
                          const marked = marks.has(targetKey(target)) || marks.has(targetKey(wholeLineTarget(line)));
                          return (
                            <TapText
                              key={i}
                              onTap={() => void toggleMark(line.id, target)}
                              testId={marked ? 'marked-word' : 'markable-word'}
                              ariaPressed={marked}
                              title={marked ? `${target.text} — 틀림 표시 취소` : `${target.text} — 틀렸으면 눌러서 표시`}
                              className={`rounded px-px align-baseline font-semibold ${marked ? 'bg-danger-soft text-danger ring-1 ring-inset ring-danger/40' : 'text-brand hover:bg-brand-soft'}`}
                            >
                              {t.text}
                            </TapText>
                          );
                        }
                        return (
                          <span key={i} className={step === 1 && isChunk ? 'rounded bg-key px-0.5' : step === 1 && isExtra ? 'rounded bg-info-soft px-0.5' : blanks.has(t.index) ? 'font-semibold text-brand' : ''}>
                            {t.text}
                          </span>
                        );
                      })}
                    </p>
                  )}
                  {(korean || step === 5) && <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted">{line.korean}</p>}
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => (askLine === line.id ? setAskLine(null) : openAsk(line.id))}
                    data-testid="ask-line"
                    aria-pressed={askLine === line.id}
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${askLine === line.id ? 'bg-info text-white' : 'border border-line text-subtle hover:text-info'}`}
                  >
                    💬 질문
                  </button>
                  {mineKeys && (step !== 5 || lineOpen) && <LineSaveButtons en={en} ko={line.korean} savedKeys={mineKeys} />}
                  {step >= 4 && (step === 4 || lineOpen) && (
                    <button
                      type="button"
                      onClick={() => void toggleMark(line.id, wholeLineTarget(line))}
                      data-testid="mark-line"
                      aria-pressed={marks.has(targetKey(wholeLineTarget(line)))}
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${marks.has(targetKey(wholeLineTarget(line))) ? 'bg-danger text-white' : 'border border-line text-subtle hover:text-danger'}`}
                    >
                      {marks.has(targetKey(wholeLineTarget(line))) ? '✗ 이 줄 틀림 (취소)' : '✗ 이 줄 틀렸어요'}
                    </button>
                  )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </Card>
      <div ref={askRef} className="min-w-0 scroll-mt-20 md:sticky md:top-4 md:self-start md:max-h-[calc(100dvh-2rem)] md:overflow-y-auto">
        <AskPanel selected={askContext} onClear={() => setAskLine(null)} />
      </div>
      </div>

      {marks.size > 0 && (
        <Card className="flex flex-wrap items-center gap-2 border-danger/30 bg-danger-soft/40 p-3.5 text-sm" data-testid="marked-summary">
          <span className="font-bold text-danger">✗ 틀린 표현 {marks.size}개</span>
          <span className="min-w-0 flex-1 truncate text-muted">{[...marks.values()].map((m) => m.label).join(' · ')}</span>
          <span className="text-xs text-muted">보관함에 담았어요</span>
          <LinkButton to="/review?filter=wrong" size="sm" variant="ghost" data-testid="open-mistakes">
            보관함
          </LinkButton>
        </Card>
      )}

      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="text-sm">
          <Badge tone="brand">{step}단계</Badge> <span className="text-muted">스스로 확인해 보세요</span>
          {progress?.memorized && <Badge tone="ok" className="ml-2">암기 완료</Badge>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => void rate('wrong')} data-testid="rate-wrong">
            못 했어요
          </Button>
          <Button size="sm" variant="soft" onClick={() => void rate('hard')} data-testid="rate-hard">
            헷갈려요
          </Button>
          <Button size="sm" onClick={() => void rate('easy')} data-testid="rate-easy">
            다 맞혔어요
          </Button>
        </div>
      </Card>

      {(progress?.highestCompletedStep ?? 0) >= 1 && (
        <Link
          to={`/speak?dialogue=${encodeURIComponent(dialogue.id)}`}
          className="flex items-center gap-3 rounded-2xl border border-brand/40 bg-brand-soft/50 px-4 py-3.5 hover:bg-brand-soft"
          data-testid="speak-open"
        >
          <span className="text-2xl" aria-hidden>
            🎤
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-extrabold">이 대화문 표현으로 바로 말하기</span>
            <span className="block text-xs text-muted">외운 표현을 입 밖으로 — 순발력 → 바꿔 말하기 → 내 얘기로 대답 (약 5분 · AI 없음)</span>
          </span>
          <span className="text-brand" aria-hidden>
            ›
          </span>
        </Link>
      )}

      {(progress?.highestCompletedStep ?? 0) >= 5 && (
        <details className="group text-center text-xs text-subtle" data-testid="finish-more">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-full px-3 py-1.5 hover:text-muted" data-testid="finish-more-toggle">
            더 보기 <span className="transition group-open:rotate-180">▾</span>
          </summary>
          <p className="mt-1 flex flex-wrap items-center justify-center gap-x-1 gap-y-1 text-center text-sm text-muted" data-testid="finish-practice">
            <span className="font-semibold">➕ 추가 훈련</span>
            {drillDone && (
              <Badge tone="ok" className="mr-1">
                <span data-testid="drill-done-badge">실전 변형 오늘 완료</span>
              </Badge>
            )}
            <LinkButton to={`/drill?dialogue=${encodeURIComponent(dialogue.id)}`} size="sm" variant="ghost" data-testid="drill-open">
              🎯 실전 변형
            </LinkButton>
            ·
            <LinkButton to={`/practice?dialogue=${dialogue.id}`} size="sm" variant="ghost" data-testid="start-practice">
              ✍️ 실전 영작 5문제
            </LinkButton>
          </p>
        </details>
      )}
    </div>
  );
}

/** 누적 복습 — 오늘 복습할 차례면 평가 버튼, 아니면 다음 복습일 */
function ReviewCard({ due, label, state, onRate }: { due: boolean; label: string; state: ReviewState; onRate: (r: Rating) => void }) {
  const no = Math.max(1, state.reviewCount);
  if (!due)
    return (
      <p className="rounded-2xl bg-ok-soft px-4 py-3 text-sm text-ok" data-testid="review-next">
        암기 완료 · 다음 복습: <b>{reviewDateLabel(state.nextReviewAt)}</b> ({intervalDaysForIndex(state.intervalIndex)}일 간격)
      </p>
    );
  return (
    <Card className="space-y-3 border-brand/40 p-4" data-testid="review-card">
      <div>
        <p className="font-extrabold">
          오늘 복습할 차례예요 · {label} · {no}번째 복습
        </p>
        <p className="mt-1 text-sm text-muted">5단계 ‘보지 않고 말하기’로 대화문 전체를 떠올려 본 뒤, 얼마나 기억했는지 골라 주세요. 다음 복습일이 자동으로 정해져요.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => onRate('wrong')} data-testid="review-wrong">
          {REVIEW_RATING_LABEL.wrong}
        </Button>
        <Button size="sm" variant="soft" onClick={() => onRate('hard')} data-testid="review-hard">
          {REVIEW_RATING_LABEL.hard}
        </Button>
        <Button size="sm" onClick={() => onRate('easy')} data-testid="review-easy">
          {REVIEW_RATING_LABEL.easy}
        </Button>
      </div>
    </Card>
  );
}
