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
