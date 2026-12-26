import { afterEach, describe, expect, it } from 'vitest';
import { StudyDatabase } from '@/db/database';
import { bookmarkIdOf, createBookmarkStore, type BookmarkInput } from '@/repositories/bookmarkStore';
import { createPoolStore, myChunkIdOf } from '@/repositories/poolStore';
import { createCollectedMerge } from '@/repositories/collectedMerge';
import { buildFlipCards, chunkSaveText, collectedKeys, lineWith, similarMap } from './notebook';

let n = 0;
const dbs: StudyDatabase[] = [];
async function open() {
  const db = new StudyDatabase(`notebook-test-${++n}`);
  await db.open();
  dbs.push(db);
  return db;
}
afterEach(async () => {
  for (const d of dbs.splice(0)) await d.delete();
});

const bm = (over: Partial<BookmarkInput> = {}): BookmarkInput => ({
  text: 'I drift off',
  contextEn: 'I drift off really fast once I hit the bed.',
  contextKo: '침대에 누우면 금방 잠들어.',
  start: 0,
  dialogueId: 'd1',
  dialogueTitle: 'Sleep',
  lineIds: ['l1'],
  ...over,
});

describe('뒤집기 카드', () => {
  it('내 청크 → 북마크 → 즐겨찾기 순, 같은 표현은 하나, 뜻 없는 표현은 빠진 수로', () => {
    const { cards, skipped } = buildFlipCards({
      mine: [
        { id: 'm1', en: 'call it a day', ko: '오늘은 여기까지 하다', removedAt: null },
        { id: 'm2', en: 'grab a bite', ko: '', removedAt: null },
        { id: 'm3', en: 'gone', ko: '지움', removedAt: '2026-01-01' },
      ],
      bookmarks: [
        { id: 'b1', text: 'Call it a day.', contextEn: 'Let’s call it a day.', contextKo: '오늘은 그만하자.', removedAt: null },
        { id: 'b2', text: 'drift off', contextEn: 'I drift off fast.', contextKo: '나는 금방 잠들어.', removedAt: null },
        { id: 'b3', text: 'I could use a coffee.', contextEn: 'I could use a coffee.', contextKo: '커피가 필요해.', meaningKo: '', removedAt: null },
        { id: 'b4', text: 'auto', contextEn: 'auto', contextKo: '자동', removedAt: null, autoFromMistake: true },
      ],
      favorites: [
        { id: 'e1', text: 'hit the sack', meaningKo: '자러 가다', isFavorite: true },
        { id: 'e2', text: 'not fav', meaningKo: '아님', isFavorite: false },
      ],
    });
    expect(cards.map((c) => [c.en, c.ko, c.source, c.koIsLine])).toEqual([
      ['call it a day', '오늘은 여기까지 하다', 'mine', false],
      ['drift off', '나는 금방 잠들어.', 'bookmark', true],
      ['I could use a coffee.', '커피가 필요해.', 'bookmark', false],
      ['hit the sack', '자러 가다', 'favorite', false],
    ]);
    expect(skipped).toBe(1);
  });

  it('북마크에 직접 적은 뜻이 있으면 줄 해석 대신', () => {
    const { cards } = buildFlipCards({ mine: [], bookmarks: [{ id: 'b', text: 'drift off', contextEn: 'I drift off.', contextKo: '나는 잠들어.', meaningKo: '스르르 잠들다', removedAt: null }], favorites: [] });
    expect(cards[0]).toMatchObject({ ko: '스르르 잠들다', koIsLine: false });
  });
});

describe('비슷한 표현', () => {
  it('한 표현의 단어가 다른 표현 안에 그대로 이어져 있으면 서로 비슷 (짧은 한 단어는 비교 안 함)', () => {
    const m = similarMap([
      { id: 'a', text: 'I drift off' },
      { id: 'b', text: 'drift off' },
      { id: 'c', text: 'drift away' },
      { id: 'd', text: 'go' },
      { id: 'e', text: 'go for it' },
    ]);
    expect(m.get('a')).toEqual(['drift off']);
    expect(m.get('b')).toEqual(['I drift off']);
    expect(m.has('c')).toBe(false);
    expect(m.has('d')).toBe(false);
    expect(m.has('e')).toBe(false);
  });
});

describe('사용한 Chunk ☆ 저장 형태', () => {
  it('배운 뼈대 우선, 끝 문장부호·따옴표 뺌', () => {
    expect(chunkSaveText({ text: 'drift off', usedAs: 'drifted off' })).toBe('drift off');
    expect(chunkSaveText({ text: '', usedAs: 'once I hit the bed.' })).toBe('once I hit the bed');
    expect(chunkSaveText({ text: '“call it a day!”', usedAs: '' })).toBe('call it a day');
  });
  it('이미 모은 표현 키 (지운 것·자동 북마크·즐겨찾기 아닌 것 제외)', () => {
    const k = collectedKeys({
      mine: [{ id: 'm', en: 'Drift off', ko: '', removedAt: null }],
      bookmarks: [{ id: 'b', text: 'auto', contextEn: '', contextKo: '', removedAt: null, autoFromMistake: true }],
      favorites: [{ id: 'e', text: 'hit the sack', meaningKo: '', isFavorite: false }],
    });
    expect([...k]).toEqual(['drift off']);
  });
});

describe('내 청크 고치기', () => {
  it('뜻만 고치면 그대로, 영어를 고치면 새 키로 옮기고 처음 모은 날은 유지', async () => {
    const db = await open();
    let t = '2026-12-01T00:00:00Z';
    const s = createPoolStore(db, () => new Date(t));
    await s.addChunk('I drift off', '');
    t = '2026-12-02T00:00:00Z';
    const r1 = await s.editChunk(myChunkIdOf('I drift off'), 'I drift off', '잠들다');
    expect(r1).toMatchObject({ ok: true, merged: false, chunk: { ko: '잠들다' } });
    const r2 = await s.editChunk(myChunkIdOf('I drift off'), ' drift  off ', '스르르 잠들다');
    expect(r2).toMatchObject({ ok: true, merged: false, chunk: { id: myChunkIdOf('drift off'), en: 'drift off', createdAt: '2026-12-01T00:00:00.000Z' } });
    expect((await s.listChunks()).map((c) => c.en)).toEqual(['drift off']);
    expect(await s.editChunk('mc|없음', 'x', '')).toEqual({ ok: false, reason: 'missing' });
    expect(await s.editChunk(myChunkIdOf('drift off'), '  ', '')).toEqual({ ok: false, reason: 'empty' });
  });
  it('고친 영어가 이미 있는 표현과 같으면 하나로 합침 (그 표현의 뜻 우선)', async () => {
    const db = await open();
    const s = createPoolStore(db);
    await s.addChunk('drift off', '잠들다');
    await s.addChunk('I drift off', '나는 잠들어');
    const r = await s.editChunk(myChunkIdOf('I drift off'), 'drift off', '나는 잠들어');
    expect(r).toMatchObject({ ok: true, merged: true, chunk: { ko: '잠들다' } });
    expect((await s.listChunks()).map((c) => [c.en, c.ko])).toEqual([['drift off', '잠들다']]);
  });
});

describe('북마크 고치기', () => {
  it('영어를 고치면 새 id로 옮기고 복습 단계·일정·저장한 날은 그대로, 줄 속 위치 다시 계산', async () => {
    const db = await open();
    let t = '2026-12-01T00:00:00Z';
    const s = createBookmarkStore(db, () => new Date(t));
    const { id } = await s.add(bm());
    await s.rate(id, 'easy');
    const before = (await s.get(id))!;
    t = '2026-12-03T00:00:00Z';
    const r = await s.edit(id, { text: 'drift off', meaningKo: '스르르 잠들다' });
    expect(r).toEqual({ ok: true, id: bookmarkIdOf('drift off'), merged: false });
    expect(await s.get(id)).toBeNull();
    const after = (await s.get(bookmarkIdOf('drift off')))!;
    expect(after).toMatchObject({ text: 'drift off', meaningKo: '스르르 잠들다', start: 2, level: before.level, createdAt: before.createdAt, contextEn: before.contextEn });
    expect(after.review).toEqual(before.review);
    // 뜻을 비우면 필드도 없앰
    await s.edit(after.id, { text: 'drift off', meaningKo: ' ' });
    expect('meaningKo' in (await s.get(after.id))!).toBe(false);
  });
  it('이미 있는 북마크와 같아지면 하나로 (그 북마크는 그대로, 이것은 빠짐)', async () => {
    const db = await open();
    const s = createBookmarkStore(db);
    const a = await s.add(bm({ text: 'drift off', start: 2 }));
    const b = await s.add(bm());
    const r = await s.edit(b.id, { text: 'Drift off.', meaningKo: '잠들다' });
    expect(r).toEqual({ ok: true, id: a.id, merged: true });
    const list = await s.list();
    expect(list.map((x) => [x.text, x.meaningKo])).toEqual([['drift off', '잠들다']]);
    expect(await s.edit('bm|없음', { text: 'x', meaningKo: '' })).toEqual({ ok: false, reason: 'missing' });
  });
});

describe('🃏 원문 예문', () => {
  it('원문 예문: 북마크는 저장한 줄, 내 청크는 대화문 속 줄에서 찾기', () => {
    const { cards } = buildFlipCards({ mine: [], bookmarks: [{ id: 'b', text: 'drift off', contextEn: 'I drift off fast.', contextKo: '금방 잠들어.', meaningKo: '잠들다', removedAt: null }], favorites: [] });
    expect(cards[0].example).toEqual({ en: 'I drift off fast.', ko: '금방 잠들어.' });
    expect(lineWith([{ en: 'Hi there.' }, { en: 'Well, call it a day, you know?', ko: '음' }], 'call it a day')).toEqual({ en: 'Well, call it a day, you know?', ko: '음' });
    expect(lineWith([{ en: 'call it a day' }], 'call it a day')).toBeUndefined();
  });
});

describe('내 청크 ↔ 북마크 자동 합치기', () => {
  it('같은 표현이면 북마크를 남기고 빈 뜻을 채움, 내 청크는 빠짐 표시 · 복습 일정 그대로 · 두 번 해도 같음', async () => {
    const db = await open();
    let t = '2026-12-01T00:00:00Z';
    const pool = createPoolStore(db, () => new Date(t));
    const bms = createBookmarkStore(db, () => new Date(t));
    const merge = createCollectedMerge(db, () => new Date(t));
    const a = await bms.add(bm({ text: 'drift off', start: 2 }));
    await bms.rate(a.id, 'easy');
    const review = (await bms.get(a.id))!.review;
    await pool.addChunk('Drift off.', '스르르 잠들다');
    await pool.addChunk('call it a day', '오늘은 여기까지');
    t = '2026-12-02T00:00:00Z';
    expect(await merge.reconcile()).toEqual([{ key: 'drift off', text: 'drift off', filledMeaning: true }]);
    expect((await pool.listChunks()).map((c) => c.en)).toEqual(['call it a day']);
    const b = (await bms.get(a.id))!;
    expect(b).toMatchObject({ meaningKo: '스르르 잠들다', level: 2, updatedAt: '2026-12-02T00:00:00.000Z' });
    expect(b.review).toEqual(review);
    expect(await merge.reconcile()).toEqual([]);
  });
  it('북마크에 뜻이 있으면 그대로 · 자동(틀린 줄) 북마크와는 합치지 않음', async () => {
    const db = await open();
    const pool = createPoolStore(db);
    const bms = createBookmarkStore(db);
    const merge = createCollectedMerge(db);
    const a = await bms.add(bm({ text: 'drift off', start: 2 }));
    await bms.edit(a.id, { text: 'drift off', meaningKo: '잠들다' });
    await pool.addChunk('drift off', '다른 뜻');
    expect(await merge.reconcile()).toEqual([{ key: 'drift off', text: 'drift off', filledMeaning: false }]);
    expect((await bms.get(a.id))!.meaningKo).toBe('잠들다');
    // 자동 북마크
    const box = (await db.appMeta.get('reviewBookmarks'))!.value as { items: Record<string, { autoFromMistake?: boolean }> };
    box.items[a.id].autoFromMistake = true;
    await db.appMeta.put({ key: 'reviewBookmarks', value: box });
    await pool.addChunk('drift off', '다시');
    expect(await merge.reconcile()).toEqual([]);
    expect((await pool.listChunks()).map((c) => c.en)).toEqual(['drift off']);
  });
});

describe('🃏 단계별 힌트', () => {
  it('1단계: 첫 글자만 남기고 빈칸 · 바뀌는 자리(~)와 한 글자 단어·끝 문장부호는 그대로', async () => {
    const { initialsHint } = await import('./notebook');
    expect(initialsHint("I haven't had ~ in a while")).toBe('I h______ h__ ~ i_ a w____');
    expect(initialsHint('Call it a day!')).toBe('C___ i_ a d__!');
    expect(initialsHint('stay up late + ~ing')).toBe('s___ u_ l___ + ~ing');
  });
  it('2단계: 앞부분만 — 바뀌는 자리까지, 아니면 앞 1~2단어, 한 단어는 앞 절반', async () => {
    const { partialHint } = await import('./notebook');
    expect(partialHint("I haven't had ~ in a while")).toBe("I haven't had ~ ...");
    expect(partialHint('call it a day')).toBe('call it ...');
    expect(partialHint('drift off')).toBe('drift ...');
    expect(partialHint('procrastinate')).toBe('procras...');
    expect(partialHint('give sb a hand')).toBe('give sb ...');
  });
});

describe('🃏 뒤집기 카드 뽑는 기준', () => {
  const bm = (id: string, text: string, contextEn: string, contextKo: string, meaningKo = '') => ({ id, text, contextEn, contextKo, meaningKo, removedAt: null });
  it('문장 나누기: . ? ! 기준 · 말줄임표·약어는 안 나눔', async () => {
    const { splitSentences } = await import('./notebook');
    expect(splitSentences('Wait, is that still a thing? I thought it was over. Wow!')).toEqual(['Wait, is that still a thing?', 'I thought it was over.', 'Wow!']);
    expect(splitSentences('Well... I met Mr. Kim at 7 p.m. yesterday.')).toEqual(['Well... I met Mr. Kim at 7 p.m. yesterday.']);
    expect(splitSentences('잠시만, 그것도 아직 유행인 거야? 난 끝난 줄 알았어.')).toEqual(['잠시만, 그것도 아직 유행인 거야?', '난 끝난 줄 알았어.']);
  });
  it('같은 한국어 뜻(같은 줄에서 저장한 두 표현)·같은 영어는 한 장만', () => {
    const line = ['Wait, is that still a thing?', '잠시만, 그것도 아직 유행인 거야?'] as const;
    const { cards } = buildFlipCards({
      mine: [{ id: 'm', en: 'Still a thing', ko: '아직 유행이다', removedAt: null }],
      bookmarks: [bm('b1', 'still a thing', ...line), bm('b2', 'is that', ...line), bm('b3', 'wait', ...line)],
      favorites: [],
    });
    expect(cards.map((c) => c.en)).toEqual(['Still a thing', 'is that']);
    expect(new Set(cards.map((c) => c.ko)).size).toBe(cards.length);
  });
  it('여러 문장 대사 → 문장별 카드(원문 예문 = 전체) · 문장 수가 안 맞으면 뺌', () => {
    const { cards, tooLong } = buildFlipCards({
      mine: [],
      bookmarks: [
        bm('b1', 'Wait, is that still a thing? I thought it was over.', 'Wait, is that still a thing? I thought it was over.', '잠시만, 그것도 아직 유행인 거야? 난 끝난 줄 알았어.'),
        bm('b2', 'No way. Seriously? Tell me more.', 'No way. Seriously? Tell me more.', '말도 안 돼, 진짜? 더 얘기해 봐.'),
      ],
      favorites: [],
    });
    expect(cards.map((c) => [c.id, c.en, c.ko])).toEqual([
      ['b1#0', 'Wait, is that still a thing?', '잠시만, 그것도 아직 유행인 거야?'],
      ['b1#1', 'I thought it was over.', '난 끝난 줄 알았어.'],
    ]);
    expect(cards[0].example?.en).toBe('Wait, is that still a thing? I thought it was over.');
    expect(tooLong).toBe(1);
  });
  it('줄 해석 앞면 카드는 그 표현이 든 문장의 해석만', () => {
    const { cards } = buildFlipCards({ mine: [], bookmarks: [bm('b', 'drift off', 'I was so tired. I drift off fast.', '너무 피곤했어. 금방 잠들어.')], favorites: [] });
    expect(cards[0]).toMatchObject({ en: 'drift off', ko: '금방 잠들어.', koIsLine: true });
  });
});
