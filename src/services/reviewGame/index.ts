import { contentStore, repos, reviewItemStore } from '@/repositories';
import type { ReviewItem } from '@/repositories/reviewItemStore';
import { qaDeps } from '@/services/qa';
import { runAiTask, type TaskDeps } from '@/services/ai/taskRunner';
import { dialogueReviewSchedule, recordReview, type DialogueReviewItem } from '@/services/dialogueReview';
import { normKey } from '@/repositories/mistakeStore';
import type { Rating } from '@/types/models';
import { AI_GAME_PROMPT_VERSION } from '@/types/aiApi';
import { createId } from '@/utils/id';
import { toDateKey } from '@/utils/date';
import { syncReviewItems } from '@/services/reviewItems';
import {
  bossOf,
  buildBossCheck,
  buildGameRequest,
  buildSlotCheck,
  fallbackPack,
  focusOf,
  hashKey,
  parseBossCheck,
  parseGamePack,
  parseSlotCheck,
  pickGameItems,
  ratingOf,
  type BossResult,
  type GamePack,
  type ItemOutcome,
  type SlotMission,
  type SlotResult,
} from './game';

export * from './game';

/** AI 작업 기록은 AI 부가 기록 DB(qa)에 — 같은 작업 키면 다시 보내지 않고 이어서 확인 */
export const gameDeps: TaskDeps = { store: qaDeps.store, client: qaDeps.client };

/** R1에 나올 대화문 최대 개수 */
export const R1_MAX_DIALOGUES = 2;

export interface GameSetup {
  items: ReviewItem[];
  focus: ReviewItem | null;
  boss: ReviewItem[];
  /** 오늘 복습할 차례인 대화문 (R1) */
  dialogues: DialogueReviewItem[];
  dueDialogueCount: number;
}

/** 게임 준비 (AI 호출 없음) */
export async function loadGame(now = new Date()): Promise<GameSetup> {
  await syncReviewItems().catch(() => undefined);
  const [items, input] = await Promise.all([reviewItemStore.list(), contentStore.readReviewInput()]);
  const picked = pickGameItems(items, now);
  const focus = focusOf(picked);
  const due = dialogueReviewSchedule(input, now).due;
  return { items: picked, focus, boss: bossOf(picked, focus), dialogues: due.slice(0, R1_MAX_DIALOGUES), dueDialogueCount: due.length };
}

export type PackOutcome = { pack: GamePack; error: { code: string; message: string } | null };

/**
 * 세션 재료를 AI에게 한 번에 (R2 상황 · R3 미션 · R4 첫마디). 같은 날·같은 문장 묶음이면 같은 작업 키라 다시 보내지 않는다.
 * 실패하면 AI 없이 진행할 재료를 돌려준다.
 */
export async function requestPack(setup: GameSetup, onWait?: (note: string) => void, signal?: AbortSignal, deps: TaskDeps = gameDeps, now = new Date()): Promise<PackOutcome> {
  const { items, focus, boss } = setup;
  if (!items.length || !focus || !boss.length) return { pack: fallbackPack(items, boss), error: null };
  const body = buildGameRequest(items, focus, boss);
  const key = `game:${AI_GAME_PROMPT_VERSION}:${toDateKey(now)}:${hashKey(items.map((x) => x.id))}`;
  const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
  const out = await runAiTask(key, () => body, deps, (p) => p.phase === 'processing' && p.note && onWait?.(p.note), signal, { origin: 'user', retryFailed });
  if (!out.ok) return { pack: fallbackPack(items, boss), error: { code: out.code, message: out.message } };
  const pack = parseGamePack(out.text, items, focus, boss);
  return { pack, error: pack.ai ? null : { code: 'invalid_result', message: 'AI 결과를 읽지 못해 AI 없이 진행해요.' } };
}

export type CheckOutcome<T> = { ok: true; result: T } | { ok: false; code: string; message: string };

/** R3 채점 — 미션 3개를 한 번에 (요청 1회) */
export async function checkSlot(chunk: string, missions: SlotMission[], answers: string[], deps: TaskDeps = gameDeps): Promise<CheckOutcome<SlotResult[]>> {
  const body = buildSlotCheck(chunk, missions, answers);
  const key = `gcs:${hashKey([normKey(chunk), ...body.mode === 'slot' ? body.answers.flatMap((a) => [a.ko, normKey(a.answer)]) : []])}`;
  const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
  const out = await runAiTask(key, () => body, deps, () => {}, undefined, { origin: 'user', retryFailed });
  if (!out.ok) return { ok: false, code: out.code, message: out.message };
  const r = parseSlotCheck(out.text, body.mode === 'slot' ? body.answers.length : 0);
  return r ? { ok: true, result: r } : { ok: false, code: 'invalid_result', message: 'AI 채점 결과를 읽지 못했어요. 모범 답과 비교해 스스로 채점해 주세요.' };
}

/** R4 채점 — 보스전 답 (요청 1회) */
export async function checkBoss(opener: { en: string; ko: string; targets: string[] }, answer: string, deps: TaskDeps = gameDeps): Promise<CheckOutcome<BossResult>> {
  const body = buildBossCheck(opener, answer);
  const key = `gcb:${hashKey([opener.en, ...opener.targets, normKey(answer)])}`;
  const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
  const out = await runAiTask(key, () => body, deps, () => {}, undefined, { origin: 'user', retryFailed });
  if (!out.ok) return { ok: false, code: out.code, message: out.message };
  const r = parseBossCheck(out.text, opener.targets);
  return r ? { ok: true, result: r } : { ok: false, code: 'invalid_result', message: 'AI 평가 결과를 읽지 못했어요. 스스로 평가해 주세요.' };
}

/** R1 대화문 복습 평가 → 대화문 복습 일정 (대화문 암기 화면의 복습 평가와 같은 규칙) */
export async function rateDialogue(x: DialogueReviewItem, rating: Rating, now = new Date()): Promise<void> {
  const next = recordReview(x.dialogue.id, x.state, null, rating, now);
  await repos.reviewStates.put(next);
  await repos.studyLogs.add({ id: createId(), timestamp: now.toISOString(), date: toDateKey(now), activity: 'dialogue_step', itemType: 'dialogue', itemId: x.dialogue.id, step: 4, rating, accuracy: rating === 'easy' ? 1 : rating === 'hard' ? 0.6 : 0.2, isReview: true });
}

export interface SavedItem {
  item: ReviewItem;
  rating: Rating;
  before: ReviewItem;
  after: ReviewItem | null;
}

/** 게임 결과 저장 — 문장마다 평가 1번 (숙련도·다음 복습일), 학습 기록 1줄 */
export async function saveGame(items: ReviewItem[], outcomes: Record<string, ItemOutcome>, now = new Date()): Promise<SavedItem[]> {
  const saved: SavedItem[] = [];
  for (const it of items) {
    const rating = ratingOf(outcomes[it.id] ?? {});
    if (!rating) continue;
    const after = await reviewItemStore.rate(it.id, rating);
    const o = outcomes[it.id] ?? {};
    const xs = [o.r1, o.r2, o.r3, o.r4].filter((x): x is boolean => typeof x === 'boolean');
    await repos.studyLogs.add({ id: createId(), timestamp: now.toISOString(), date: toDateKey(now), activity: 'sentence_review', itemType: 'sentence', itemId: it.id, rating, accuracy: xs.length ? xs.filter(Boolean).length / xs.length : undefined, isReview: true });
    saved.push({ item: it, rating, before: it, after });
  }
  return saved;
}
