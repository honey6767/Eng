/**
 * 바로 말하기 ② 바꿔 말하기 미션 · 오늘의 수다 상황극 태그 (순수 함수 · AI 없음 · 고정 데이터)
 * 한 번에 미션 1개만 — 청크 덩어리는 그대로 두고, 뒤에 내 얘기를 덧붙인다.
 * (시제·어순을 바꾸는 미션은 고정 청크를 어색하게 만들어서 넣지 않음)
 */

export type MissionKind = 'because' | 'but' | 'so' | 'when' | 'mine';
export const MISSIONS: { kind: MissionKind; label: string; hint: string }[] = [
  { kind: 'because', label: 'because 붙여서', hint: '이유 말하기' },
  { kind: 'but', label: 'but 붙여서', hint: '반전 말하기' },
  { kind: 'so', label: 'so 붙여서', hint: '결과 말하기' },
  { kind: 'when', label: 'when 붙여서', hint: '상황 말하기' },
  { kind: 'mine', label: '내 얘기로 이어 말하기', hint: '한 문장 더' },
];

type Rand = () => number;
const pick = <T,>(xs: readonly T[], rand: Rand): T => xs[Math.min(xs.length - 1, Math.floor(rand() * xs.length))];

/** 미션 1개 (avoid에 든 것은 피함 — ↻ 다른 미션 · 표현마다 다른 미션) */
export function randomMission(rand: Rand = Math.random, avoid: MissionKind[] = []): MissionKind {
  const pool = MISSIONS.filter((m) => !avoid.includes(m.kind));
  return pick(pool.length ? pool : MISSIONS, rand).kind;
}

export const missionLabel = (kind: MissionKind) => MISSIONS.find((m) => m.kind === kind)?.label ?? '';
export const missionHint = (kind: MissionKind) => MISSIONS.find((m) => m.kind === kind)?.hint ?? '';

/** 한 줄 상황극 태그 (오늘의 수다) */
export const SITUATIONS = ['친한 친구에게 카톡 보내듯이', '어제 있었던 일 하소연하듯이', '카페에서 수다 떨듯이', '궁금해서 먼저 물어보듯이', '퇴근길에 혼잣말하듯이', '오랜만에 만난 친구에게 근황 말하듯이'] as const;

export const randomSituation = (rand: Rand = Math.random, not?: string) => pick(SITUATIONS.filter((s) => s !== not), rand);
