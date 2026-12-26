import { describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { StudyDatabase } from '@/db/database';
import { createLineFix, fixKorean } from './lineFix';
import { BOOKMARKS_KEY } from './bookmarkStore';

const EN = 'It depends on the day. Yesterday I fell asleep early, though, since I drift off really fast once I hit the bed.';
const WRONG = '날마다 달라. 근데 어제는 일찍 잠들었어. 내가 원래 침대에 누워 있는 걸 진짜 좋아하거든.';
const RIGHT = '날마다 달라. 근데 어제는 일찍 잠들었어. 침대에 눕자마자 진짜 금방 곯아떨어지는 편이라서.';

describe('해석 바로잡기', () => {
  it('그 영어 줄의 그 문장만 (띄어쓰기 달라도) · 다른 줄은 그대로', () => {
    expect(fixKorean(EN, WRONG)).toBe(RIGHT);
    expect(fixKorean(EN, WRONG.replace('누워 있는', '누워있는'))).toBe(RIGHT);
    expect(fixKorean(EN, RIGHT)).toBeNull();
    expect(fixKorean('I love lying in bed.', '내가 원래 침대에 누워 있는 걸 진짜 좋아하거든.')).toBeNull();
  });

  it('대화문 줄 + 북마크 원문 · 두 번 실행해도 같음 · 줄을 고치면 북마크 원문도 맞춤', async () => {
    const db = new StudyDatabase(`lf-${Math.random()}`);
    const at = '2026-01-01T00:00:00.000Z';
    const line = (id: string, en: string, korean: string) => ({ id, speaker: 'B', segments: [{ kind: 'plain', text: en }], korean });
    const d = { id: 'd1', title: '잠', origin: 'chat', lines: [line('l1', 'How do you sleep?', '잠은 어때?'), line('l2', EN, WRONG)], createdAt: at, updatedAt: at } as never;
    await db.dialogues.put(d);
    const bm = { id: 'bm|drift off', text: 'drift off', contextEn: EN, contextKo: WRONG, start: 0, dialogueId: 'd1', dialogueTitle: '잠', lineIds: ['l2'], level: 1, removedAt: null, createdAt: at, updatedAt: at };
    const other = { ...bm, id: 'bm|x', text: 'How do', contextEn: 'How do you sleep?', contextKo: '잠은 어때?', lineIds: ['l1'] };
    await db.appMeta.put({ key: BOOKMARKS_KEY, value: { version: 1, items: { [bm.id]: bm, [other.id]: other } } });
    const lf = createLineFix(db);
    expect(await lf.applyKnownFixes('2026-02-01T00:00:00.000Z')).toBe(2);
    const d2 = (await db.dialogues.get('d1'))!;
    expect(d2.lines[1].korean).toBe(RIGHT);
    expect(d2.lines[0].korean).toBe('잠은 어때?');
    expect(d2.updatedAt).toBe('2026-02-01T00:00:00.000Z');
    const items = ((await db.appMeta.get(BOOKMARKS_KEY))!.value as { items: Record<string, { contextKo: string; updatedAt: string }> }).items;
    expect(items['bm|drift off'].contextKo).toBe(RIGHT);
    expect(items['bm|x'].updatedAt).toBe(at);
    expect(await lf.applyKnownFixes()).toBe(0);

    // ✏️ 줄 고치기 → 북마크 원문도
    const edited = { ...d2, lines: [d2.lines[0], { ...d2.lines[1], korean: '날마다 달라.' }] };
    expect(await lf.syncBookmarks(edited, '2026-03-01T00:00:00.000Z')).toBe(1);
    const items2 = ((await db.appMeta.get(BOOKMARKS_KEY))!.value as { items: Record<string, { contextKo: string }> }).items;
    expect(items2['bm|drift off'].contextKo).toBe('날마다 달라.');
  });
});
