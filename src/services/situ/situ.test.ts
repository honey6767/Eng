import { describe, expect, it } from 'vitest';
import { buildCheckRequest, chunkOfItem, localCheck, parseSituCheck, parseSituDialogue, ratingOf, redPen, usesChunk } from './situ';
import type { SituPractice } from '@/repositories/situStore';

const AI_DLG = {
  situationKo: '이사한 친구 집에 놀러 간 상황',
  lines: [
    { speaker: 'A', en: 'Wow, your new place looks great!', ko: '와, 새집 좋다!' },
    { speaker: 'B', en: 'Thanks! But I was so tired yesterday.', ko: '고마워! 근데 어제 너무 피곤했어.' },
    { speaker: 'A', en: 'Why? What happened?', ko: '왜? 무슨 일 있었어?' },
    { speaker: 'B', en: 'I ended up unpacking boxes all day.', ko: '결국 하루 종일 상자 풀었어.' },
    { speaker: 'A', en: 'Oh no, you need a break.', ko: '저런, 좀 쉬어야겠다.' },
  ],
  blankIndex: 3,
  hintKo: '결국 하루 종일 상자 풀었어',
};

const practice = (): SituPractice => ({ id: 'p1', itemId: 'ri|x', chunk: 'end up ~ing', meaningKo: '결국 ~하게 되다', sentence: 'I ended up going to a cafe.', ...parseSituDialogue(JSON.stringify(AI_DLG), 'end up ~ing')!, checks: [], createdAt: 'x', updatedAt: 'x' });

describe('다른 상황 대화문 완성', () => {
  it('연습할 Chunk: 핵심 표현 → 고른 부분 → 문장에서 고름', () => {
    expect(chunkOfItem({ coreChunk: 'end up ~ing', focus: 'x', sentence: 'y' })).toBe('end up ~ing');
    expect(chunkOfItem({ coreChunk: '', focus: 'a change of scenery', sentence: 'y' })).toBe('a change of scenery');
    expect(chunkOfItem({ coreChunk: '', focus: '', sentence: 'I could really use a nap.' })).toBe('could really use');
  });

  it('표현을 썼는지 (활용형 포함)', () => {
    expect(usesChunk('I ended up unpacking boxes all day.', 'end up ~ing')).toBe(true);
    expect(usesChunk('I booked a class on the app earlier.', 'book a class on the app earlier')).toBe(true);
    expect(usesChunk("I was planning to stay in, but...", 'I was originally going to ~ / I was planning to ~')).toBe(true);
    expect(usesChunk('I needed a change of scenery.', 'a change of scenery')).toBe(true);
    expect(usesChunk('I unpacked boxes all day.', 'end up ~ing')).toBe(false);
  });

  it('AI 대화 → 빈칸 줄은 Chunk가 실제로 든 줄 (번호가 틀려도 맞춤)', () => {
    const p = parseSituDialogue(JSON.stringify(AI_DLG), 'end up ~ing')!;
    expect(p.blankIndex).toBe(3);
    expect(parseSituDialogue(JSON.stringify({ ...AI_DLG, blankIndex: 1 }), 'end up ~ing')!.blankIndex).toBe(3);
    expect(parseSituDialogue(JSON.stringify({ ...AI_DLG, lines: AI_DLG.lines.slice(0, 2) }), 'end up ~ing')).toBeNull();
    expect(parseSituDialogue('nope', 'x')).toBeNull();
  });

  it('첨삭 요청: 빈칸 줄은 ____ · 모범 답은 그 줄', () => {
    const r = buildCheckRequest(practice(), '  i end up unpack boxes all day ');
    expect(r.lines[3].en).toBe('____');
    expect(r.modelAnswer).toBe('I ended up unpacking boxes all day.');
    expect(r.answer).toBe('i end up unpack boxes all day');
  });

  it('빨간 펜: 틀린 곳은 긋고 고친 글자, 빠뜨린 것은 따로', () => {
    const answer = 'i end up unpack boxes all day';
    const c = parseSituCheck(JSON.stringify({ verdict: 'ok', usedChunk: true, corrected: 'I ended up unpacking boxes all day.', fixes: [{ wrong: 'end up', right: 'ended up', whyKo: '어제 일이라 과거형' }, { wrong: 'unpack', right: 'unpacking', whyKo: 'end up 뒤에는 -ing' }, { wrong: 'i', right: 'I', whyKo: '대문자' }, { wrong: '', right: '.', whyKo: '마침표' }], better: 'I ended up spending the whole day unpacking.', commentKo: '좋아요' }), answer, 'now')!;
    expect(c).toMatchObject({ verdict: 'ok', usedChunk: true, ai: true });
    const { pieces, missing } = redPen(answer, c.fixes);
    expect(pieces).toEqual([
      { text: 'i', kind: 'wrong' }, { text: 'I', kind: 'fix' }, { text: ' ', kind: 'same' },
      { text: 'end up', kind: 'wrong' }, { text: 'ended up', kind: 'fix' }, { text: ' ', kind: 'same' },
      { text: 'unpack', kind: 'wrong' }, { text: 'unpacking', kind: 'fix' }, { text: ' boxes all day', kind: 'same' },
    ]);
    expect(missing.map((m) => m.right)).toEqual(['.']);
    expect(ratingOf('great')).toBe('easy');
    expect(ratingOf('wrong')).toBe('wrong');
  });

  it('AI 첨삭을 못 받으면 표현 사용만 확인하고 모범 답', () => {
    const c = localCheck(practice(), 'I ended up cleaning all day', 'now');
    expect(c).toMatchObject({ ai: false, verdict: null, usedChunk: true, better: 'I ended up unpacking boxes all day.' });
    expect(parseSituCheck(JSON.stringify({ verdict: 'meh' }), 'a', 'now')).toBeNull();
  });
});
