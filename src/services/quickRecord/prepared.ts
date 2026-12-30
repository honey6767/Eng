import { CHUNK_PRACTICE, type ChunkPracticeEntry } from '@/data/chunkPractice';
import type { PracticeItem } from './quickRecord';

/**
 * ✍️ 연습 모드 — 미리 준비한 예문 (AI 0회 · 바로 뜸)
 *
 * 순서: ① 고른 청크와 맞는 준비 예문(src/data/chunkPractice.ts) → ② 없으면 그 청크에 이미 저장된 예문(대화문 분석 때 받은 것)
 *       → ③ 고른 청크가 없거나 하나도 못 찾으면 날짜별로 바뀌는 일반 회화 예문 3개.
 * 두 청크를 고르면 번갈아 섞는다. 한 번에 3개씩 보여 주고 `준비된 예문 더 보기`로 나머지(AI 0회).
 */

export const PREPARED_PAGE = 3;

const PLACEHOLDER = new Set(['someone', 'something', 'somebody', 'sb', 'sth', "someone's", "one's", '~', '~ing', 'doing']);
/** 비교용 단어 — 소문자 · 따옴표 통일 · 문장부호·자리표시 빼기 · 아주 간단한 어미 정리(ed/ing/s) */
export function chunkWords(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9'~\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !PLACEHOLDER.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(ing|ed|s)$/, '') : w));
}
const contains = (hay: string[], needle: string[]) => {
  if (!needle.length || needle.length > hay.length) return false;
  for (let i = 0; i + needle.length <= hay.length; i++) if (needle.every((w, j) => hay[i + j] === w)) return true;
  return false;
};

/** 청크 → 준비 예문 항목. 같은 형태 > 한쪽이 다른 쪽을 품음(두 단어 이상) 순으로 */
export function findPrepared(chunk: string, data: ChunkPracticeEntry[] = CHUNK_PRACTICE): ChunkPracticeEntry | null {
  const w = chunkWords(chunk);
  if (!w.length) return null;
  const forms = (e: ChunkPracticeEntry) => [e.chunk, ...(e.aliases ?? [])].map(chunkWords);
  const same = data.find((e) => forms(e).some((f) => f.join(' ') === w.join(' ')));
  if (same) return same;
  return data.find((e) => forms(e).some((f) => (f.length >= 2 && contains(w, f)) || (w.length >= 2 && contains(f, w)))) ?? null;
}

const hash = (s: string) => {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
};

/** 고른 청크가 없을 때 — 날짜별로 바뀌는 일반 회화 예문 (서로 다른 청크 3개에서 하나씩) */
export function dailyGeneral(date: string, n = PREPARED_PAGE, data: ChunkPracticeEntry[] = CHUNK_PRACTICE): PracticeItem[] {
  const out: PracticeItem[] = [];
  const used = new Set<number>();
  let h = hash(date);
  while (out.length < Math.min(n, data.length)) {
    const i = h % data.length;
    h = hash(`${h}`);
    if (used.has(i)) continue;
    used.add(i);
    const e = data[i];
    out.push({ ...e.items[hash(`${date}|${i}`) % e.items.length], chunk: e.chunk });
  }
  return out;
}

export interface PreparedSet {
  items: PracticeItem[];
  /** 준비 예문도, 저장된 예문도 없는 청크 */
  missing: string[];
  /** 고른 청크 대신 일반 회화 예문을 보여 줌 */
  general: boolean;
}

/**
 * 연습 모드 첫 화면 예문 (AI 0회)
 * @param chunks 고른 청크 (0~2개). stored: 그 청크에 이미 저장된 예문 (대화문 분석 결과)
 */
export function preparedPractice(chunks: { en: string; stored?: { en: string; ko: string }[] }[], date: string, data: ChunkPracticeEntry[] = CHUNK_PRACTICE): PreparedSet {
  const lists: PracticeItem[][] = [];
  const missing: string[] = [];
  for (const c of chunks) {
    const e = findPrepared(c.en, data);
    const items = e ? e.items.map((it) => ({ ...it, chunk: c.en })) : (c.stored ?? []).filter((x) => x.en.trim() && x.ko.trim()).map((x) => ({ en: x.en.trim(), ko: x.ko.trim(), chunk: c.en }));
    if (items.length) lists.push(items);
    else missing.push(c.en);
  }
  // 두 청크면 번갈아 (1-1, 2-1, 1-2, 2-2 …) — 첫 3개 안에 두 표현이 다 나오게
  const items: PracticeItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; lists.some((l) => i < l.length); i++)
    for (const l of lists) {
      const it = l[i];
      if (it && !seen.has(it.en.toLowerCase())) {
        seen.add(it.en.toLowerCase());
        items.push(it);
      }
    }
  if (items.length) return { items, missing, general: false };
  return { items: dailyGeneral(date, PREPARED_PAGE, data), missing, general: true };
}
