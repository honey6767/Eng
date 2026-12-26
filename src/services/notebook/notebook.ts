import { normKey } from '@/repositories/mistakeStore';
import type { BookmarkItem } from '@/repositories/bookmarkStore';
import type { MyChunk } from '@/repositories/poolStore';
import type { DialogueChunkUsage, Expression } from '@/types/models';

/**
 * 표현 노트 정리 (순수 함수 · AI 없음)
 * - 🃏 한→영 뒤집기 카드: 내 청크 + 북마크 + ☆ 즐겨찾기 표현 (같은 표현은 하나로)
 * - 내가 모은 표현(내 청크 · 북마크)의 '비슷한 표현' 찾기 (예: I drift off ⊃ drift off)
 * - 사용한 Chunk ☆ 저장 형태 (배운 뼈대 우선 · 끝 문장부호 뺌)
 */

export type FlipSource = 'mine' | 'bookmark' | 'favorite';
export const FLIP_SOURCE_LABEL: Record<FlipSource, string> = { mine: '내 청크', bookmark: '북마크', favorite: '즐겨찾기' };

export interface FlipCard {
  id: string;
  en: string;
  ko: string;
  source: FlipSource;
  /** 앞면 뜻이 표현 자체의 뜻이 아니라 그 표현이 들어 있던 줄의 해석 */
  koIsLine: boolean;
  /** 저장된 원문 예문 (북마크: 저장한 그 줄) */
  example?: { en: string; ko?: string };
}

export interface FlipInput {
  mine: Pick<MyChunk, 'id' | 'en' | 'ko' | 'removedAt'>[];
  bookmarks: Pick<BookmarkItem, 'id' | 'text' | 'contextEn' | 'contextKo' | 'meaningKo' | 'removedAt' | 'autoFromMistake'>[];
  favorites: Pick<Expression, 'id' | 'text' | 'meaningKo' | 'isFavorite'>[];
}

/** 약어 뒤 마침표는 문장 끝이 아님 */
const ABBR = /\b(mr|mrs|ms|dr|st|vs|etc|a\.m|p\.m|e\.g|i\.e|no)\.["”')\]]*$/i;
/** 문장 끝: ? ! 또는 마침표 1개 (말줄임 ... · … 은 문장 안으로 봄) */
const SENT_END = /([?!]|(?<!\.)\.)["”')\]]*$/;

/** 마침표·물음표·느낌표 기준으로 문장 나누기 (말줄임표·약어는 나누지 않음) */
export function splitSentences(text: string): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const out: string[] = [];
  let cur: string[] = [];
  for (const w of words) {
    cur.push(w);
    if (SENT_END.test(w) && !ABBR.test(w)) {
      out.push(cur.join(' '));
      cur = [];
    }
  }
  if (cur.length) out.push(cur.join(' '));
  // 글자 없는 조각(문장부호만)은 앞 문장에 붙임
  return out.reduce<string[]>((acc, t) => {
    if (!/[\p{L}\p{N}]/u.test(t) && acc.length) acc[acc.length - 1] += ` ${t}`;
    else acc.push(t);
    return acc;
  }, []);
}

/** 한국어 뜻 비교용 (공백·문장부호·대소문자 무시) */
const koKey = (ko: string) => ko.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');

/**
 * 뒤집기 카드 — 한 카드에는 표현 1개 또는 짧은 1문장만.
 * - 같은 영어 · 같은 한국어 뜻은 한 장만 (먼저 나온 것)
 * - 여러 문장짜리 대사는 영어·한국어 문장 수가 맞으면 문장별 카드로 나누고(원문 예문 = 전체 대사),
 *   맞지 않으면 짝을 알 수 없어서 뺀다(tooLong)
 * - 줄 해석을 앞면으로 쓰는 표현 카드는 그 표현이 든 문장의 해석만
 * - 뜻이 없는 표현은 빼고 수를 센다(skipped)
 */
export function buildFlipCards(input: FlipInput): { cards: FlipCard[]; skipped: number; tooLong: number } {
  const seenEn = new Set<string>();
  const seenKo = new Set<string>();
  const cardEn = new Set<string>();
  const cards: FlipCard[] = [];
  let skipped = 0;
  let tooLong = 0;
  const clean = (x: string) => x.replace(/\s+/g, ' ').trim();
  const add = (id: string, en: string, ko: string, source: FlipSource, koIsLine: boolean, example?: FlipCard['example']) => {
    const ek = normKey(en);
    const kk = koKey(ko);
    if (!ek || !kk || seenKo.has(kk) || cardEn.has(ek)) return;
    seenEn.add(ek);
    cardEn.add(ek);
    seenKo.add(kk);
    cards.push({ id, en, ko, source, koIsLine, ...(example ? { example } : {}) });
  };
  const push = (id: string, en: string, ko: string, source: FlipSource, koIsLine = false, example?: FlipCard['example'], lineEn?: string) => {
    const e = clean(en);
    let k = clean(ko);
    const key = normKey(e);
    if (!key || seenEn.has(key)) return;
    seenEn.add(key);
    if (!k) {
      skipped++;
      return;
    }
    const ens = splitSentences(e);
    if (!koIsLine && ens.length > 1) {
      const kos = splitSentences(k);
      if (kos.length !== ens.length) {
        tooLong++;
        return;
      }
      const whole = example ?? { en: e, ko: k };
      ens.forEach((s, i) => add(`${id}#${i}`, s, kos[i], source, false, whole));
      return;
    }
    if (koIsLine && lineEn) {
      const ls = splitSentences(lineEn);
      const ks = splitSentences(k);
      if (ls.length > 1 && ls.length === ks.length) {
        const i = ls.findIndex((x) => ` ${normKey(x)} `.includes(` ${key} `));
        if (i >= 0) k = ks[i];
      }
    }
    add(id, e, k, source, koIsLine, example);
  };
  for (const c of input.mine) if (!c.removedAt) push(c.id, c.en, c.ko, 'mine');
  for (const b of input.bookmarks) {
    if (b.removedAt || b.autoFromMistake) continue;
    const line = normKey(b.contextEn) && normKey(b.contextEn) !== normKey(b.text) ? { en: b.contextEn.trim(), ko: b.contextKo.trim() } : undefined;
    if (b.meaningKo?.trim()) push(b.id, b.text, b.meaningKo, 'bookmark', false, line);
    else push(b.id, b.text, b.contextKo, 'bookmark', normKey(b.text) !== normKey(b.contextEn), line, b.contextEn);
  }
  for (const f of input.favorites) if (f.isFavorite) push(f.id, f.text, f.meaningKo, 'favorite');
  return { cards, skipped, tooLong };
}

/** 비교용 단어 줄 (앞뒤 공백 포함) */
const words = (s: string) => ` ${normKey(s)} `;
/** 너무 짧은 표현(한 단어 3글자 이하)은 비교하지 않는다 — it, go 같은 것이 모든 표현에 걸리지 않게 */
const comparable = (s: string) => {
  const k = normKey(s);
  return k.includes(' ') || k.length >= 4;
};

/**
 * 비슷한 표현 — 한 표현의 단어들이 다른 표현 안에 그대로 이어져 있으면 서로 비슷하다고 본다.
 * 반환: id → 비슷한 다른 표현들의 글자
 */
export function similarMap(items: { id: string; text: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const a of items) {
    for (const b of items) {
      if (a.id === b.id || normKey(a.text) === normKey(b.text) || !comparable(a.text) || !comparable(b.text)) continue;
      if (words(a.text).includes(words(b.text)) || words(b.text).includes(words(a.text))) {
        const list = out.get(a.id) ?? [];
        if (!list.includes(b.text)) list.push(b.text);
        out.set(a.id, list);
      }
    }
  }
  return out;
}

/** 사용한 Chunk ☆ — 배운 형태(뼈대)가 있으면 그것, 없으면 대화문 속 글자. 앞뒤 따옴표·끝 문장부호는 뺀다 */
export function chunkSaveText(u: Pick<DialogueChunkUsage, 'text' | 'usedAs'>): string {
  const raw = (u.text?.trim() ? u.text : u.usedAs) ?? '';
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“‘(]+|["'”’)]+$/g, '')
    .replace(/[.,!?;:…]+$/u, '')
    .trim();
}

/** 이미 모아 둔 표현인지 (내 청크 · 북마크 · 즐겨찾기 중 하나) */
export function collectedKeys(input: FlipInput): Set<string> {
  const s = new Set<string>();
  for (const c of input.mine) if (!c.removedAt) s.add(normKey(c.en));
  for (const b of input.bookmarks) if (!b.removedAt && !b.autoFromMistake) s.add(normKey(b.text));
  for (const f of input.favorites) if (f.isFavorite) s.add(normKey(f.text));
  return s;
}

/**
 * 내 청크 ↔ 북마크 합치기 (순수 함수) — 같은 표현(비교 키: 대소문자·공백·문장부호 무시)이 양쪽에 있으면
 * 복습 단계·일정이 있는 북마크를 남기고, 북마크 뜻이 비었으면 내 청크 뜻을 채운 뒤 내 청크는 빠짐 표시.
 * 틀린 줄에서 자동으로 들어온 북마크와는 합치지 않는다. 표현별 사용 기록(poolUsage)은 비교 키로 이어져 그대로.
 * 반환: 바뀐 항목만 (없으면 빈 목록)
 */
export function mergeMineIntoBookmarks(
  mine: Record<string, MyChunk>,
  bookmarks: Record<string, BookmarkItem>,
  at: string,
): { chunks: MyChunk[]; bookmarks: BookmarkItem[]; merged: { key: string; text: string; filledMeaning: boolean }[] } {
  const byKey = new Map<string, BookmarkItem>();
  for (const b of Object.values(bookmarks)) if (!b.removedAt && !b.autoFromMistake && normKey(b.text)) byKey.set(normKey(b.text), b);
  const out = { chunks: [] as MyChunk[], bookmarks: [] as BookmarkItem[], merged: [] as { key: string; text: string; filledMeaning: boolean }[] };
  for (const c of Object.values(mine)) {
    if (c.removedAt) continue;
    const key = normKey(c.en);
    const b = key && byKey.get(key);
    if (!b) continue;
    const fill = !b.meaningKo?.trim() && !!c.ko.trim();
    if (fill) {
      const nb: BookmarkItem = { ...b, meaningKo: c.ko.trim(), updatedAt: at };
      byKey.set(key, nb);
      out.bookmarks = out.bookmarks.filter((x) => x.id !== nb.id).concat(nb);
    }
    out.chunks.push({ ...c, removedAt: at, updatedAt: at });
    out.merged.push({ key, text: b.text, filledMeaning: fill });
  }
  return out;
}

/** 대화문 줄들 중 이 표현이 들어 있는 첫 줄 (내 청크·즐겨찾기의 원문 예문 찾기) */
export function lineWith(lines: { en: string; ko?: string }[], text: string): { en: string; ko?: string } | undefined {
  const k = ` ${normKey(text)} `;
  if (k.trim() === '') return undefined;
  return lines.find((l) => ` ${normKey(l.en)} `.includes(k) && normKey(l.en) !== normKey(text));
}

// ─────────────────────────────────────────────
// 🃏 뒤집기 카드 단계별 힌트 (AI 없음)
// ─────────────────────────────────────────────

/** 바뀌는 자리 표시(~, +, sb, sth …)는 힌트에서도 그대로 둔다 */
const HINT_KEEP = /^(~\S*|\+|\.\.\.|…|sb|sth|someone|something|somebody|one's)$/i;

/** 1단계 — 단어마다 첫 글자만 남기고 나머지는 빈칸 (`I haven't had ~ in a while` → `I h______ h__ ~ i_ a w____`) */
export function initialsHint(en: string): string {
  return en
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => {
      if (HINT_KEEP.test(w)) return w;
      const m = w.match(/^([^A-Za-z0-9]*)(.*?)([.,!?;:"”)]*)$/);
      const [, lead, core, tail] = m ?? ['', '', w, ''];
      if (core.length <= 1) return w;
      return `${lead}${core[0]}${'_'.repeat(core.length - 1)}${tail}`;
    })
    .join(' ');
}

/**
 * 2단계 — 앞부분만 살짝 공개.
 * 앞쪽(4번째 단어까지)에 바뀌는 자리(~ 등)가 있으면 그 자리까지 (`I haven't had ~ ...`),
 * 아니면 앞 1~2단어 (2단어 표현은 1단어), 한 단어 표현은 앞 절반 글자.
 */
export function partialHint(en: string): string {
  const words = en.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return '';
  if (words.length === 1) {
    const w = words[0].replace(/[.,!?]+$/, '');
    return `${w.slice(0, Math.max(1, Math.ceil(w.length / 2)))}...`;
  }
  const slot = words.findIndex((w, i) => i > 0 && i <= 4 && HINT_KEEP.test(w));
  const n = slot > 0 && slot < words.length - 1 ? slot + 1 : slot > 0 ? slot : Math.min(2, words.length - 1);
  return `${words.slice(0, n).join(' ')} ...`;
}
