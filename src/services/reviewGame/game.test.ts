import { describe, expect, it } from 'vitest';
import type { ReviewItem } from '@/repositories/reviewItemStore';
import { createReviewState } from '@/services/scheduler';
import { bossOf, buildBossCheck, buildGameRequest, buildSlotCheck, fallbackPack, focusOf, guessChunk, LOCAL_OPENERS, parseBossCheck, parseGamePack, parseSlotCheck, pickGameItems, ratingOf, sentenceBlanks, usesChunk } from './game';

const NOW = new Date('2026-12-09T10:00:00');
const item = (id: string, p: Partial<ReviewItem> = {}): ReviewItem => ({
  id: `ri|${id}`, sentence: `Sentence ${id} here.`, meaning: `뜻 ${id}`, coreChunk: '', chunks: [], focus: '', sourceDay: 1, dialogueId: 'd1', dialogueTitle: 'D', lineIds: ['l1'],
  wrongCount: 0, isBookmarked: true, masteryLevel: 0, nextReviewDate: '2026-12-09T09:00:00.000Z', review: createReviewState('sentence', id), sources: { bookmarkIds: [], mistakeIds: [] },
  lastWrongAt: null, masteredAt: null, removedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...p,
});

describe('게임 문장 고르기', () => {
  it('복습할 차례인 것 중 틀린 횟수 많은 순으로 최대 5개, 지운 것·내일 것은 빼고', () => {
    const xs = [item('a', { wrongCount: 1 }), item('b', { wrongCount: 5 }), item('c'), item('d', { nextReviewDate: '2026-12-20T00:00:00.000Z' }), item('e', { removedAt: 'x' }), item('f', { wrongCount: 2 }), item('g'), item('h')];
    const p = pickGameItems(xs, NOW);
    expect(p.map((x) => x.id)).toEqual(['ri|b', 'ri|f', 'ri|a', 'ri|c', 'ri|g']);
  });

  it('차례인 것이 3개보다 적으면 마스터 안 한 문장으로 3개까지 채움', () => {
    const xs = [item('a'), item('m', { masteryLevel: 3, nextReviewDate: '2027-01-01T00:00:00.000Z' }), item('n', { nextReviewDate: '2026-12-11T00:00:00.000Z' }), item('o', { nextReviewDate: '2026-12-12T00:00:00.000Z' })];
    expect(pickGameItems(xs, NOW).map((x) => x.id)).toEqual(['ri|a', 'ri|n', 'ri|o']);
  });

  it('집중 공략 = 핵심 표현이 있고 많이 틀린 문장 · 보스전 = 핵심 표현이 서로 다른 2~3개', () => {
    const xs = [item('a', { wrongCount: 9 }), item('b', { wrongCount: 3, coreChunk: 'are you up for' }), item('c', { coreChunk: 'could use' }), item('d', { coreChunk: 'Could use' }), item('e', { coreChunk: 'no big deal' })];
    const f = focusOf(xs)!;
    expect(f.id).toBe('ri|b');
    expect(bossOf(xs, f).map((x) => x.id)).toEqual(['ri|b', 'ri|a', 'ri|c']);
  });
});

describe('AI 재료 요청·검사', () => {
  const xs = [item('a', { sentence: 'Are you up for a movie tonight?', coreChunk: 'Are you up for ~?', wrongCount: 3 }), item('b', { sentence: 'I could use a little break.', coreChunk: '' })];
  const req = buildGameRequest(xs, xs[0], xs);

  it('요청: ref는 짧게(i1…), 문장 id를 보내지 않음', () => {
    expect(req).toMatchObject({ task: 'game', focusRef: 'i1', bossRefs: ['i1', 'i2'], promptVersion: 'gm1' });
    expect(req.items[1]).toEqual({ ref: 'i2', en: 'I could use a little break.', ko: '뜻 b', chunk: '' });
    expect(JSON.stringify(req)).not.toContain('ri|');
  });

  it('검사: 영어 섞인 상황은 뜻으로 · 문장에 없는 AI Chunk는 버림 · 미션 최대 3개 · 첫마디 표현은 저장된 핵심 표현으로', () => {
    const text = JSON.stringify({
      items: [
        { ref: 'i1', chunk: 'whatever', situation_kr: '친구한테 오늘 밤 영화 보자고 가볍게 찔러볼 때' },
        { ref: 'i2', chunk: 'could use', situation_kr: '지쳐서 break가 필요할 때' },
        { ref: 'zz', chunk: 'x', situation_kr: '없는 문장' },
      ],
      slot_missions: { ref: 'i1', chunk: 'Are you up for ~?', missions: [{ ko: '볼링 칠래?', answer_en: 'Are you up for bowling?' }, { ko: 'bad', answer_en: 'x' }, { ko: '산책할래?', answer_en: 'Are you up for a walk?' }, { ko: '피자?', answer_en: 'Are you up for pizza?' }, { ko: '넷째', answer_en: 'Are you up for more?' }] },
      ai_opener: { en: 'Long week, huh? Got any plans?', ko: '긴 한 주였지? 계획 있어?', target_chunks: ['made up'] },
    });
    const p = parseGamePack(text, xs, xs[0], xs);
    expect(p.ai).toBe(true);
    expect(p.situations['ri|a']).toEqual({ text: '친구한테 오늘 밤 영화 보자고 가볍게 찔러볼 때', fromAi: true });
    expect(p.situations['ri|b']).toEqual({ text: '뜻 b', fromAi: false });
    expect(p.chunks).toEqual({ 'ri|a': 'Are you up for ~?', 'ri|b': 'could use' });
    expect(p.slot!.missions.map((m) => m.ko)).toEqual(['볼링 칠래?', '산책할래?', '피자?']);
    expect(p.opener).toEqual({ en: 'Long week, huh? Got any plans?', ko: '긴 한 주였지? 계획 있어?', targets: ['Are you up for ~?', 'could use'] });
  });

  it('깨진 결과·AI 없음: 뜻으로 상황 · 미션 없음 · 첫마디는 앱 기본 질문(local) · 핵심 표현이 없으면 앱이 고름', () => {
    expect(parseGamePack('{oops', xs, xs[0], xs)).toEqual(fallbackPack(xs, xs));
    const p = fallbackPack(xs, xs);
    expect(p).toMatchObject({ ai: false, slot: null, situations: { 'ri|a': { text: '뜻 a', fromAi: false } } });
    expect(p.chunks).toEqual({ 'ri|a': 'Are you up for ~?', 'ri|b': 'could use' });
    expect(p.guessed).toEqual(['ri|b']);
    expect(p.opener).toMatchObject({ local: true, targets: ['Are you up for ~?', 'could use'] });
    expect(LOCAL_OPENERS.map((o) => o.en)).toContain(p.opener!.en);
    // 같은 문장 묶음이면 같은 질문
    expect(fallbackPack(xs, xs).opener!.en).toBe(p.opener!.en);
  });

  it('AI 결과에 첫마디가 없으면 앱 기본 질문 · AI가 고른 Chunk가 문장에 없으면 앱이 고른 것', () => {
    const q = [item('a', { sentence: 'I was wondering if you could help me.', coreChunk: '' }), item('b', { sentence: 'Honestly the movie last night was way too long for me.', coreChunk: '' })];
    const p = parseGamePack(JSON.stringify({ items: [{ ref: 'i1', chunk: 'nope', situation_kr: '부탁할 때' }], slot_missions: { missions: [] } }), q, q[0], q);
    expect(p.ai).toBe(true);
    expect(p.chunks).toEqual({ 'ri|a': 'I was wondering if', 'ri|b': 'Honestly the movie last night ~' });
    expect(p.guessed).toEqual(['ri|a', 'ri|b']);
    expect(p.slot).toBeNull();
    expect(p.opener).toMatchObject({ local: true, targets: ['I was wondering if', 'Honestly the movie last night ~'] });
  });

  it('guessChunk: 자주 쓰는 회화 덩어리 → 짧은 문장은 전체 → 긴 문장은 앞 5단어 ~', () => {
    expect(guessChunk("How about grabbing lunch tomorrow?")).toBe('How about');
    expect(guessChunk("I'm looking forward to the trip.")).toBe("I'm looking forward to");
    expect(guessChunk('We ran out of milk again.')).toBe('ran out of');
    expect(guessChunk('I could really use a cup of coffee right now.')).toBe('could really use');
    expect(guessChunk('That sounds great!')).toBe('That sounds great');
    expect(guessChunk('Honestly the movie last night was way too long for me.')).toBe('Honestly the movie last night ~');
    expect(guessChunk('  ')).toBe('');
  });
});

describe('표현을 썼는지 (앱에서 바로 표시)', () => {
  it.each([
    ['Are you up for bowling tonight?', 'Are you up for ~?', true],
    ["I'm up for it!", 'be up for', true],
    ['Is she up for a walk?', 'Are you up for ~?', true],
    ['Are you free tonight?', 'Are you up for ~?', false],
    ['We could really use some coffee.', 'could use', true],
    ['I ran out of milk.', 'run out of', true],
    ['I am running late.', 'be running late', true],
    ['Let me figure it out.', 'figure out', true],
    ['Thanks a lot.', 'could use', false],
    ['anything', '~', false],
  ])('%s / %s → %s', (answer, chunk, expected) => {
    expect(usesChunk(answer, chunk)).toBe(expected);
  });
});

describe('R1 문장 빈칸 · 채점 · 평가', () => {
  it('빈칸 70% 이상, 핵심 표현 단어는 항상', () => {
    const s = 'Are you up for a movie tonight?';
    const b = sentenceBlanks(s, 'up for');
    expect(b.size).toBeGreaterThanOrEqual(Math.ceil(7 * 0.7));
    expect(b.has(2) && b.has(3)).toBe(true);
    expect(sentenceBlanks(s, 'up for')).toEqual(b);
  });

  it('채점 요청·결과 검사', () => {
    const body = buildSlotCheck('Are you up for ~?', [{ ko: '볼링?', answerEn: 'x' }, { ko: '산책?', answerEn: 'y' }], ['  Are you  up for bowling? ']);
    expect(body).toMatchObject({ mode: 'slot', answers: [{ ko: '볼링?', answer: 'Are you up for bowling?' }, { ko: '산책?', answer: '' }] });
    expect(parseSlotCheck(JSON.stringify({ results: [{ ok: true, corrected: 'a', noteKo: '좋아요' }, { ok: 'yes', corrected: 'b', noteKo: '' }] }), 2)).toEqual([{ ok: true, corrected: 'a', noteKo: '좋아요' }, { ok: false, corrected: 'b', noteKo: '' }]);
    expect(parseSlotCheck(JSON.stringify({ results: [] }), 2)).toBeNull();
    const boss = buildBossCheck({ en: 'Hi?', ko: '안녕?', targets: ['could use', 'up for'] }, 'I could use a nap');
    expect(boss).toMatchObject({ mode: 'boss', chunks: ['could use', 'up for'] });
    expect(parseBossCheck(JSON.stringify({ pass: true, used_chunks: ['Could use', 'other'], natural: 'weird', corrected: 'c', feedbackKo: '좋아요', reply_en: 'Nice!' }), ['could use', 'up for'])).toEqual({ pass: true, used: ['could use'], natural: 'ok', corrected: 'c', feedbackKo: '좋아요', replyEn: 'Nice!' });
    expect(parseBossCheck('{"pass":"y"}', [])).toBeNull();
  });

  it('평가: 보스전 통과 → easy · 모두 통과 easy · 모두 실패 wrong · 섞임 hard · 안 함 null', () => {
    expect(ratingOf({ r2: false, r4: true })).toBe('easy');
    expect(ratingOf({ r1: true, r2: true })).toBe('easy');
    expect(ratingOf({ r2: false, r3: false })).toBe('wrong');
    expect(ratingOf({ r2: true, r3: false })).toBe('hard');
    expect(ratingOf({})).toBeNull();
  });
});
