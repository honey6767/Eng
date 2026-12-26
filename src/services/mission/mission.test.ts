import { describe, expect, it } from 'vitest';
import { MISSIONS, missionLabel, randomMission, randomSituation, SITUATIONS } from './mission';

describe('바꿔 말하기 미션 (한 번에 1개)', () => {
  it('미션 5가지 — 청크 뒤에 덧붙이기만 (시제·어순 변형 없음)', () => {
    expect(MISSIONS.map((m) => m.label)).toEqual(['because 붙여서', 'but 붙여서', 'so 붙여서', 'when 붙여서', '내 얘기로 이어 말하기']);
    expect(MISSIONS.map((m) => m.hint)).toEqual(['이유 말하기', '반전 말하기', '결과 말하기', '상황 말하기', '한 문장 더']);
    expect(MISSIONS.some((m) => /과거|부정|의문/.test(m.label))).toBe(false);
    expect(missionLabel('when')).toBe('when 붙여서');
  });
  it('↻ 다른 미션: 피할 것은 피하고, 다 피하면 아무거나', () => {
    for (let k = 0; k < 30; k++) {
      const a = randomMission();
      expect(randomMission(Math.random, [a])).not.toBe(a);
    }
    expect(MISSIONS.map((m) => m.kind)).toContain(randomMission(Math.random, MISSIONS.map((m) => m.kind)));
  });
});

describe('상황극 태그', () => {
  it('목록에서 · 직전과 다름', () => {
    expect(SITUATIONS).toContain('친한 친구에게 카톡 보내듯이');
    for (const s of SITUATIONS) expect(randomSituation(Math.random, s)).not.toBe(s);
  });
});
