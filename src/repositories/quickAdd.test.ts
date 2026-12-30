import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { StudyDatabase } from '@/db/database';
import { createPoolStore } from './poolStore';
import { quickAdd } from './quickAdd';

let db: StudyDatabase;
afterEach(async () => {
  db?.close();
});

describe('＋ 빠른 표현 추가', () => {
  it('내 청크에 저장 · 같은 표현(대소문자·공백·끝 마침표 무시)은 내 청크/북마크에 있으면 저장 안 함', async () => {
    db = new StudyDatabase(`qa-${Math.random()}`);
    const pool = createPoolStore(db);
    const bookmarks = async () => [{ text: 'Call it a day' }];
    const deps = { pool, bookmarks };
    expect(await quickAdd(deps, "I'm running a bit behind.", '좀 늦어지고 있어')).toEqual({ ok: true, en: "I'm running a bit behind." });
    expect(await quickAdd(deps, "  i'm RUNNING a bit   behind ", '')).toEqual({ ok: false, reason: 'in_chunks', text: "I'm running a bit behind." });
    expect(await quickAdd(deps, 'call it a day!', '')).toEqual({ ok: false, reason: 'in_bookmarks', text: 'Call it a day' });
    expect(await quickAdd(deps, ' ... ', '')).toEqual({ ok: false, reason: 'empty' });
    expect(await quickAdd(deps, 'x '.repeat(80), '')).toEqual({ ok: false, reason: 'too_long' });
    const list = await pool.listChunks();
    expect(list.map((c) => [c.en, c.ko])).toEqual([["I'm running a bit behind.", '좀 늦어지고 있어']]);
  });
});

describe('1카드 = 1문장', () => {
  it('두 문장 이상은 저장하지 않음 · 말줄임표 한 문장은 저장', async () => {
    const { quickAdd } = await import('./quickAdd');
    const saved: string[] = [];
    const deps = { pool: { listChunks: async () => [], addChunk: async (en: string, ko: string) => (saved.push(en), { ok: true as const, chunk: { id: 'mc', en, ko, removedAt: null, createdAt: '', updatedAt: '' }, revived: false }) }, bookmarks: async () => [] };
    expect(await quickAdd(deps, 'No way. Tell me more.', '말도 안 돼. 더 얘기해 봐.')).toEqual({ ok: false, reason: 'multi' });
    expect((await quickAdd(deps, 'Well... I guess so.', '음… 그런 것 같아.')).ok).toBe(true);
    expect(saved).toEqual(['Well... I guess so.']);
  });
});

describe('대화문 줄 담기 — 북마크와는 겹쳐도 내 문장으로 저장', () => {
  it('checkBookmarks:false 면 북마크에 있어도 저장 · 내 문장 중복은 여전히 막음', async () => {
    const chunks: { en: string; ko: string }[] = [];
    const deps = {
      pool: {
        listChunks: async () => chunks.map((c, i) => ({ id: String(i), ...c, removedAt: null, createdAt: '', updatedAt: '' })),
        addChunk: async (en: string, ko: string) => {
          const chunk = { id: String(chunks.length), en, ko, removedAt: null, createdAt: '', updatedAt: '' };
          chunks.push({ en, ko });
          return { ok: true as const, chunk, revived: false };
        },
      },
      bookmarks: async () => [{ text: 'I could use a break.' }],
    };
    expect((await quickAdd(deps, 'I could use a break.', '좀 쉬고 싶어.')).ok).toBe(false);
    expect(await quickAdd(deps, 'I could use a break.', '좀 쉬고 싶어.', { checkBookmarks: false })).toEqual({ ok: true, en: 'I could use a break.' });
    expect(await quickAdd(deps, 'i could use a break', '좀 쉬고 싶어.', { checkBookmarks: false })).toMatchObject({ ok: false, reason: 'in_chunks' });
  });
});
