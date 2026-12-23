import type { StudyDatabase } from '@/db/database';
import { BOOKMARKS_KEY, type BookmarkItem } from './bookmarkStore';
import { MY_CHUNKS_KEY, type MyChunk } from './poolStore';
import { mergeMineIntoBookmarks } from '@/services/notebook/notebook';

type Box<T> = { version: 1; items: Record<string, T> };

/**
 * 내 청크 ↔ 북마크 자동 합치기 — 두 저장소(appMeta)를 한 번에 읽고 고친다. 바뀐 것이 없으면 아무것도 쓰지 않는다.
 * 표현 노트 · 내 표현 화면을 열 때와 고치기·☆ 저장 뒤에 부른다 (예전에 겹쳐 들어간 데이터도 이때 정리).
 */
export function createCollectedMerge(db: StudyDatabase, now: () => Date = () => new Date()) {
  return {
    async reconcile(): Promise<{ key: string; text: string; filledMeaning: boolean }[]> {
      return db.transaction('rw', db.appMeta, async () => {
        const read = async <T,>(key: string): Promise<Box<T>> => ({ version: 1, items: { ...(((await db.appMeta.get(key))?.value as Partial<Box<T>> | undefined)?.items ?? {}) } });
        const [mine, bms] = await Promise.all([read<MyChunk>(MY_CHUNKS_KEY), read<BookmarkItem>(BOOKMARKS_KEY)]);
        const r = mergeMineIntoBookmarks(mine.items, bms.items, now().toISOString());
        if (!r.merged.length) return [];
        for (const c of r.chunks) mine.items[c.id] = c;
        for (const b of r.bookmarks) bms.items[b.id] = b;
        await db.appMeta.put({ key: MY_CHUNKS_KEY, value: mine });
        if (r.bookmarks.length) await db.appMeta.put({ key: BOOKMARKS_KEY, value: bms });
        return r.merged;
      });
    },
  };
}
