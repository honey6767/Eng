import { afterEach, describe, expect, it } from 'vitest';
import { StudyDatabase } from '@/db/database';
import { BOOKMARKS_KEY, bookmarkIdOf, createBookmarkStore, nextLevel, type BookmarkInput } from '@/repositories/bookmarkStore';
import { mergeRecords } from '@/services/sync/merge';
import { SYNCED_META_KEYS } from '@/services/sync/engine';
import { bookmarkExercise, checkBookmarkAnswer, dueBookmarks, expandToWords, hiddenCountFor } from './bookmarkReview';

let n = 0;
const dbs: StudyDatabase[] = [];
async function open() {
  const db = new StudyDatabase(`bookmark-test-${++n}`);
  await db.open();
  dbs.push(db);
  return db;
}
afterEach(async () => {
  for (const d of dbs.splice(0)) await d.delete();
});

const input = (over: Partial<BookmarkInput> = {}): BookmarkInput => ({
  text: 'could really use a coffee',
  contextEn: 'I could really use a coffee.',
  contextKo: '커피 한 잔이 정말 필요해.',
  start: 2,
  dialogueId: 'd1',
  dialogueTitle: 'Coffee break',
  lineIds: ['l1'],
  ...over,
});

describe('드래그 범위 → 단어 경계', () => {
  it('단어 중간에서 끊겨도 단어 끝까지, 앞뒤 공백 제거, 영어가 없으면 null', () => {
    const t = 'I could really use a coffee.';
    const s = t.indexOf('ould');
    expect(t.slice(...expandToWords(t, s, t.indexOf('coff') + 3)!)).toBe('could really use a coffee');
    expect(t.slice(...expandToWords(t, 1, t.length)!)).toBe('could really use a coffee.');
    expect(expandToWords(t, 0, 1)).toBeNull();
    expect(expandToWords('— , .', 0, 5)).toBeNull();
    expect("I don't know".slice(...expandToWords("I don't know", 3, 4)!)).toBe("don't");
    expect("I don't know".slice(...expandToWords("I don't know", 3, 9)!)).toBe("don't know");
  });
});

describe('저장소', () => {
  it('저장 → 오늘 바로 복습 · 같은 문장은 한 번만 · 지우기는 표시만 (다시 저장 가능)', async () => {
    const db = await open();
    let t = Date.parse('2026-12-08T10:00:00.000Z');
    const store = createBookmarkStore(db, () => new Date(t));
    expect(await store.add(input())).toEqual({ id: bookmarkIdOf('could really use a coffee'), result: 'added' });
    expect(await store.add(input({ text: 'Could  really use a COFFEE', dialogueId: 'd2' }))).toMatchObject({ result: 'exists' });
    const [it1] = await store.list();
    expect(it1).toMatchObject({ level: 1, text: 'could really use a coffee', dialogueId: 'd1', review: { nextReviewAt: '2026-12-08T10:00:00.000Z', reviewCount: 0 } });
    expect(dueBookmarks(await store.list(), new Date(t))).toHaveLength(1);
    t += 1000;
    await store.remove(it1.id);
    expect(await store.list()).toEqual([]);
    const raw = (await db.appMeta.get(BOOKMARKS_KEY))?.value as { items: Record<string, { removedAt: string | null }> };
    expect(raw.items[it1.id].removedAt).toBe('2026-12-08T10:00:01.000Z');
    expect(await store.add(input())).toMatchObject({ result: 'added' });
    await expect(store.add(input({ text: '한국어만' }))).rejects.toThrow();
  });

  it('복습 주기: 확실히 → 1단계에서 2단계(전체 영작)로, 1일 뒤 · 2단계에서 틀리면 1단계로, 10분 뒤', async () => {
    const db = await open();
    let t = Date.parse('2026-12-08T10:00:00.000Z');
    const store = createBookmarkStore(db, () => new Date(t));
    const { id } = await store.add(input());
    let it = await store.rate(id, 'easy');
    expect(it).toMatchObject({ level: 2, review: { intervalIndex: 1, nextReviewAt: '2026-12-09T10:00:00.000Z', reviewCount: 1 } });
    expect(dueBookmarks(await store.list(), new Date(t))).toHaveLength(0);
    t = Date.parse('2026-12-09T11:00:00.000Z');
    expect(dueBookmarks(await store.list(), new Date(t))).toHaveLength(1);
    it = await store.rate(id, 'hard');
    expect(it?.level).toBe(2);
    it = await store.rate(id, 'wrong');
    expect(it).toMatchObject({ level: 1, review: { intervalIndex: 0, nextReviewAt: '2026-12-09T11:10:00.000Z' } });
    expect(nextLevel(1, 'hard')).toBe(1);
    expect(nextLevel(1, 'wrong')).toBe(1);
  });
});

describe('영작 문제', () => {
  it('1단계: 고른 부분 단어의 70%만 빈칸 (최소 1개는 남김), 나머지 줄은 문맥으로 · 2단계: 전부 빈칸', () => {
    expect([1, 2, 3, 5, 10].map((k) => hiddenCountFor(k, 1))).toEqual([1, 1, 2, 4, 7]);
    expect(hiddenCountFor(5, 2)).toBe(5);
    const base = { id: 'x', ...input(), level: 1 as const, review: { reviewCount: 0 } };
    const ex = bookmarkExercise(base);
    expect(ex.promptKo).toBe('커피 한 잔이 정말 필요해.');
    expect(ex.totalWords).toBe(5);
    expect(ex.hiddenWords).toBe(4);
    expect(ex.parts.filter((p) => p.hidden)).toHaveLength(4);
    expect(ex.parts[0]).toEqual({ text: 'I ', target: false, hidden: false });
    expect(ex.parts.at(-1)).toEqual({ text: '.', target: false, hidden: false });
    expect(ex.parts.map((p) => p.text).join('')).toBe('I could really use a coffee.');
    // 같은 회차면 같은 빈칸, 회차가 바뀌면 (대개) 다른 빈칸
    expect(bookmarkExercise(base).parts).toEqual(ex.parts);
    const ex2 = bookmarkExercise({ ...base, level: 2 });
    expect(ex2.parts.filter((p) => p.target && p.hidden)).toHaveLength(5);
    // 위치가 어긋나도 문장에서 찾아서
    expect(bookmarkExercise({ ...base, start: 99 }).parts[0].text).toBe('I ');
  });

  it('답 확인: 대소문자·문장부호 무시, 순서대로 맞힌 비율, 추천 평가', () => {
    const ans = "I don't think so.";
    expect(checkBookmarkAnswer(ans, "i dont think so")).toMatchObject({ suggest: 'hard' });
    expect(checkBookmarkAnswer(ans, "I don’t think so")).toMatchObject({ ratio: 1, suggest: 'easy' });
    const c = checkBookmarkAnswer('could really use a coffee', 'could use coffee');
    expect(c.ratio).toBeCloseTo(0.6);
    expect(c.words.map((w) => w.ok)).toEqual([true, false, true, false, true]);
    expect(c.suggest).toBe('hard');
    expect(checkBookmarkAnswer('could really use a coffee', 'hello')).toMatchObject({ ratio: 0, suggest: 'wrong' });
  });
});

describe('동기화', () => {
  it('북마크 문장도 동기화 대상이고, 항목별로 더 최근에 바뀐 쪽을 쓴다', () => {
    expect(SYNCED_META_KEYS.has(BOOKMARKS_KEY)).toBe(true);
    const box = (items: Record<string, { updatedAt: string; n: number }>) => ({ key: BOOKMARKS_KEY, value: { version: 1, items } });
    const iso = (m: number) => new Date(Date.UTC(2026, 11, 8, 0, m)).toISOString();
    expect(mergeRecords('appMeta', box({ a: { updatedAt: iso(5), n: 1 }, b: { updatedAt: iso(1), n: 1 } }), box({ b: { updatedAt: iso(2), n: 2 }, c: { updatedAt: iso(1), n: 3 } }))).toEqual(
      box({ a: { updatedAt: iso(5), n: 1 }, b: { updatedAt: iso(2), n: 2 }, c: { updatedAt: iso(1), n: 3 } }),
    );
  });
});
