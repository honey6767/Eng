import { bookmarkStore, mistakeStore, repos } from '@/repositories';
import { qaDeps } from '@/services/qa';
import { normKey } from '@/repositories/mistakeStore';
import type { BookmarkItem } from '@/repositories/bookmarkStore';
import { scheduleExamples, type CoachDeps } from './bookmarkCoach';
import { syncReviewItems } from '@/services/reviewItems';

/** 대화문에서 이미 아는 그 줄의 Chunk(★ 핵심·추가 표현) 중 고른 영어 안에 있는 것 — Gemini에 힌트로 */
async function hintsFor(item: BookmarkItem): Promise<string[]> {
  if (!item.dialogueId) return [];
  const d = await repos.dialogues.get(item.dialogueId);
  if (!d) return [];
  const usage = new Map((d.chunkUsages ?? []).map((u) => [u.learningItemId, u]));
  const inText = ` ${normKey(item.text)} `;
  const out: string[] = [];
  for (const l of d.lines.filter((x) => item.lineIds.includes(x.id)))
    for (const seg of l.segments) {
      const u = seg.kind === 'key' && seg.learningItemId ? usage.get(seg.learningItemId) : undefined;
      if (u && inText.includes(` ${normKey(seg.text)} `)) out.push(u.text);
    }
  return [...new Set(out)];
}

/** 북마크 학습 노트·내 문장 봐 주기 — AI 작업 기록은 AI 부가 기록 DB(qa)에, 노트는 북마크 저장소에 */
export const coachDeps: CoachDeps = { store: qaDeps.store, client: qaDeps.client, bookmarks: bookmarkStore, hintsFor };

/**
 * 보관함의 '✗ 이 줄 틀렸어요' → 북마크 복습에 맞추기 (AI 호출 없음).
 * userAction: 사용자가 방금 줄을 틀림 표시했을 때만 새로 들어온 줄의 Chunk·예문을 요청한다.
 */
export async function syncMistakeLines(opts: { userAction?: boolean } = {}) {
  const r = await bookmarkStore.syncMistakeLines(await mistakeStore.list());
  if (opts.userAction && r.added.length) scheduleExamples(coachDeps);
  // 통합 복습 보관함에도 반영
  await syncReviewItems();
  return r;
}
