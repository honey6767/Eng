import type { StudyDatabase } from '@/db/database';
import { DAY_EXCLUSIONS_META_KEY, DAY_REVIEW_CONFIRMED_META_KEY, excludedSetOf, isOriginalCandidate, parseDayExclusions, subtitleCandidatesOf, type DayExclusions } from '@/services/days/daySeries';
import { currentTranscriptOf } from '@/services/days/numberedSentences';
import type { AiTaskRequest } from '@/types/aiApi';
import type { DayAssignment, Dialogue, DialogueProgress, Expression, ExtractionDraft, ExtractionJob, KeySentence, LearningItem, ReviewState, Transcript, Video } from '@/types/models';
import { hasContent, type ContentContext, type ContentPlan } from '@/services/content/contentService';
import { currentDayDialogue, dayDialoguesOf, dayMaterialRequestIds, hasDayDialogue, type PackContext, type PackPlan } from '@/services/prep/packService';

/**
 * 학습 콘텐츠(문장·Chunk)·통합 대화문 저장소
 *
 * 쓰기 범위
 * - 추가만: keySentences · expressions · learningItems · dialogues 에 새 레코드를 더한다 (기존 레코드는 바꾸지 않음)
 * - 사용자 선택 표시: AI가 만든 문장·Chunk 레코드의 selected 값만 바꾼다
 * - 진행 중 AI 요청: appMeta 새 키 'aiTasks' (같은 요청 식별자로 이어서 조회하기 위해)
 */

export const META_AI_TASKS = 'aiTasks';
/** 학습 자료 자동 생성 대기열 상태 (appMeta 새 키) */
export const META_PREP = 'prepState';

export interface PrepVideoState {
  status: 'failed' | 'skipped';
  /** dayuser: Day 1~100 영상의 Day 자료 (사용자 문장) */
  stage: 'transcript' | 'pack' | 'daypack' | 'dayuser' | 'daysentences';
  error: { code: string; message: string; httpStatus: number | null };
  attempts: number;
  updatedAt: string;
}

export interface PrepState {
  /** '기존 영상 자료 만들기 시작'을 누름 → 모든 영상의 빠진 자료를 차례로 */
  allStarted: boolean;
  /** 새로 등록·'학습 시작'으로 넣은 영상 (먼저 처리) */
  queue: string[];
  /** 실패·건너뜀 기록 (성공하면 지움) */
  videos: Record<string, PrepVideoState>;
  /** '실패만 다시 시도'로 다음 한 번은 결과를 모르는 실패도 다시 요청 */
  retry: string[];
  pausedUntil: string | null;
  pauseReason: string | null;
  pauseMessage: string | null;
  /** 사용자가 직접 넣은 영상(버튼·다시 시도) — 자동 준비 몫으로 세지 않는다. 없으면 [] */
  manual?: string[];
  /** Gemini 한도 초과로 보류된 횟수 (영상별) — 초기화 뒤 1번만 이어서 보낸다 */
  held?: Record<string, number>;
  /** 자동 준비 몫을 다 써서 자동 영상만 멈춘 시각 (이 시각까지 사용자가 넣은 영상만 처리) */
  autoPausedUntil?: string | null;
  /** Gemini 처리 실패로 대기열을 멈춤 — 사용자가 '이어서 만들기'를 누를 때까지 (앱을 다시 열어도 그대로) */
  stopped?: { code: string; message: string; at: string } | null;
  /**
   * '기존 자료 보관하고 새로 만들기' 작업 (영상별 1개). jobId는 작업마다 새로 발급하고, 같은 작업의 중복 클릭·재시도에만 같은 값을 쓴다.
   * 요청 기록 키는 jobId로 만든다 → 이전 작업의 결과를 새 작업이 다시 쓰지 않는다. 성공·되돌리기 때 지운다
   */
  rebuild?: Record<string, DayRebuildJob>;
  updatedAt: string;
}

export interface DayRebuildJob {
  jobId: string;
  /** 작업을 시작할 때의 현재 Day 대화문 (저장 때 그대로일 때만 보관·저장) */
  fromDialogueId: string;
  createdAt: string;
}

export const emptyPrepState = (): PrepState => ({ allStarted: false, queue: [], videos: {}, retry: [], pausedUntil: null, pauseReason: null, pauseMessage: null, updatedAt: new Date(0).toISOString() });

export interface PrepOverview {
  videos: Video[];
  transcripts: Transcript[];
  days: DayAssignment[];
  sentences: KeySentence[];
  items: LearningItem[];
  dialogues: Dialogue[];
  jobs: ExtractionJob[];
  drafts: ExtractionDraft[];
  /** Day 자료에서 뺀 문장 (appMeta 'dayExclusions', 없으면 빈 값) */
  dayExclusions: DayExclusions;
  /** 확인 필요 자막 번호 문장 중 사용자가 확인하고 넣기로 한 문장 (appMeta 'dayReviewConfirmed', 없으면 빈 값) */
  dayReviewConfirmed: DayExclusions;
}

/** 뺀 문장 바꾸기 결과 — ok 말고는 아무것도 바꾸지 않음 */
export type DayExclusionResult = 'ok' | 'not_found' | 'not_user_sentence' | 'has_material';
/** 기존 자료 보관 + 새 Day 자료 저장 결과 — changed: 현재 자료가 시작할 때와 달라 아무것도 쓰지 않음 · already: 같은 결과가 이미 저장됨 */
export type DayRebuildApplyResult = { status: 'ok'; plan: PackPlan } | { status: 'changed' | 'already' | 'not_found' };
/** 보관 자료 되돌리기 결과 — already: 이미 현재 자료 · changed: 현재 자료가 예상과 달라 바꾸지 않음 */
export type DayRestoreResult = 'ok' | 'already' | 'changed' | 'not_found';

export interface AiTaskState {
  requestId: string;
  body: AiTaskRequest;
  status: 'sent' | 'succeeded' | 'applied' | 'failed';
  startedAt: string;
  updatedAt: string;
  /** 받은 결과 (저장 전까지만 보관, 저장 후 지움) */
  resultText: string | null;
  error: { code: string; message: string; httpStatus: number | null } | null;
}

export interface VideoContentContext {
  video: Video;
  transcript: Transcript | undefined;
  day: DayAssignment | undefined;
  sentences: KeySentence[];
  items: LearningItem[];
  /** 이 영상 학습 항목의 표현 */
  expressions: Expression[];
}

export interface CombineContext {
  videos: Video[];
  days: DayAssignment[];
  items: LearningItem[];
  expressions: Expression[];
  sentences: KeySentence[];
  expressionReviews: ReviewState[];
  /** 보관된 Day 자료를 만든 요청 식별자 — 그 자료의 학습 항목은 통합 대화문 후보에서 뺀다 (항목은 그대로) */
  archivedRequestIds?: Set<string>;
}

export interface ContentStore {
  getTask(key: string): Promise<AiTaskState | null>;
  putTask(key: string, state: AiTaskState | null): Promise<void>;
  /** 이 접두어로 시작하는 요청 기록들 (읽기만) */
  listTasks(prefix: string): Promise<Record<string, AiTaskState>>;
  readVideo(videoId: string): Promise<VideoContentContext | null>;
  /** 한 트랜잭션 안에서 지금 상태를 다시 읽어 계획을 만들고 추가만 한다. 이미 저장돼 있으면 null */
  applyContent(videoId: string, plan: (ctx: Omit<ContentContext, 'result' | 'requestId' | 'now' | 'newId' | 'dayNumber'>) => ContentPlan): Promise<ContentPlan | null>;
  setSentenceSelected(id: string, selected: boolean): Promise<void>;
  setChunkSelected(id: string, selected: boolean): Promise<void>;
  readCombine(): Promise<CombineContext>;
  /** 누적 복습 일정 계산용 (읽기만) */
  readReviewInput(): Promise<{ dialogues: Dialogue[]; progress: DialogueProgress[]; reviewStates: ReviewState[]; days: DayAssignment[] }>;
  getPrep(): Promise<PrepState>;
  /** 읽고 바꾸기 (한 트랜잭션) */
  updatePrep(fn: (s: PrepState) => PrepState): Promise<PrepState>;
  readPrepOverview(): Promise<PrepOverview>;
  /** 공통 Chunk·Day 대화문 저장 — 추가만. 이미 Day 대화문이 있으면 null */
  /** Day 정리 목록 (읽기 전용 — 영상 목록의 Day/일반 구분용) */
  listDayAssignments(): Promise<DayAssignment[]>;
  /** 이 영상에서 Day 자료에서 뺀 문장 id */
  getDayExcluded(videoId: string): Promise<Set<string>>;
  /**
   * Day 자료에서 빼기·다시 넣기 — appMeta 'dayExclusions' 기록만 바꾼다 (문장·학습·복습 기록은 그대로).
   * 사용자 문장·영상 원문 후보만, 그 영상에 Day 자료(AI Day 대화문)가 아직 없을 때만. 요청 대기·진행 중 확인은 대기열이 한다
   */
  setDayExcluded(videoId: string, sentenceId: string, excluded: boolean): Promise<DayExclusionResult>;
  /** 확인 필요 자막 번호 문장 중 사용자가 확인하고 넣기로 한 문장 id */
  getDayReviewConfirmed(videoId: string): Promise<Set<string>>;
  /**
   * 확인 필요 자막 번호 문장을 확인하고 넣기 / 확인 취소 — appMeta 'dayReviewConfirmed' 기록만 바꾼다 (문장·뺀 문장·학습 기록은 그대로).
   * 지금 자막에서 확인 필요인 문장만, 그 영상에 Day 자료가 아직 없을 때만
   */
  setDayReviewConfirmed(videoId: string, sentenceId: string, confirmed: boolean): Promise<DayExclusionResult>;
  applyPack(videoId: string, plan: (ctx: Omit<PackContext, 'content' | 'pack' | 'requestId' | 'now' | 'newId' | 'dayNumber'>) => PackPlan): Promise<PackPlan | null>;
  /**
   * 기존 Day 자료 보관 + 새 Day 자료 저장 (한 트랜잭션). 현재 자료가 fromDialogueId가 아니면 아무것도 쓰지 않는다.
   * 새 자료는 추가만 하고(보관될 자료들의 학습 항목은 계산에서 빼 새로 만든다), 기존 대화문에는 보관 표시 3개만 쓴다
   */
  applyDayRebuild(videoId: string, fromDialogueId: string, plan: (ctx: Omit<PackContext, 'content' | 'pack' | 'requestId' | 'now' | 'newId' | 'dayNumber'>) => PackPlan, now: string): Promise<DayRebuildApplyResult>;
  /** 보관 자료를 현재 자료로 되돌리기 (한 트랜잭션): 현재 자료에 보관 표시, 고른 자료의 보관 표시를 뗀다. 아무것도 지우지 않는다 */
  restoreDayMaterial(videoId: string, archivedId: string, expectedCurrentId: string, now: string): Promise<DayRestoreResult>;
  readDialogueStudy(dialogueId: string): Promise<{ dialogue: Dialogue; progress: DialogueProgress | undefined; sentences: KeySentence[] } | null>;
  /** 이 대화문의 암기 진도만 저장 */
  putDialogueProgress(p: DialogueProgress): Promise<void>;
  /** 같은 id가 있으면 그대로 두고 false */
  addDialogue(d: Dialogue): Promise<boolean>;
  /** ✏️ 줄 직접 수정 — 이미 있는 대화문만 바꿔 쓴다 (없으면 false). 다른 대화문·진도·복습 기록은 건드리지 않는다 */
  replaceDialogue(d: Dialogue): Promise<boolean>;
  /**
   * Gemini가 영상에서 찾은 Day 번호 문장 추가 (한 트랜잭션, 추가만).
   * 그 사이 이 영상에 Day 재료 문장(원문 후보·직접 넣은 문장)이 생겼으면 아무것도 쓰지 않고 'exists'
   */
  addDayVideoSentences(videoId: string, make: (existing: KeySentence[]) => KeySentence[] | null): Promise<'ok' | 'exists' | 'not_found'>;
  /** 길이를 모르던 영상에 공식 API로 알아낸 길이만 채운다 (이미 있으면 그대로) */
  fillVideoDuration(videoId: string, durationSec: number, now: string): Promise<void>;
}

export function createContentStore(db: StudyDatabase): ContentStore {
  const readTasks = async () => ((await db.appMeta.get(META_AI_TASKS))?.value as Record<string, AiTaskState> | undefined) ?? {};
  return {
    getTask: async (key) => (await readTasks())[key] ?? null,
    listTasks: async (prefix) => Object.fromEntries(Object.entries(await readTasks()).filter(([k]) => k.startsWith(prefix))),
    putTask: (key, state) =>
      db.transaction('rw', db.appMeta, async () => {
        const all = { ...(await readTasks()) };
        if (state) all[key] = state;
        else delete all[key];
        await db.appMeta.put({ key: META_AI_TASKS, value: all });
      }),
    readVideo: async (videoId) => {
      const video = await db.videos.get(videoId);
      if (!video) return null;
      const [transcripts, day, sentences, items] = await Promise.all([
        db.transcripts.where('videoId').equals(videoId).toArray(),
        db.dayAssignments.where('videoId').equals(videoId).first(),
        db.keySentences.where('videoId').equals(videoId).toArray(),
        db.learningItems.where('videoId').equals(videoId).toArray(),
      ]);
      const transcript = transcripts.find((t) => t.status === 'success' && (t.segments.length > 0 || t.rawText.trim().length > 0));
      const expressions = (await db.expressions.bulkGet([...new Set(items.map((i) => i.expressionId))])).filter((e): e is Expression => !!e);
      return { video, transcript, day, sentences, items, expressions };
    },
    applyContent: (videoId, plan) =>
      db.transaction('rw', [db.videos, db.keySentences, db.expressions, db.learningItems], async () => {
        const video = await db.videos.get(videoId);
        if (!video) return null;
        const existingSentences = await db.keySentences.where('videoId').equals(videoId).toArray();
        const existingItems = await db.learningItems.where('videoId').equals(videoId).toArray();
        if (hasContent(existingSentences, existingItems)) return null;
        const expressions = await db.expressions.toArray();
        const p = plan({ video, existingSentences, existingItems, expressionIdByKey: new Map(expressions.map((e) => [e.normalizedKey, e.id])) });
        if (p.sentences.length) await db.keySentences.bulkAdd(p.sentences);
        if (p.expressions.length) await db.expressions.bulkAdd(p.expressions);
        if (p.items.length) await db.learningItems.bulkAdd(p.items);
        return p;
      }),
    setSentenceSelected: async (id, selected) => {
      const s = await db.keySentences.get(id);
      if (s?.origin === 'ai_extracted') await db.keySentences.update(id, { selected });
    },
    setChunkSelected: async (id, selected) => {
      const li = await db.learningItems.get(id);
      if (li) await db.learningItems.update(id, { selected });
    },
    readCombine: () =>
      db.transaction('r', [db.videos, db.dayAssignments, db.learningItems, db.expressions, db.keySentences, db.reviewStates, db.dialogues], async () => ({
        videos: await db.videos.toArray(),
        days: await db.dayAssignments.toArray(),
        items: await db.learningItems.toArray(),
        expressions: await db.expressions.toArray(),
        sentences: await db.keySentences.toArray(),
        expressionReviews: await db.reviewStates.where('itemType').equals('expression').toArray(),
        archivedRequestIds: new Set((await db.dialogues.toArray()).filter((d) => d.archivedAt && d.kind === 'original' && d.generatedBy === 'ai').map((d) => (d.id.startsWith('dlg-day-') ? d.id.slice('dlg-day-'.length) : (d.aiRequestId ?? ''))).filter(Boolean)),
      })),
    readReviewInput: () =>
      db.transaction('r', [db.dialogues, db.dialogueProgress, db.reviewStates, db.dayAssignments], async () => ({
        dialogues: await db.dialogues.toArray(),
        progress: await db.dialogueProgress.toArray(),
        reviewStates: await db.reviewStates.where('itemType').equals('dialogue').toArray(),
        days: await db.dayAssignments.toArray(),
      })),
    getPrep: async () => ({ ...emptyPrepState(), ...(((await db.appMeta.get(META_PREP))?.value as Partial<PrepState> | undefined) ?? {}) }),
    updatePrep: (fn) =>
      db.transaction('rw', db.appMeta, async () => {
        const cur = { ...emptyPrepState(), ...(((await db.appMeta.get(META_PREP))?.value as Partial<PrepState> | undefined) ?? {}) };
        const next = { ...fn(cur), updatedAt: new Date().toISOString() };
        await db.appMeta.put({ key: META_PREP, value: next });
        return next;
      }),
    readPrepOverview: () =>
      db.transaction('r', [db.videos, db.transcripts, db.dayAssignments, db.keySentences, db.learningItems, db.dialogues, db.extractionJobs, db.extractionDrafts, db.appMeta], async () => ({
        videos: await db.videos.toArray(),
        transcripts: await db.transcripts.toArray(),
        days: await db.dayAssignments.toArray(),
        sentences: await db.keySentences.toArray(),
        items: await db.learningItems.toArray(),
        dialogues: await db.dialogues.toArray(),
        jobs: await db.extractionJobs.toArray(),
        drafts: await db.extractionDrafts.toArray(),
        dayExclusions: parseDayExclusions((await db.appMeta.get(DAY_EXCLUSIONS_META_KEY))?.value),
        dayReviewConfirmed: parseDayExclusions((await db.appMeta.get(DAY_REVIEW_CONFIRMED_META_KEY))?.value),
      })),
    listDayAssignments: () => db.dayAssignments.toArray(),
    getDayExcluded: async (videoId) => excludedSetOf(parseDayExclusions((await db.appMeta.get(DAY_EXCLUSIONS_META_KEY))?.value), videoId),
    getDayReviewConfirmed: async (videoId) => excludedSetOf(parseDayExclusions((await db.appMeta.get(DAY_REVIEW_CONFIRMED_META_KEY))?.value), videoId),
    setDayReviewConfirmed: (videoId, sentenceId, confirmed) =>
      db.transaction('rw', [db.appMeta, db.keySentences, db.dialogues, db.transcripts], async (): Promise<DayExclusionResult> => {
        // 지금 자막에서 '확인 필요'인 자막 번호 문장만 (확인 기록 없이 계산 — 문장 레코드는 만들지 않는다)
        const c = subtitleCandidatesOf(videoId, await db.keySentences.where('videoId').equals(videoId).toArray(), currentTranscriptOf(await db.transcripts.where('videoId').equals(videoId).toArray())).find((x) => x.id === sentenceId);
        if (!c) return 'not_found';
        if (!c.numberReview) return 'not_user_sentence';
        // Day 자료가 있어도 확인할 수 있다 — 새로 만들 자료의 재료에만 영향
        const all = parseDayExclusions((await db.appMeta.get(DAY_REVIEW_CONFIRMED_META_KEY))?.value);
        const ids = new Set(all[videoId] ?? []);
        if (confirmed) ids.add(sentenceId);
        else ids.delete(sentenceId);
        const next = { ...all };
        if (ids.size) next[videoId] = [...ids];
        else delete next[videoId];
        await db.appMeta.put({ key: DAY_REVIEW_CONFIRMED_META_KEY, value: next });
        return 'ok';
      }),
    setDayExcluded: (videoId, sentenceId, excluded) =>
      db.transaction('rw', [db.appMeta, db.keySentences, db.dialogues, db.transcripts], async (): Promise<DayExclusionResult> => {
        // 저장된 문장, 또는 아직 저장 전인 자막 번호 문장(같은 자막이면 같은 id) — 문장 자체는 만들거나 바꾸지 않고 뺀 문장 기록만 바꾼다
        const s =
          (await db.keySentences.get(sentenceId)) ??
          subtitleCandidatesOf(videoId, await db.keySentences.where('videoId').equals(videoId).toArray(), currentTranscriptOf(await db.transcripts.where('videoId').equals(videoId).toArray())).find((x) => x.id === sentenceId);
        if (!s || s.videoId !== videoId) return 'not_found';
        // Day 자료 재료만: 사용자 문장 또는 영상 원문 후보(AI가 자막에서 찾은 번호 문장). 그 밖의 AI 문장은 거절
        if (s.origin === 'ai_extracted' && !isOriginalCandidate(s)) return 'not_user_sentence';
        // Day 자료가 있어도 바꿀 수 있다 — 새로 만들 자료의 재료에만 영향 (기존 자료의 문장·번호는 그대로)
        const all = parseDayExclusions((await db.appMeta.get(DAY_EXCLUSIONS_META_KEY))?.value);
        const ids = new Set(all[videoId] ?? []);
        if (excluded) ids.add(sentenceId);
        else ids.delete(sentenceId);
        const next = { ...all };
        if (ids.size) next[videoId] = [...ids];
        else delete next[videoId];
        await db.appMeta.put({ key: DAY_EXCLUSIONS_META_KEY, value: next });
        return 'ok';
      }),
    applyPack: (videoId, plan) =>
      db.transaction('rw', [db.videos, db.keySentences, db.expressions, db.learningItems, db.dialogues], async () => {
        const video = await db.videos.get(videoId);
        if (!video) return null;
        const existingDialogues = await db.dialogues.where('videoId').equals(videoId).toArray();
        if (hasDayDialogue(existingDialogues, videoId)) return null;
        const existingSentences = await db.keySentences.where('videoId').equals(videoId).toArray();
        const existingItems = await db.learningItems.where('videoId').equals(videoId).toArray();
        const expressions = await db.expressions.toArray();
        const p = plan({ video, existingSentences, existingItems, existingDialogues, expressionIdByKey: new Map(expressions.map((e) => [e.normalizedKey, e.id])) });
        if (p.sentences.length) await db.keySentences.bulkAdd(p.sentences);
        if (p.expressions.length) await db.expressions.bulkAdd(p.expressions);
        if (p.items.length) await db.learningItems.bulkAdd(p.items);
        if (p.dialogue) await db.dialogues.add(p.dialogue);
        return p;
      }),
    applyDayRebuild: (videoId, fromDialogueId, plan, now) =>
      db.transaction('rw', [db.videos, db.keySentences, db.expressions, db.learningItems, db.dialogues], async (): Promise<DayRebuildApplyResult> => {
        const video = await db.videos.get(videoId);
        if (!video) return { status: 'not_found' };
        const dialogues = await db.dialogues.where('videoId').equals(videoId).toArray();
        const current = currentDayDialogue(dialogues, videoId);
        // 시작할 때의 현재 자료가 그대로일 때만 (그 사이 되돌리기·다른 저장이 있었으면 아무것도 쓰지 않음)
        if (!current || current.id !== fromDialogueId) return { status: 'changed' };
        const existingSentences = await db.keySentences.where('videoId').equals(videoId).toArray();
        const allItems = await db.learningItems.where('videoId').equals(videoId).toArray();
        // 이 영상의 Day 자료(현재·보관)가 만든 학습 항목은 새 자료 계산에서 뺀다 → 새 자료의 핵심 Chunk·추가 표현은 새 id로 (기존 항목은 그대로)
        const materialReqIds = dayMaterialRequestIds(dialogues, videoId);
        const existingItems = allItems.filter((i) => !(i.contentRequestId && materialReqIds.has(i.contentRequestId)));
        const expressions = await db.expressions.toArray();
        const p = plan({ video, existingSentences, existingItems, existingDialogues: dialogues.filter((d) => !dayDialoguesOf([d], videoId).length), expressionIdByKey: new Map(expressions.map((e) => [e.normalizedKey, e.id])) });
        if (!p.dialogue) return { status: 'changed' };
        if (await db.dialogues.get(p.dialogue.id)) return { status: 'already' };
        if (p.sentences.length) await db.keySentences.bulkAdd(p.sentences);
        if (p.expressions.length) await db.expressions.bulkAdd(p.expressions);
        if (p.items.length) await db.learningItems.bulkAdd(p.items);
        await db.dialogues.add(p.dialogue);
        // 기존 대화문에는 보관 표시 3개만 (내용·진도·복습 기록은 그대로)
        await db.dialogues.update(current.id, { archivedAt: now, archivedBy: 'day_rebuild', replacedById: p.dialogue.id });
        return { status: 'ok', plan: p };
      }),
    restoreDayMaterial: (videoId, archivedId, expectedCurrentId, now) =>
      db.transaction('rw', [db.dialogues], async (): Promise<DayRestoreResult> => {
        const dialogues = await db.dialogues.where('videoId').equals(videoId).toArray();
        const target = dayDialoguesOf(dialogues, videoId).find((d) => d.id === archivedId);
        if (!target) return 'not_found';
        if (!target.archivedAt) return 'already';
        const current = currentDayDialogue(dialogues, videoId);
        if (!current || current.id !== expectedCurrentId) return 'changed';
        await db.dialogues.update(current.id, { archivedAt: now, archivedBy: 'day_rebuild', replacedById: target.id });
        await db.dialogues.where('id').equals(target.id).modify((d) => {
          delete d.archivedAt;
          delete d.archivedBy;
          delete d.replacedById;
        });
        return 'ok';
      }),
    readDialogueStudy: async (dialogueId) => {
      const dialogue = await db.dialogues.get(dialogueId);
      if (!dialogue) return null;
      const ids = dialogue.lines.map((l) => l.sourceSentenceId).filter((x): x is string => !!x);
      const [progress, sentences] = await Promise.all([db.dialogueProgress.where('dialogueId').equals(dialogueId).first(), db.keySentences.bulkGet(ids)]);
      return { dialogue, progress, sentences: sentences.filter((s): s is KeySentence => !!s) };
    },
    putDialogueProgress: async (p) => {
      // 다른 대화문의 진도는 건드리지 않는다 (dialogueId 고유)
      const cur = await db.dialogueProgress.where('dialogueId').equals(p.dialogueId).first();
      await db.dialogueProgress.put({ ...p, id: cur?.id ?? p.id });
    },
    addDialogue: (d) =>
      db.transaction('rw', db.dialogues, async () => {
        if (await db.dialogues.get(d.id)) return false;
        await db.dialogues.add(d);
        return true;
      }),
    replaceDialogue: (d) =>
      db.transaction('rw', db.dialogues, async () => {
        if (!(await db.dialogues.get(d.id))) return false;
        await db.dialogues.put(d);
        return true;
      }),
    addDayVideoSentences: (videoId, make) =>
      db.transaction('rw', [db.videos, db.keySentences], async () => {
        if (!(await db.videos.get(videoId))) return 'not_found' as const;
        const existing = await db.keySentences.where('videoId').equals(videoId).toArray();
        const rows = make(existing);
        if (!rows) return 'exists' as const;
        const have = new Set(existing.map((s) => s.id));
        await db.keySentences.bulkAdd(rows.filter((r) => !have.has(r.id)));
        return 'ok' as const;
      }),
    fillVideoDuration: (videoId, durationSec, now) =>
      db.transaction('rw', db.videos, async () => {
        const v = await db.videos.get(videoId);
        if (v && !v.durationSec) await db.videos.update(videoId, { durationSec, updatedAt: now });
      }),
  };
}
