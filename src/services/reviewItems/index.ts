import { bookmarkStore, mistakeStore, repos, reviewItemStore } from '@/repositories';
import { reconcileReviewItems, type DialogueInfo } from './reconcile';

export * from './reconcile';

let inFlight: Promise<{ changed: number; added: number }> | null = null;
let again = false;

/**
 * 통합 복습 보관함을 북마크·틀린 표현 보관함에 맞춘다 (AI 호출 없음 · 원본은 읽기만).
 * 앱을 열 때, 북마크·틀림 표시 뒤, 복습 화면을 열 때 부른다. 진행 중에 또 부르면 끝난 뒤 한 번 더.
 */
export function syncReviewItems(now: () => Date = () => new Date()): Promise<{ changed: number; added: number }> {
  if (inFlight) {
    again = true;
    return inFlight;
  }
  inFlight = (async () => {
    let total = { changed: 0, added: 0 };
    do {
      again = false;
      // 대화문(출처 Day·★ Chunk)은 트랜잭션 밖에서 미리 읽는다
      const ids = new Set<string>();
      for (const b of await bookmarkStore.list()) if (b.dialogueId) ids.add(b.dialogueId);
      for (const m of await mistakeStore.list()) ids.add(m.dialogueId);
      const dialogues = new Map<string, DialogueInfo>();
      for (const id of ids) {
        const d = await repos.dialogues.get(id);
        if (d) dialogues.set(id, d);
      }
      let added = 0;
      const changed = await reviewItemStore.reconcile(async (existing) => {
        const [bookmarks, mistakes, notes] = [await bookmarkStore.list(), await mistakeStore.list(), await bookmarkStore.notes()];
        const r = reconcileReviewItems({ existing, bookmarks, mistakes, notes, dialogues, now: now() });
        added = r.added;
        return r.changed;
      });
      total = { changed: total.changed + changed.length, added: total.added + added };
    } while (again);
    return total;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
