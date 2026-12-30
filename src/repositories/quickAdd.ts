import { normKey } from '@/repositories/mistakeStore';
import type { BookmarkItem } from '@/repositories/bookmarkStore';
import type { PoolStore } from '@/repositories/poolStore';
import { splitSentences } from '@/services/notebook/notebook';

export type QuickAddResult = { ok: true; en: string } | { ok: false; reason: 'empty' | 'too_long' | 'multi' | 'in_chunks' | 'in_bookmarks'; text?: string };

/**
 * ＋ 빠른 표현 추가 — 내 청크 리스트에 저장 (AI 없음)
 * 이미 내 청크나 북마크에 같은 표현(대소문자·공백·끝 문장부호 무시)이 있으면 저장하지 않는다.
 * 1카드 = 1문장(또는 1청크) — 두 문장 이상이면 저장하지 않고 나눠 달라고 한다.
 */
export async function quickAdd(
  deps: { pool: Pick<PoolStore, 'listChunks' | 'addChunk'>; bookmarks: () => Promise<Pick<BookmarkItem, 'text'>[]> },
  en: string,
  ko: string,
  /** 북마크와도 겹침 검사 (기본 true). 대화문 줄 담기는 false — 북마크는 복습(내 문장)에 안 나오므로 내 문장으로는 담을 수 있게 */
  opts: { checkBookmarks?: boolean } = {},
): Promise<QuickAddResult> {
  const key = normKey(en);
  if (!key) return { ok: false, reason: 'empty' };
  if (splitSentences(en).length > 1) return { ok: false, reason: 'multi' };
  const mine = (await deps.pool.listChunks()).find((c) => normKey(c.en) === key);
  if (mine) return { ok: false, reason: 'in_chunks', text: mine.en };
  const bm = opts.checkBookmarks === false ? undefined : (await deps.bookmarks()).find((b) => normKey(b.text) === key);
  if (bm) return { ok: false, reason: 'in_bookmarks', text: bm.text };
  const r = await deps.pool.addChunk(en, ko);
  if (r.ok) return { ok: true, en: r.chunk.en };
  return r.reason === 'exists' ? { ok: false, reason: 'in_chunks', text: en.trim() } : { ok: false, reason: r.reason };
}
