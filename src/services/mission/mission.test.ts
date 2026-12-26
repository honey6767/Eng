import { describe, expect, it } from 'vitest';
import { COMBOS, FORMS, formLabel, LINKS, MISSION_EXAMPLES, parseMarks, PATTERNS, plainOf, randomMission, randomSituation, SITUATIONS, TENSES } from './mission';

describe('3단 미션 데이터', () => {
  it('필수 패턴 11종마다 예문 3개, 연결고리 5종·문장 조합 3종이 모두 쓰임', () => {
    expect(PATTERNS.map((p) => p.id)).toEqual(['want to', 'like to', 'need to', 'have to', 'used to', 'try to', 'be going to', 'be able to', 'be ~ing', 'be supposed to', 'be used to']);
    for (const p of PATTERNS) expect(MISSION_EXAMPLES.filter((e) => e.pattern === p.id)).toHaveLength(3);
    expect(new Set(MISSION_EXAMPLES.map((e) => e.link))).toEqual(new Set(LINKS));
    expect(new Set(MISSION_EXAMPLES.map((e) => e.combo))).toEqual(new Set(COMBOS));
    expect(new Set(MISSION_EXAMPLES.map((e) => e.id)).size).toBe(MISSION_EXAMPLES.length);
  });
  it('예문마다 뼈대 {…} · 바꿔 끼울 [ ] · 한국어가 있고, 그 연결고리 단어가 뼈대에 들어 있음', () => {
    for (const e of MISSION_EXAMPLES) {
      const parts = parseMarks(e.en);
      const fixed = parts.filter((p) => p.kind === 'fixed').map((p) => p.text.toLowerCase());
      expect(parts.some((p) => p.kind === 'slot'), e.id).toBe(true);
      expect(e.ko.trim().length, e.id).toBeGreaterThan(3);
      expect(fixed.some((f) => e.link.split(/\s*[/,]\s*/).includes(f)), `${e.id} ${e.link}`).toBe(true);
      expect(plainOf(e.en)).not.toMatch(/[{}[\]]/);
      if (e.combo === '의문문 + 평서문') expect(plainOf(e.en).endsWith('?'), e.id).toBe(true);
      if (e.combo === '평서문 + 부정문') expect(plainOf(e.en), e.id).toMatch(/n't|not/);
    }
  });
  it('표기 파싱: {뼈대} [자리] 일반 글', () => {
    expect(parseMarks('I {needed to} [take a break] {because} [I was so tired].')).toEqual([
      { kind: 'text', text: 'I ' },
      { kind: 'fixed', text: 'needed to' },
      { kind: 'text', text: ' ' },
      { kind: 'slot', text: 'take a break' },
      { kind: 'text', text: ' ' },
      { kind: 'fixed', text: 'because' },
      { kind: 'text', text: ' ' },
      { kind: 'slot', text: 'I was so tired' },
      { kind: 'text', text: '.' },
    ]);
    expect(plainOf("I {was} [watch]{ing} [TV] {when} [you called].")).toBe('I was watching TV when you called.');
  });
});

describe('랜덤 조합', () => {
  it('시제·형태 / 패턴 / 연결고리 — 육하원칙이면 의문사 하나', () => {
    let i = 0;
    const seq = [0.99, 0.99, 0.5, 0.1];
    const m = randomMission(() => seq[i++ % seq.length]);
    expect(TENSES).toContain(m.tense);
    expect(m.form).toBe(FORMS[3]);
    expect(m.wh).toBe('who');
    expect(formLabel(m)).toBe(`${m.tense} · 육하원칙 의문문(who)`);
    expect(randomMission(() => 0).wh).toBeNull();
  });
  it('↻ 다른 조합: 직전 예문·패턴은 피함', () => {
    for (let k = 0; k < 30; k++) {
      const a = randomMission();
      const b = randomMission(Math.random, { exampleId: a.example.id, patterns: [a.example.pattern] });
      expect(b.example.pattern).not.toBe(a.example.pattern);
    }
  });
  it('상황극 태그는 목록에서 · 직전과 다름', () => {
    expect(SITUATIONS).toContain('친한 친구에게 카톡 보내듯이');
    for (const s of SITUATIONS) expect(randomSituation(Math.random, s)).not.toBe(s);
  });
});
