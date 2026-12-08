import type { Dialogue, DialogueLine } from '@/types/models';
import type { BookmarkItem } from '@/repositories/bookmarkStore';
import type { PracticeQuestion } from '@/services/mistakes/practice';
import { toDateKey } from '@/utils/date';

/**
 * 오늘의 아웃풋 복습 방식 — 날마다 셋 중 하나를 무작위로 (모든 기기에서 같은 날엔 같은 방식)
 * - roleplay  : 역할극 — 북마크 문장이 나온 대화문에서 내 역할을 맡아, 상대 대사 다음에 내 대사를 말하거나 쓴다
 * - mysentence: 내 문장 만들기 — 북마크 표현을 넣어 내 이야기를 한 문장 쓴다 (원하면 Gemini가 자연스러운지 봐 줌)
 * - mixed     : 섞어 풀기 — 북마크·틀린 표현·핵심 표현을 섞어 5~10문제 영작
 * 3일마다 세 방식이 한 번씩 나오도록 섞는다 (같은 방식만 계속 나오지 않게).
 */

export type OutputMode = 'roleplay' | 'mysentence' | 'mixed';
export const OUTPUT_MODES: OutputMode[] = ['roleplay', 'mysentence', 'mixed'];

export const MODE_INFO: Record<OutputMode, { icon: string; label: string; desc: string }> = {
  roleplay: { icon: '🎭', label: '역할극', desc: '대화문에서 내 역할을 맡아요. 상대 대사가 나오면 내 차례 대사를 말하거나 써요.' },
  mysentence: { icon: '✍️', label: '내 문장 만들기', desc: '저장한 표현을 넣어 내 이야기를 한 문장 써요. 원하면 Gemini가 자연스러운지 봐 줘요.' },
  mixed: { icon: '🔀', label: '섞어 풀기', desc: '북마크·틀린 표현·핵심 표현을 섞어 5~10문제를 영작해요.' },
};

function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

export function shuffled<T>(xs: T[], seed: string): T[] {
  const r = seeded(seed);
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 그 날(기기 시간 기준 날짜)의 방식 */
export function modeOfDay(date: Date = new Date()): OutputMode {
  const [y, m, d] = toDateKey(date).split('-').map(Number);
  const day = Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
  const block = Math.floor(day / 3);
  return shuffled(OUTPUT_MODES, `mode|${block}`)[((day % 3) + 3) % 3];
}

// ─────────────────────────────────────────────
// 역할극
// ─────────────────────────────────────────────

export interface RoleplayScene {
  /** 내 차례 바로 앞의 상대 대사 (없으면 대화 첫 줄 — 내가 먼저 말함) */
  partner: DialogueLine | null;
  /** 내 대사 (북마크한 줄) */
  mine: DialogueLine;
  /** 내 대사 다음 상대의 대답 (정답 확인 뒤 보여 줌) */
  reply: DialogueLine | null;
  title: string;
}

export function roleplayScene(d: Dialogue | undefined, item: Pick<BookmarkItem, 'lineIds'>): RoleplayScene | null {
  if (!d || !item.lineIds.length) return null;
  const lines = [...d.lines].sort((a, b) => a.order - b.order);
  const i = lines.findIndex((l) => l.id === item.lineIds[0]);
  if (i < 0) return null;
  const mine = lines[i];
  const last = lines.findIndex((l) => l.id === item.lineIds[item.lineIds.length - 1]);
  let p = i - 1;
  while (p >= 0 && lines[p].speaker === mine.speaker) p--;
  const after = lines.slice(Math.max(i, last) + 1).find((l) => l.speaker !== mine.speaker) ?? null;
  return { partner: p >= 0 ? lines[p] : null, mine, reply: after, title: d.title };
}

// ─────────────────────────────────────────────
// 섞어 풀기
// ─────────────────────────────────────────────

export type MixedItem = { kind: 'bookmark'; id: string } | { kind: 'practice'; q: PracticeQuestion; from: 'mistake' | 'chunk' };

export const MIXED_MIN = 5;
export const MIXED_MAX = 10;

/**
 * 오늘 복습할 북마크(최대 5) + 틀린 표현(최대 3) + 핵심 표현으로 8문제 → 모자라면 있는 것으로 5문제 이상 채우고 최대 10문제.
 * 같은 날엔 같은 순서.
 */
export function buildMixedSet(input: { dueBookmarks: BookmarkItem[]; mistakeQs: PracticeQuestion[]; chunkQs: PracticeQuestion[]; date?: Date }): MixedItem[] {
  const seed = toDateKey(input.date ?? new Date());
  const bms: MixedItem[] = input.dueBookmarks.map((b) => ({ kind: 'bookmark', id: b.id }));
  const mis: MixedItem[] = input.mistakeQs.map((q) => ({ kind: 'practice', q, from: 'mistake' }));
  const chs: MixedItem[] = input.chunkQs.map((q) => ({ kind: 'practice', q, from: 'chunk' }));
  const take = [bms.splice(0, 5), mis.splice(0, 3)].flat();
  const goal = 8;
  take.push(...chs.splice(0, Math.max(0, goal - take.length)));
  // 모자라면 남은 것에서 (북마크 → 틀린 표현 → 핵심 표현) 채운다
  for (const pool of [bms, mis, chs]) while (take.length < MIXED_MIN && pool.length) take.push(pool.shift()!);
  // 오늘 복습할 북마크가 더 있으면 최대 10문제까지
  while (take.length < MIXED_MAX && bms.length) take.push(bms.shift()!);
  const seen = new Set<string>();
  const uniq = take.filter((x) => {
    const k = x.kind === 'bookmark' ? x.id : `q|${x.q.answerEn.toLowerCase()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return shuffled(uniq, `mixed|${seed}`).slice(0, MIXED_MAX);
}
