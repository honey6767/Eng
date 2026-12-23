import { normKey, type MistakeItem } from '@/repositories/mistakeStore';
import type { BookmarkItem } from '@/repositories/bookmarkStore';
import type { MyChunk, PoolUsage } from '@/repositories/poolStore';
import type { Dialogue, Expression } from '@/types/models';
import { seeded } from '@/services/drill/drill';
import { chunkForms } from '@/services/notesDialogue/notesDialogue';
import { toDateKey } from '@/utils/date';

/**
 * 내 표현 풀 (순수 함수)
 * ① 내 청크 ② 북마크한 문장·☆ 즐겨찾기 표현 ③ 틀린 표현 → 같은 표현은 하나로 → 덜 쓴 표현부터 골고루 고르기
 */

export type PoolSource = 'mine' | 'bookmark' | 'wrong';
export const POOL_SOURCE_LABEL: Record<PoolSource, string> = { mine: '내 청크', bookmark: '북마크', wrong: '틀린 표현' };
export const POOL_SOURCES: PoolSource[] = ['mine', 'bookmark', 'wrong'];
export const POOL_PICK_MIN = 2;
export const POOL_PICK_MAX = 4;
export const POOL_PICK_DEFAULT = 3;
/** 북마크 문장이 이보다 길면 풀에 넣지 않는다 (대화문 한 줄에 녹이기 어려움) */
export const POOL_TEXT_MAX = 160;

export interface PoolEntry {
  /** 비교 키 (normKey) */
  key: string;
  text: string;
  ko: string;
  /** 이 표현이 있는 곳 (먼저 나온 순: 내 청크 → 북마크 → 틀린 표현) */
  sources: PoolSource[];
  count: number;
  lastUsedAt: string | null;
  /** 가장 먼저 모은 때 (같은 조건이면 먼저 모은 표현부터) */
  addedAt: string;
}

export interface PoolInput {
  mine: MyChunk[];
  bookmarks: BookmarkItem[];
  favorites: Pick<Expression, 'text' | 'meaningKo' | 'createdAt' | 'isFavorite'>[];
  mistakes: MistakeItem[];
  usage: Record<string, PoolUsage>;
}

export function buildPool(input: PoolInput): PoolEntry[] {
  const map = new Map<string, PoolEntry>();
  const add = (text: string, ko: string, source: PoolSource, at: string) => {
    const t = text.replace(/\s+/g, ' ').trim();
    const key = normKey(t);
    if (!key || t.length > POOL_TEXT_MAX) return;
    const cur = map.get(key);
    if (cur) {
      if (!cur.sources.includes(source)) cur.sources.push(source);
      if (!cur.ko && ko) cur.ko = ko;
      if (at && at < cur.addedAt) cur.addedAt = at;
      return;
    }
    const u = input.usage[key];
    map.set(key, { key, text: t, ko: ko.trim(), sources: [source], count: u?.count ?? 0, lastUsedAt: u?.lastUsedAt ?? null, addedAt: at || '' });
  };
  for (const c of input.mine) if (!c.removedAt) add(c.en, c.ko, 'mine', c.createdAt);
  for (const b of input.bookmarks) if (!b.removedAt && !b.autoFromMistake) add(b.text, b.meaningKo ?? '', 'bookmark', b.createdAt);
  for (const f of input.favorites) if (f.isFavorite) add(f.text, f.meaningKo, 'bookmark', f.createdAt);
  for (const m of input.mistakes) if (!m.removedAt && m.kind !== 'line') add(m.text, m.meaningKo, 'wrong', m.createdAt);
  return [...map.values()];
}

/** 고르는 순서: 덜 쓴 표현 → (같으면) 오래전에 쓴 표현 → 먼저 모은 표현 */
const byTurn = (a: PoolEntry, b: PoolEntry) => a.count - b.count || (a.lastUsedAt ?? '').localeCompare(b.lastUsedAt ?? '') || a.addedAt.localeCompare(b.addedAt) || a.key.localeCompare(b.key);

/**
 * 다음 n개 — 아직 안 쓴 표현부터, 다 쓰면 가장 오래전에 쓴 표현부터(다음 바퀴).
 * 같은 바퀴 안에서는 세 출처를 번갈아 고른다 (내 청크 → 북마크 → 틀린 표현). seed가 다르면 같은 바퀴 안 순서만 섞인다.
 */
export function pickNext(pool: PoolEntry[], n: number, seed = ''): PoolEntry[] {
  const want = Math.max(0, Math.min(n, pool.length));
  if (!want) return [];
  const rnd = seeded(seed || 'pool');
  const out: PoolEntry[] = [];
  const left = [...pool].sort(byTurn);
  while (out.length < want) {
    // 지금 바퀴(가장 적게 쓴 횟수)
    const round = left[0].count;
    let tier = left.filter((e) => e.count === round);
    if (seed && round === 0) {
      // 안 쓴 표현끼리는 씨앗으로 섞는다 (누를 때마다 다른 조합)
      tier = tier.map((e) => ({ e, r: rnd() })).sort((a, b) => a.r - b.r).map((x) => x.e);
    }
    const queues = POOL_SOURCES.map((s) => tier.filter((e) => e.sources[0] === s));
    while (out.length < want && queues.some((q) => q.length)) {
      for (const q of queues) {
        if (out.length >= want) break;
        const e = q.shift();
        if (e) out.push(e);
      }
    }
    for (const e of tier) left.splice(left.indexOf(e), 1);
  }
  return out;
}

/** 바퀴 정보 — 몇 바퀴째인지, 이번 바퀴에 남은 표현 수 */
export function poolRound(pool: PoolEntry[]): { round: number; left: number; total: number } {
  if (!pool.length) return { round: 1, left: 0, total: 0 };
  const min = Math.min(...pool.map((e) => e.count));
  return { round: min + 1, left: pool.filter((e) => e.count === min).length, total: pool.length };
}

/** 표현 모음 → 대화문(notesdlg)에 보낼 메모 — 고른 표현을 모두 넣어 달라고 적는다 */
export function buildPoolNotes(picked: Pick<PoolEntry, 'text' | 'ko'>[]): string {
  return [
    `아래 ${picked.length}개 표현을 하나도 빠짐없이 모두 핵심 Chunk로 고르고, 모두 대화문에 자연스럽게 넣어 주세요. 다른 표현은 고르지 않습니다. 뜻이 (?)인 표현은 알맞은 한국어 뜻을 적습니다.`,
    ...picked.map((p) => `- ${p.text.replace(/[()（）]/g, ' ').replace(/\s+/g, ' ').trim()} (${p.ko.replace(/[()（）]/g, ' ').trim() || '?'})`),
  ].join('\n');
}

const loose = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[‘’‛′]/g, "'");

/** 대화문에 실제로 들어간 표현만 (핵심 Chunk로 잡혔거나 대사에 기본형이 나온 것) */
export function usedInDialogue(d: Pick<Dialogue, 'chunkUsages' | 'lines'>, picked: Pick<PoolEntry, 'key' | 'text'>[]): string[] {
  const said = loose(d.lines.map((l) => l.segments.map((s) => s.text).join(' ')).join('\n'));
  const chunkKeys = new Set((d.chunkUsages ?? []).map((u) => normKey(u.text)));
  return picked.filter((p) => chunkKeys.has(p.key) || chunkForms(p.text).some((f) => said.includes(loose(f)))).map((p) => p.key);
}

/** '1회 완료 · 12/20' 같은 짧은 표시 */
export function usageLabel(e: Pick<PoolEntry, 'count' | 'lastUsedAt'>): string {
  if (!e.count) return '아직 안 씀';
  return `${e.count}회 완료${e.lastUsedAt ? ` · ${toDateKey(e.lastUsedAt).slice(5).replace('-', '/')}` : ''}`;
}
