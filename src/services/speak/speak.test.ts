import { describe, expect, it } from 'vitest';
import { applySpeak, buildMine, buildSpeakCards, buildTwists, cardsOfLines, chunkSpan, isSpeakDue, usedChunk, type SpeakCard, type SpeakStat } from './speak';

const NOW = new Date('2026-12-26T10:00:00');
const card = (key: string, extra: Partial<SpeakCard> = {}): SpeakCard => ({
  key,
  chunk: key,
  chunkKo: `${key} 뜻`,
  promptKo: `${key} 한국어`,
  answerEn: `I ${key} today.`,
  due: false,
  dialogueId: 'd1',
  ...extra,
});
const days = (a: string, b: Date) => Math.round((new Date(a).getTime() - b.getTime()) / 86400000);

describe('applySpeak — 말하기 간격 반복', () => {
  it('바로 나옴이 이어지면 1·3·7·14·30일, 그 뒤로는 30일', () => {
    let s: SpeakStat | undefined;
    const got: number[] = [];
    for (let i = 0; i < 6; i++) {
      s = applySpeak(s, card('drift off'), 'fast', NOW);
      got.push(days(s.nextAt, NOW));
    }
    expect(got).toEqual([1, 3, 7, 14, 30, 30]);
    expect(s!.fast).toBe(6);
  });
  it('버벅임은 칸 그대로 내일, 못 함은 처음부터 내일', () => {
    let s = applySpeak(undefined, card('a'), 'fast', NOW);
    s = applySpeak(s, card('a'), 'fast', NOW);
    expect(s.level).toBe(2);
    const slow = applySpeak(s, card('a'), 'slow', NOW);
    expect([slow.level, days(slow.nextAt, NOW), slow.slow]).toEqual([2, 1, 1]);
    const fail = applySpeak(slow, card('a'), 'fail', NOW);
    expect([fail.level, days(fail.nextAt, NOW), fail.fail]).toEqual([0, 1, 1]);
    expect(fail.promptKo).toBe('a 한국어');
  });
  it('기한: 오늘 안이면 다시 낼 때', () => {
    expect(isSpeakDue({ nextAt: new Date('2026-12-26T23:00:00').toISOString() }, NOW)).toBe(true);
    expect(isSpeakDue({ nextAt: new Date('2026-12-27T08:00:00').toISOString() }, NOW)).toBe(false);
  });
});

describe('buildSpeakCards — 오늘 말할 카드', () => {
  it('기한이 된 표현 먼저 (오늘 대화문에 있으면 그 문제로), 그다음 처음 보는 표현, 기한 전 표현은 마지막', () => {
    const fresh = [card('a'), card('b'), card('c')];
    const old = (key: string, nextAt: string): SpeakStat => ({ ...applySpeak(undefined, card(key, { promptKo: '지난번 문제' }), 'fast', NOW), nextAt });
    const stats = { b: old('b', '2026-12-25T00:00:00.000Z'), z: old('z', '2026-12-24T00:00:00.000Z'), c: old('c', '2027-01-05T00:00:00.000Z') };
    const out = buildSpeakCards(fresh, stats, NOW, 4);
    expect(out.map((c) => c.key)).toEqual(['z', 'b', 'a', 'c']);
    expect(out[0]).toMatchObject({ due: true, promptKo: '지난번 문제', dialogueId: null });
    expect(out[1]).toMatchObject({ due: true, promptKo: 'b 한국어', dialogueId: 'd1' });
    expect(out[3].due).toBe(false);
  });
  it('같은 표현은 한 장 · 최대 장수', () => {
    expect(buildSpeakCards([card('a'), card('a'), card('b')], {}, NOW, 6).map((c) => c.key)).toEqual(['a', 'b']);
    expect(buildSpeakCards([card('a'), card('b'), card('c')], {}, NOW, 2)).toHaveLength(2);
  });
});

describe('바꿔 말하기 · 내 얘기로 대답', () => {
  it('바꿔 말하기는 덜 막힌 표현부터 최대 3개, 문장 통째 카드는 빼고, 미션은 서로 다름', () => {
    const cards = [card('a'), card('b'), card('c'), card('d'), card('w', { whole: true })];
    const t = buildTwists(cards, { a: 'fail', b: 'fast', c: 'slow', w: 'fast' }, () => 0);
    expect(t.map((x) => x.card.key)).toEqual(['b', 'c', 'd']);
    expect(new Set(t.map((x) => x.mission.example.pattern)).size).toBe(3);
  });
  it('내 얘기로 대답은 질문 2개 · 질문마다 표현 2개 · 표현이 없으면 빈 목록', () => {
    const m = buildMine([card('a'), card('b'), card('c')], 0);
    expect(m).toHaveLength(2);
    expect(m[0].use.map((c) => c.key)).toEqual(['a', 'b']);
    expect(m[0].question.en).not.toBe(m[1].question.en);
    expect(buildMine([card('w', { whole: true })])).toEqual([]);
    expect(buildMine([card('a')], 0)[0].use).toHaveLength(1);
  });
});

describe('usedChunk — 말한 내용에 표현을 썼는지 (참고용)', () => {
  it('대소문자·문장부호 무시, 바뀌는 자리(~, sb) 무시, 동사 모양 조금 달라도 OK', () => {
    expect(usedChunk('Yesterday I drifted off on the sofa', 'drift off')).toBe(true);
    expect(usedChunk("I'm staying up late studying", 'stay up late + ~ing')).toBe(true);
    expect(usedChunk('can you give me a hand', 'give sb a hand')).toBe(true);
    expect(usedChunk('I fell asleep', 'drift off')).toBe(false);
    expect(usedChunk('off I drift', 'drift off')).toBe(false);
    expect(usedChunk('', 'drift off')).toBe(false);
  });
});

describe('chunkSpan — 정답 속 표현 강조 위치', () => {
  it('표현 위치 · 동사 변화 포함 · 못 찾으면 null', () => {
    const a = 'Do you want to grab a bite later?';
    expect(a.slice(...Object.values(chunkSpan(a, 'grab a bite')!))).toBe('grab a bite');
    const b = 'Hey, sorry! I was running a bit behind today.';
    expect(b.slice(...Object.values(chunkSpan(b, 'running behind')!))).toBe('running a bit behind');
    expect(chunkSpan('Nothing here.', 'drift off')).toBeNull();
  });
});

describe('cardsOfLines — Chunk 정보가 없는 예전 대화문', () => {
  const d = {
    id: 'v1',
    lines: [
      { id: 'l1', speaker: 'A', korean: '이따 간단히 뭐 좀 먹을래?', segments: [{ kind: 'key' as const, text: 'Do you want to grab a bite later?', keySentenceId: 's1' }] },
      { id: 'l2', speaker: 'B', korean: '좋아!', segments: [{ kind: 'text' as const, text: 'Sure!' }] },
    ],
  } as never;
  it('핵심 문장의 표현이 있으면 그 표현으로, 없으면 문장 통째(whole) — 표현 카드 먼저', () => {
    const out = cardsOfLines(d, (id) => (id === 's1' ? [{ text: 'grab a bite', meaningKo: '간단히 먹다' }] : []));
    expect(out.map((c) => [c.chunk, c.chunkKo, !!c.whole])).toEqual([
      ['grab a bite', '간단히 먹다', false],
      ['Sure', '', true],
    ]);
  });
});
