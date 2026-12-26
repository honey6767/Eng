/**
 * 바로 말하기 ② 바꿔 말하기 미션 · 오늘의 수다 상황극 태그 (순수 함수 · AI 없음 · 고정 데이터)
 * 한 번에 미션 1개만 — 표현을 넣어 그 모양으로 바꿔 말해 본다.
 */

export type MissionKind = 'past' | 'negative' | 'question' | 'because' | 'when';
export const MISSIONS: { kind: MissionKind; label: string }[] = [
  { kind: 'past', label: '과거형으로' },
  { kind: 'negative', label: '부정문으로' },
  { kind: 'question', label: '의문문으로' },
  { kind: 'because', label: 'because 붙여서' },
  { kind: 'when', label: 'when 붙여서' },
];

type Rand = () => number;
const pick = <T,>(xs: readonly T[], rand: Rand): T => xs[Math.min(xs.length - 1, Math.floor(rand() * xs.length))];

/** 미션 1개 (avoid에 든 것은 피함 — ↻ 다른 미션 · 표현마다 다른 미션) */
export function randomMission(rand: Rand = Math.random, avoid: MissionKind[] = []): MissionKind {
  const pool = MISSIONS.filter((m) => !avoid.includes(m.kind));
  return pick(pool.length ? pool : MISSIONS, rand).kind;
}

export const missionLabel = (kind: MissionKind) => MISSIONS.find((m) => m.kind === kind)?.label ?? '';

/** 한 줄 상황극 태그 (오늘의 수다) */
export const SITUATIONS = ['친한 친구에게 카톡 보내듯이', '어제 있었던 일 하소연하듯이', '카페에서 수다 떨듯이', '궁금해서 먼저 물어보듯이', '퇴근길에 혼잣말하듯이', '오랜만에 만난 친구에게 근황 말하듯이'] as const;

export const randomSituation = (rand: Rand = Math.random, not?: string) => pick(SITUATIONS.filter((s) => s !== not), rand);
