import { mistakeStore, practiceSources, repos } from '@/repositories';
import type { BookmarkItem } from '@/repositories/bookmarkStore';
import { qaStore } from '@/services/qa';
import { usefulModelOf, type UsefulModel } from '@/services/phrases/usefulPhrases';
import { buildBoxPractice, buildDialoguePractice, type PracticeQuestion } from '@/services/mistakes/practice';
import { buildMixedSet, shuffled, type MixedItem } from './outputModes';
import { toDateKey } from '@/utils/date';

/**
 * 섞어 풀기 문제 모으기 — 저장된 자료만 (AI 호출 없음)
 * - 틀린 표현: 보관함에서 아직 못 외운 것 (줄 전체는 북마크로 들어가므로 뺌)
 * - 핵심 표현: 공부한(암기 단계를 시작한) 대화문의 ★ 핵심 Chunk·추가 표현, 최근 공부한 대화문부터 최대 6개에서
 */
export async function loadMixedSet(dueBookmarks: BookmarkItem[], now = new Date()): Promise<MixedItem[]> {
  const mistakes = await mistakeStore.list();
  const progress = (await repos.dialogueProgress.list()).filter((p) => !p.isSample && p.highestCompletedStep > 0).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const studied = progress.slice(0, 6).map((p) => p.dialogueId);
  const ids = [...new Set([...mistakes.filter((m) => !m.resolvedAt).map((m) => m.dialogueId), ...studied, ...dueBookmarks.map((b) => b.dialogueId).filter((x): x is string => !!x)])];
  const { dialogues, learningItems } = await practiceSources(ids);
  const useful = new Map<string, UsefulModel>();
  for (const d of dialogues) useful.set(d.id, usefulModelOf(d, (await qaStore.getPhraseSet(d.id).catch(() => undefined))?.phrases ?? null));
  const ctx = { dialogues, learningItems, useful };
  // '✗ 틀린 줄'은 북마크 복습으로 들어가므로 여기서는 틀린 표현(Chunk·단어)만
  const mistakeQs = buildBoxPractice(mistakes.filter((m) => m.kind !== 'line'), ctx, 3);
  const seed = toDateKey(now);
  const chunkQs: PracticeQuestion[] = [];
  // 공부한 대화문이 적으면 한 대화문에서 더 많이 (모두 합쳐 8문제쯤)
  const perDialogue = Math.min(8, Math.max(2, Math.ceil(8 / Math.max(1, studied.length))));
  for (const id of shuffled(studied, `chunks|${seed}`)) {
    const d = dialogues.find((x) => x.id === id);
    // 틀린 표현은 따로 넣으므로 여기서는 핵심 표현만 (보관함 항목 없이)
    if (d) chunkQs.push(...buildDialoguePractice(d, ctx, [], perDialogue).filter((q) => q.target.kind === 'chunk' || q.target.kind === 'phrase'));
  }
  return buildMixedSet({ dueBookmarks, mistakeQs, chunkQs: shuffled(chunkQs, `chunkq|${seed}`), date: now });
}
