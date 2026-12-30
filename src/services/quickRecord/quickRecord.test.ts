import { describe, expect, it } from 'vitest';
import { addMemo, buildKoPracticeRequest, buildMemoEnRequest, parseKoPractice, parseMemoEn, pendingMemos, type KoMemo } from './quickRecord';

const m = (id: string, ko: string, extra: Partial<KoMemo> = {}): KoMemo => ({ id, ko, createdAt: '2026-12-30T00:00:00Z', ...extra });

describe('한국어 메모 모으기', () => {
  it('추가: 최신이 위 · 빈 말/같은 말(공백·문장부호 무시)/200자 넘음은 막기', () => {
    let list: KoMemo[] = [];
    list = addMemo(list, ' 오늘은  여기까지 하자 ', 'a', 't').list;
    const r = addMemo(list, '나 완전 녹초야', 'b', 't');
    expect(r.list.map((x) => x.ko)).toEqual(['나 완전 녹초야', '오늘은 여기까지 하자']);
    expect(addMemo(r.list, '오늘은 여기까지 하자!', 'c', 't')).toMatchObject({ added: false, reason: 'exists' });
    expect(addMemo(r.list, ' ?! ', 'c', 't')).toMatchObject({ added: false, reason: 'empty' });
    expect(addMemo(r.list, '가'.repeat(201), 'c', 't')).toMatchObject({ added: false, reason: 'too_long' });
  });
  it('바꿀 메모: 아직 영어 없고 저장 안 한 것만 · 오래된 것부터 · 최대 10개', () => {
    const list = [m('n', '새 말'), m('d', '바꾼 말', { en: 'Done.' }), m('s', '저장한 말', { savedAt: 't' }), m('o', '옛 말')];
    expect(pendingMemos(list).map((x) => x.id)).toEqual(['o', 'n']);
    expect(pendingMemos(Array.from({ length: 12 }, (_, i) => m(String(i), `말 ${i}`)))).toHaveLength(10);
    expect(buildMemoEnRequest([m('o', '옛 말')])).toEqual({ task: 'memoen', memos: ['옛 말'], promptVersion: 'me1' });
  });
  it('결과 읽기: 한국어로 짝짓기(순서가 섞여도) · 빈 영어는 넘김 · 잘못된 JSON은 빈 결과', () => {
    const memos = [m('a', '오늘은 여기까지 하자'), m('b', '나 완전 녹초야'), m('c', '모르는 말')];
    const text = JSON.stringify({ items: [{ ko: '나 완전 녹초야', en: " I'm  wiped out. ", noteKo: '녹초' }, { ko: '오늘은 여기까지 하자', en: "Let's call it a day.", noteKo: '' }, { ko: '모르는 말', en: '', noteKo: '?' }] });
    const got = parseMemoEn(text, memos);
    expect(got.get('a')).toEqual({ en: "Let's call it a day.", noteKo: '' });
    expect(got.get('b')).toEqual({ en: "I'm wiped out.", noteKo: '녹초' });
    expect(got.has('c')).toBe(false);
    expect(parseMemoEn('not json', memos).size).toBe(0);
  });
});

describe('연습 모드 예문', () => {
  it('요청: Chunk 최대 2개 · 예문 3개 · round 1 이상', () => {
    const r = buildKoPracticeRequest([{ en: 'a', ko: '1' }, { en: 'b', ko: '2' }, { en: 'c', ko: '3' }], '  저녁 메뉴  ', 0);
    expect(r).toEqual({ task: 'kopractice', chunks: [{ en: 'a', ko: '1' }, { en: 'b', ko: '2' }], context: '저녁 메뉴', count: 3, round: 1, promptVersion: 'kp1' });
  });
  it('결과: 한국어·영어가 다 있는 것만 · 최대 3개', () => {
    const items = [{ ko: '가', en: 'A.', chunk: 'a' }, { ko: '', en: 'B.', chunk: '' }, { ko: '다', en: 'C.', chunk: 'c' }, { ko: '라', en: 'D.', chunk: 'd' }, { ko: '마', en: 'E.', chunk: 'e' }];
    expect(parseKoPractice(JSON.stringify({ items })).map((x) => x.en)).toEqual(['A.', 'C.', 'D.']);
    expect(parseKoPractice('{')).toEqual([]);
  });
});
