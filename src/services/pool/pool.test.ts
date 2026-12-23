import { afterEach, describe, expect, it } from 'vitest';
import { StudyDatabase } from '@/db/database';
import { createPoolStore, MY_CHUNKS_KEY, POOL_USAGE_KEY, type MyChunk, type PoolUsage } from '@/repositories/poolStore';
import type { BookmarkItem } from '@/repositories/bookmarkStore';
import type { MistakeItem } from '@/repositories/mistakeStore';
import { mergeRecords } from '@/services/sync/merge';
import { SYNCED_META_KEYS } from '@/services/sync/engine';
import { buildNotesDialogue, buildNotesRequest } from '@/services/notesDialogue/notesDialogue';
import { buildPool, buildPoolNotes, pickNext, poolRound, usageLabel, usedInDialogue, type PoolEntry, type PoolInput } from './pool';

let n = 0;
const dbs: StudyDatabase[] = [];
async function open() {
  const db = new StudyDatabase(`pool-test-${++n}`);
  await db.open();
  dbs.push(db);
  return db;
}
afterEach(async () => {
  for (const d of dbs.splice(0)) await d.delete();
});

const T = '2026-12-01T00:00:00.000Z';
const mine = (en: string, ko = '', at = T): MyChunk => ({ id: `mc|${en}`, en, ko, removedAt: null, createdAt: at, updatedAt: at });
const bm = (text: string, over: Partial<BookmarkItem> = {}) => ({ id: `bm|${text}`, text, contextEn: text, contextKo: '', start: 0, dialogueId: 'd1', dialogueTitle: 'D', lineIds: [], level: 1, review: {} as BookmarkItem['review'], removedAt: null, createdAt: T, updatedAt: T, ...over }) as BookmarkItem;
const wrong = (text: string, over: Partial<MistakeItem> = {}) =>
  ({ id: `w|${text}`, kind: 'chunk', text, usedAs: text, meaningKo: `${text} 뜻`, sentenceEn: '', sentenceKo: '', dialogueId: 'd1', dialogueTitle: 'D', lineId: 'l1', learningItemId: null, steps: [2], fromComposition: false, wrongCount: 1, rightStreak: 0, lastWrongAt: T, lastPracticedAt: null, resolvedAt: null, removedAt: null, createdAt: T, updatedAt: T, ...over }) as MistakeItem;
const input = (over: Partial<PoolInput> = {}): PoolInput => ({ mine: [], bookmarks: [], favorites: [], mistakes: [], usage: {}, ...over });
const use = (key: string, count: number, lastUsedAt: string): PoolUsage => ({ id: key, text: key, count, lastUsedAt, dialogueIds: [], updatedAt: lastUsedAt });

describe('통합 표현 풀', () => {
  it('세 출처를 모으고 같은 표현은 하나로 (출처 표시는 모두)', () => {
    const pool = buildPool(
      input({
        mine: [mine('end up ~ing', '결국 ~하게 되다'), mine('call it a day')],
        bookmarks: [bm('End up -ing'), bm('I was swamped'), bm('지운 것', { removedAt: T }), bm('Whole mistake line here.', { autoFromMistake: true })],
        favorites: [{ text: 'a change of scenery', meaningKo: '분위기 전환', createdAt: T, isFavorite: true }, { text: 'not fav', meaningKo: '', createdAt: T, isFavorite: false }],
        mistakes: [wrong('call it a day'), wrong('figure out'), wrong('The whole line.', { kind: 'line' }), wrong('gone', { removedAt: T })],
      }),
    );
    const keys = pool.map((e) => e.key);
    expect(keys).toEqual(['end up ing', 'call it a day', 'i was swamped', 'a change of scenery', 'figure out']);
    expect(pool.find((e) => e.key === 'end up ing')?.sources).toEqual(['mine', 'bookmark']);
    expect(pool.find((e) => e.key === 'call it a day')).toMatchObject({ sources: ['mine', 'wrong'], ko: 'call it a day 뜻' });
  });

  it('너무 긴 북마크 문장은 빼고, 사용 기록을 붙인다', () => {
    const pool = buildPool(input({ bookmarks: [bm('x '.repeat(100))], mine: [mine('hang out')], usage: { 'hang out': use('hang out', 2, '2026-12-10T03:00:00Z') } }));
    expect(pool).toHaveLength(1);
    expect(pool[0]).toMatchObject({ count: 2, lastUsedAt: '2026-12-10T03:00:00Z' });
    expect(usageLabel(pool[0])).toMatch(/^2회 완료 · 12\/1[01]$/);
    expect(usageLabel({ count: 0, lastUsedAt: null })).toBe('아직 안 씀');
  });
});

describe('다음 표현 고르기 — 중복 없이 골고루, 다 쓰면 다음 바퀴', () => {
  const pool = (usage: PoolInput['usage'] = {}) =>
    buildPool(input({ mine: [mine('m1'), mine('m2'), mine('m3')], bookmarks: [bm('b1'), bm('b2')], mistakes: [wrong('w1'), wrong('w2')], usage }));

  it('한 번에 세 출처를 하나씩', () => {
    const p = pickNext(pool(), 3);
    expect(p.map((e) => e.sources[0])).toEqual(['mine', 'bookmark', 'wrong']);
  });

  it('2~4개 · 안 쓴 표현만 · 같은 표현 두 번 없음', () => {
    const p4 = pickNext(pool(), 4);
    expect(p4).toHaveLength(4);
    expect(new Set(p4.map((e) => e.key)).size).toBe(4);
    const used = Object.fromEntries(p4.map((e) => [e.key, use(e.key, 1, '2026-12-02T00:00:00Z')]));
    const next = pickNext(pool(used), 3);
    expect(next.every((e) => e.count === 0)).toBe(true);
    expect(next.some((e) => p4.some((x) => x.key === e.key))).toBe(false);
  });

  it('안 쓴 표현이 모자라면 다음 바퀴에서 오래전에 쓴 표현을 출처별로 채운다', () => {
    const used: PoolInput['usage'] = {};
    ['m1', 'm2', 'm3', 'b1', 'b2', 'w1'].forEach((k, i) => (used[k] = use(k, 1, `2026-12-0${i + 2}T00:00:00Z`)));
    const p = pickNext(pool(used), 3);
    expect(p.map((e) => e.key)).toEqual(['w2', 'm1', 'b1']);
    expect(poolRound(pool(used))).toEqual({ round: 1, left: 1, total: 7 });
  });

  it('모두 1번씩 쓰면 2바퀴째 — 가장 오래전에 쓴 표현부터', () => {
    const used: PoolInput['usage'] = {};
    ['w2', 'b1', 'm3', 'm1', 'm2', 'b2', 'w1'].forEach((k, i) => (used[k] = use(k, 1, `2026-12-0${i + 2}T00:00:00Z`)));
    expect(poolRound(pool(used)).round).toBe(2);
    // 같은 바퀴 안에서도 출처를 번갈아 (오래된 순서를 출처별로)
    expect(pickNext(pool(used), 3).map((e) => e.key)).toEqual(['m3', 'b1', 'w2']);
  });

  it('씨앗을 주면 안 쓴 표현끼리 순서가 섞이지만 출처는 그대로 골고루', () => {
    const seeds = ['a', 'b', 'c', 'd', 'e'].map((s) => pickNext(pool(), 3, s).map((e) => e.key).join(','));
    expect(new Set(seeds).size).toBeGreaterThan(1);
    for (const s of ['a', 'b', 'c']) expect(pickNext(pool(), 3, s).map((e) => e.sources[0])).toEqual(['mine', 'bookmark', 'wrong']);
  });

  it('한 출처뿐이면 그 안에서 고른다 · 풀보다 많이 달라면 있는 만큼', () => {
    const only = buildPool(input({ mine: [mine('a1'), mine('a2')] }));
    expect(pickNext(only, 4).map((e) => e.key)).toEqual(['a1', 'a2']);
    expect(pickNext([], 3)).toEqual([]);
  });
});

describe('고른 표현 → 대화문 (표현 모음 → 대화문 재사용)', () => {
  const picked: PoolEntry[] = [
    { key: 'end up ing', text: 'end up ~ing', ko: '결국 ~하게 되다', sources: ['mine'], count: 0, lastUsedAt: null, addedAt: T },
    { key: 'i was swamped', text: 'I was swamped', ko: '', sources: ['bookmark'], count: 0, lastUsedAt: null, addedAt: T },
    { key: 'figure out', text: 'figure (it) out', ko: '알아내다', sources: ['wrong'], count: 0, lastUsedAt: null, addedAt: T },
  ];
  it('메모: 모두 넣어 달라는 안내 + "- 표현 (뜻)" 줄', () => {
    const notes = buildPoolNotes(picked);
    expect(notes).toContain('3개 표현을 하나도 빠짐없이');
    expect(notes).toContain('- end up ~ing (결국 ~하게 되다)');
    expect(notes).toContain('- I was swamped (?)');
    expect(notes).toContain('- figure it out (알아내다)');
    const req = buildNotesRequest(notes, 8, '');
    expect('error' in req).toBe(false);
  });

  it('pool 대화문: id·origin·고른 표현 · 대화에 실제로 들어간 표현만 사용함', () => {
    const ai = {
      title: '바빴던 하루',
      situation: '퇴근길 통화',
      chunks: [{ text: 'end up ~ing', meaningKo: '결국 ~하게 되다', nuance: '', example: { en: '', ko: '' } }, { text: 'I was swamped', meaningKo: '정신없이 바빴다', nuance: '', example: { en: '', ko: '' } }],
      lines: [
        { speaker: 'A', en: 'How was work?', ko: '일 어땠어?', chunks: [] },
        { speaker: 'B', en: 'I was swamped all day.', ko: '하루 종일 정신없었어.', chunks: [{ text: 'I was swamped', usedAs: 'I was swamped' }] },
        { speaker: 'A', en: 'Did you eat?', ko: '밥은?', chunks: [] },
        { speaker: 'B', en: 'I ended up skipping lunch.', ko: '결국 점심 걸렀어.', chunks: [{ text: 'end up ~ing', usedAs: 'ended up skipping' }] },
      ],
      notes: '',
    };
    const b = buildNotesDialogue(JSON.stringify(ai), { notes: 'x' }, 'r1', T, { pool: picked.map((p) => p.text) });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.dialogue).toMatchObject({ id: 'dlg-pool-r1', origin: 'pool', sourceExpressions: ['end up ~ing', 'I was swamped', 'figure (it) out'], kind: 'combined' });
    expect(b.dialogue.sourceNotes).toBeUndefined();
    expect(b.dialogue.blankPlan).toBeTruthy();
    expect(usedInDialogue(b.dialogue, picked)).toEqual(['end up ing', 'i was swamped']);
  });
});

describe('내 청크 리스트 저장소', () => {
  it('추가 · 중복 · 지우기(표시만) · 다시 적으면 되살림', async () => {
    const db = await open();
    const s = createPoolStore(db, () => new Date('2026-12-05T00:00:00Z'));
    expect(await s.addChunk('  end   up ~ing ', '결국')).toMatchObject({ ok: true, chunk: { en: 'end up ~ing', ko: '결국' } });
    expect(await s.addChunk('End up ~ing', '')).toEqual({ ok: false, reason: 'exists' });
    expect(await s.addChunk('  ', '')).toEqual({ ok: false, reason: 'empty' });
    expect(await s.addChunk('x'.repeat(200), '')).toEqual({ ok: false, reason: 'too_long' });
    const [c] = await s.listChunks();
    await s.removeChunk(c.id);
    expect(await s.listChunks()).toEqual([]);
    expect(((await db.appMeta.get(MY_CHUNKS_KEY))?.value as { items: Record<string, MyChunk> }).items[c.id].removedAt).toBeTruthy();
    expect(await s.addChunk('end up ~ing', '다시')).toMatchObject({ ok: true, revived: true });
  });

  it('사용 기록: 대화문마다 한 번만 +1 · 미리 보기는 이 기기에만', async () => {
    const db = await open();
    const s = createPoolStore(db);
    await s.recordUse([{ key: 'a', text: 'A' }], 'd1');
    await s.recordUse([{ key: 'a', text: 'A' }], 'd1');
    await s.recordUse([{ key: 'a', text: 'A' }, { key: 'b', text: 'B' }], 'd2');
    const u = await s.usage();
    expect(u.a).toMatchObject({ count: 2, dialogueIds: ['d2', 'd1'] });
    expect(u.b.count).toBe(1);
    expect(SYNCED_META_KEYS.has(MY_CHUNKS_KEY) && SYNCED_META_KEYS.has(POOL_USAGE_KEY)).toBe(true);
    expect(SYNCED_META_KEYS.has('poolDraft')).toBe(false);
  });

  it('동기화 합치기: 항목별로 더 최근 것 (지운 표시가 되살아나지 않음)', () => {
    const a = { key: MY_CHUNKS_KEY, value: { version: 1, items: { x: { ...mine('x'), removedAt: '2026-12-03T00:00:00Z', updatedAt: '2026-12-03T00:00:00Z' }, y: mine('y') } } };
    const b = { key: MY_CHUNKS_KEY, value: { version: 1, items: { x: { ...mine('x'), updatedAt: '2026-12-02T00:00:00Z' }, z: mine('z') } } };
    const m = mergeRecords('appMeta', a, b) as { value: { items: Record<string, MyChunk> } };
    expect(Object.keys(m.value.items).sort()).toEqual(['x', 'y', 'z']);
    expect(m.value.items.x.removedAt).toBeTruthy();
  });
});
