import { afterEach, describe, expect, it } from 'vitest';
import { StudyDatabase } from '@/db/database';
import { createBookmarkStore, type BookmarkItem, type BookmarkNote } from '@/repositories/bookmarkStore';
import { createMistakeStore, type MistakeInput, type MistakeItem } from '@/repositories/mistakeStore';
import { createReviewItemStore, rateItem, REVIEW_ITEMS_KEY, type ReviewItem } from '@/repositories/reviewItemStore';
import { SYNCED_META_KEYS } from '@/services/sync/engine';
import { mergeRecords } from '@/services/sync/merge';
import { createReviewState } from '@/services/scheduler';
import { dueReviewItems, reconcileReviewItems, type DialogueInfo } from './reconcile';

const T = '2026-12-09T10:00:00.000Z';
const NOW = new Date(T);
const dbs: StudyDatabase[] = [];
let seq = 0;
afterEach(async () => {
  for (const d of dbs.splice(0)) await d.delete();
});

const L1 = 'I could really use a cup of coffee right now.';
const L2 = 'We ran out of coffee this morning.';
const DLG: DialogueInfo = {
  id: 'd1', title: 'Day 11 · 커피', sourceDays: [12, 11],
  chunkUsages: [{ learningItemId: 'li1', text: 'could use' }, { learningItemId: 'li2', text: 'run out of' }] as never,
  lines: [
    { id: 'l1', order: 1, speaker: 'A', korean: '커피가 정말 필요해.', segments: [{ kind: 'connector', text: 'I' }, { kind: 'key', text: 'could really use', learningItemId: 'li1' }, { kind: 'connector', text: 'a cup of coffee right now.' }] },
    { id: 'l2', order: 2, speaker: 'B', korean: '커피 다 떨어졌어.', segments: [{ kind: 'connector', text: 'We' }, { kind: 'key', text: 'ran out of', learningItemId: 'li2' }, { kind: 'connector', text: 'coffee this morning.' }] },
  ],
};
const dialogues = new Map([[DLG.id, DLG]]);

const review = (over: Partial<BookmarkItem['review']> = {}) => ({ ...createReviewState('sentence', 'x'), nextReviewAt: '2026-12-08T00:00:00.000Z', ...over });
const bm = (over: Partial<BookmarkItem> = {}): BookmarkItem => ({
  id: 'bm|could really use a cup of coffee', text: 'could really use a cup of coffee', contextEn: L1, contextKo: '커피가 정말 필요해.', start: 2, dialogueId: 'd1', dialogueTitle: 'Day 11 · 커피', lineIds: ['l1'],
  level: 1, review: review(), removedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...over,
});
const mk = (over: Partial<MistakeItem> = {}): MistakeItem => ({
  id: 'd1|x|run out of', kind: 'chunk', text: 'run out of', usedAs: 'ran out of', meaningKo: '다 떨어지다', sentenceEn: L2, sentenceKo: '커피 다 떨어졌어.', dialogueId: 'd1', dialogueTitle: 'Day 11 · 커피', lineId: 'l2', learningItemId: 'li2',
  steps: [2], fromComposition: false, wrongCount: 3, rightStreak: 0, lastWrongAt: '2026-12-05T00:00:00.000Z', lastPracticedAt: null, resolvedAt: null, removedAt: null, createdAt: '2026-12-02T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z', ...over,
});
const run = (existing: Record<string, ReviewItem>, bookmarks: BookmarkItem[], mistakes: MistakeItem[], notes: Record<string, BookmarkNote> = {}, now = NOW) => reconcileReviewItems({ existing, bookmarks, mistakes, notes, dialogues, now });
const toMap = (xs: ReviewItem[], base: Record<string, ReviewItem> = {}) => ({ ...base, ...Object.fromEntries(xs.map((x) => [x.id, x])) });

describe('통합 복습 보관함 — 옮기기(처음)', () => {
  it('북마크 → 문장·뜻·핵심 Chunk·출처 Day·북마크 · 단계와 복습 기록을 숙련도·복습일로', () => {
    const { changed, added } = run({}, [bm({ level: 2, review: review({ intervalIndex: 2, reviewCount: 3, nextReviewAt: '2026-12-12T00:00:00.000Z' }) })], []);
    expect(added).toBe(1);
    expect(changed[0]).toMatchObject({
      id: 'ri|i could really use a cup of coffee right now', sentence: L1, meaning: '커피가 정말 필요해.', coreChunk: 'could use', chunks: ['could use'], focus: 'could really use a cup of coffee',
      sourceDay: 11, dialogueId: 'd1', lineIds: ['l1'], wrongCount: 0, isBookmarked: true, masteryLevel: 2, nextReviewDate: '2026-12-12T00:00:00.000Z', removedAt: null,
      review: { id: 'sentence:ri|i could really use a cup of coffee right now', itemId: 'ri|i could really use a cup of coffee right now', intervalIndex: 2 },
      sources: { bookmarkIds: ['bm|could really use a cup of coffee'], mistakeIds: [] },
    });
  });

  it('틀린 표현 → 틀린 횟수 · 틀린 Chunk가 대표 · 숙련도 0 · 오늘 복습 / "다 외웠어요"만 남으면 마스터 완료', () => {
    const { changed } = run({}, [], [mk(), mk({ id: 'd1|x|coffee', kind: 'word', text: 'coffee', usedAs: 'coffee', wrongCount: 1 })]);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ sentence: L2, coreChunk: 'run out of', chunks: ['run out of', 'coffee'], wrongCount: 4, isBookmarked: false, masteryLevel: 0, nextReviewDate: T, lastWrongAt: '2026-12-05T00:00:00.000Z' });
    const done = run({}, [], [mk({ resolvedAt: '2026-12-06T00:00:00.000Z' })]).changed[0];
    expect(done).toMatchObject({ masteryLevel: 3, masteredAt: T, wrongCount: 3, nextReviewDate: '2027-01-08T10:00:00.000Z' });
  });

  it('같은 줄을 북마크하고 틀리기도 했으면 한 항목으로 (📌 + 🔥) · 틀림이 우선', () => {
    const lineBm = bm({ id: 'bm|we ran out of coffee this morning', text: L2, contextEn: L2, contextKo: '커피 다 떨어졌어.', lineIds: ['l2'], level: 2, review: review({ lastStudiedAt: '2026-12-01T00:00:00.000Z', reviewCount: 2 }) });
    const { changed } = run({}, [lineBm], [mk()]);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ isBookmarked: true, wrongCount: 3, masteryLevel: 0, focus: '', nextReviewDate: T, sources: { bookmarkIds: [lineBm.id], mistakeIds: ['d1|x|run out of'] } });
  });
});

describe('통합 복습 보관함 — 계속 맞추기', () => {
  it('틀린 줄에서 자동으로 들어온 북마크는 📌가 아님 (직접 고른 것만)', () => {
    const auto = bm({ id: 'bm|we ran out of coffee this morning', text: L2, contextEn: L2, lineIds: ['l2'], autoFromMistake: true, fromMistake: 'd1|line|we ran out of coffee this morning' });
    const it = run({}, [auto], [mk({ id: 'd1|line|we ran out of coffee this morning', kind: 'line', text: L2, usedAs: L2 })]).changed[0];
    expect(it).toMatchObject({ isBookmarked: false, wrongCount: 3, sources: { bookmarkIds: [auto.id] } });
    expect(run({}, [{ ...auto, autoFromMistake: false }], []).changed[0].isBookmarked).toBe(true);
  });

  it('다시 맞춰도 바뀐 것 없음 · 복습 결과(숙련도·복습일)는 그대로 · Chunk 노트가 오면 Chunk만 더함', () => {
    let items = toMap(run({}, [bm()], [mk()]).changed);
    expect(run(items, [bm()], [mk()]).changed).toEqual([]);
    const id = 'ri|i could really use a cup of coffee right now';
    items = { ...items, [id]: rateItem(items[id], 'easy', NOW) };
    expect(items[id]).toMatchObject({ masteryLevel: 1, nextReviewDate: '2026-12-10T10:00:00.000Z' });
    const notes = { [bm().id]: { chunks: [{ text: 'a cup of', meaningKo: '한 잔', tip: '' }], examples: [], version: 'bx2' } };
    const { changed } = run(items, [bm()], [mk()], notes, new Date('2026-12-09T11:00:00.000Z'));
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ chunks: ['could use', 'a cup of'], masteryLevel: 1, nextReviewDate: '2026-12-10T10:00:00.000Z', updatedAt: '2026-12-09T11:00:00.000Z' });
  });

  it('새로 틀리면 숙련도 0 · 오늘 복습 / 원본이 모두 없어지면 지움 표시 · 다시 생기면 되살림', () => {
    const id = 'ri|we ran out of coffee this morning';
    let items = toMap(run({}, [], [mk()]).changed);
    items = { ...items, [id]: { ...rateItem(rateItem(items[id], 'easy', NOW), 'easy', NOW) } };
    expect(items[id].masteryLevel).toBe(2);
    const later = new Date('2026-12-20T00:00:00.000Z');
    const re = run(items, [], [mk({ wrongCount: 4, lastWrongAt: '2026-12-19T00:00:00.000Z' })], {}, later).changed[0];
    expect(re).toMatchObject({ masteryLevel: 0, wrongCount: 4, nextReviewDate: later.toISOString(), review: { intervalIndex: 0 } });
    items = toMap([re], items);
    const gone = run(items, [], [], {}, later).changed[0];
    expect(gone).toMatchObject({ id, removedAt: later.toISOString(), isBookmarked: false, masteryLevel: 0 });
    items = toMap([gone], items);
    expect(dueReviewItems(Object.values(items), later)).toEqual([]);
    const back = run(items, [], [mk({ wrongCount: 4, lastWrongAt: '2026-12-19T00:00:00.000Z' })], {}, later).changed[0];
    expect(back).toMatchObject({ removedAt: null, wrongCount: 4 });
  });

  it('복습 평가: 통과 +1(최대 3, 마스터 완료) · 겨우 그대로 · 실패 -1 · 10분 뒤', () => {
    const base = run({}, [bm()], []).changed[0];
    let it = base;
    for (let i = 0; i < 4; i++) it = rateItem(it, 'easy', NOW);
    expect(it).toMatchObject({ masteryLevel: 3, masteredAt: T });
    expect(rateItem(it, 'hard', NOW).masteryLevel).toBe(3);
    const w = rateItem(it, 'wrong', NOW);
    expect(w).toMatchObject({ masteryLevel: 2, masteredAt: null, nextReviewDate: '2026-12-09T10:10:00.000Z' });
  });
});

describe('통합 복습 보관함 — 저장소(실제 DB)', () => {
  async function setup() {
    const db = new StudyDatabase(`ri-${++seq}`);
    await db.open();
    dbs.push(db);
    return { db, bookmarks: createBookmarkStore(db, () => NOW), mistakes: createMistakeStore(db, () => NOW), items: createReviewItemStore(db, () => NOW) };
  }

  it('원본 기록은 그대로 두고 통합 보관함만 쓴다 · 한 트랜잭션에서 맞추기 · 동기화 대상', async () => {
    const { db, bookmarks, mistakes, items } = await setup();
    await bookmarks.add({ text: 'could really use a cup of coffee', contextEn: L1, contextKo: '커피가 정말 필요해.', start: 2, dialogueId: 'd1', dialogueTitle: 'T', lineIds: ['l1'] });
    const input: MistakeInput = { kind: 'line', text: L2, usedAs: L2, meaningKo: '', sentenceEn: L2, sentenceKo: '커피 다 떨어졌어.', dialogueId: 'd1', dialogueTitle: 'T', lineId: 'l2', learningItemId: null };
    await mistakes.addWrong(input, { step: 4 });
    const before = JSON.stringify([(await db.appMeta.get('reviewBookmarks'))?.value, (await db.appMeta.get('mistakeBox'))?.value]);
    const reconcile = () => items.reconcile(async (existing) => reconcileReviewItems({ existing, bookmarks: await bookmarks.list(), mistakes: await mistakes.list(), notes: await bookmarks.notes(), dialogues, now: NOW }).changed);
    expect(await reconcile()).toHaveLength(2);
    expect(await reconcile()).toHaveLength(0);
    expect(JSON.stringify([(await db.appMeta.get('reviewBookmarks'))?.value, (await db.appMeta.get('mistakeBox'))?.value])).toBe(before);
    const list = (await items.list()).sort((a, b) => a.sentence.localeCompare(b.sentence));
    expect(list.map((x) => [x.sentence, x.isBookmarked, x.wrongCount, x.coreChunk])).toEqual([
      [L1, true, 0, 'could use'],
      [L2, false, 1, 'run out of'],
    ]);
    // 틀린 줄의 자동 북마크를 직접 저장 → 내 북마크로
    await bookmarks.syncMistakeLines(await mistakes.list());
    expect((await bookmarks.get('bm|we ran out of coffee this morning'))?.autoFromMistake).toBe(true);
    expect(await bookmarks.add({ text: L2, contextEn: L2, contextKo: '', start: 0, dialogueId: 'd1', dialogueTitle: 'T', lineIds: ['l2'] })).toEqual({ id: 'bm|we ran out of coffee this morning', result: 'added' });
    expect((await bookmarks.get('bm|we ran out of coffee this morning'))?.autoFromMistake).toBe(false);
    const r = await items.rate(list[0].id, 'easy');
    expect(r?.masteryLevel).toBe(1);
    expect(SYNCED_META_KEYS.has(REVIEW_ITEMS_KEY)).toBe(true);
    const box = (it: Record<string, { updatedAt: string }>) => ({ key: REVIEW_ITEMS_KEY, value: { version: 1, items: it } });
    expect(mergeRecords('appMeta', box({ a: { updatedAt: '2026-12-09T01:00:00Z' } }), box({ a: { updatedAt: '2026-12-09T02:00:00Z' }, b: { updatedAt: T } }))).toEqual(box({ a: { updatedAt: '2026-12-09T02:00:00Z' }, b: { updatedAt: T } }));
  });
});
