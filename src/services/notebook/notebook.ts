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
}

export interface FlipInput {
  mine: Pick<MyChunk, 'id' | 'en' | 'ko' | 'removedAt'>[];
  bookmarks: Pick<BookmarkItem, 'id' | 'text' | 'contextEn' | 'contextKo' | 'meaningKo' | 'removedAt' | 'autoFromMistake'>[];
  favorites: Pick<Expression, 'id' | 'text' | 'meaningKo' | 'isFavorite'>[];
}

/** 뒤집기 카드 — 뜻이 없는 표현은 빼고, 빠진 수를 함께 돌려준다 */
export function buildFlipCards(input: FlipInput): { cards: FlipCard[]; skipped: number } {
  const seen = new Set<string>();
  const cards: FlipCard[] = [];
  let skipped = 0;
  const push = (id: string, en: string, ko: string, source: FlipSource, koIsLine = false) => {
    const key = normKey(en);
    if (!key || seen.has(key)) return;
    seen.add(key);
    const k = ko.replace(/\s+/g, ' ').trim();
    if (!k) {
      skipped++;
      return;
    }
    cards.push({ id, en: en.replace(/\s+/g, ' ').trim(), ko: k, source, koIsLine });
  };
  for (const c of input.mine) if (!c.removedAt) push(c.id, c.en, c.ko, 'mine');
  for (const b of input.bookmarks) {
    if (b.removedAt || b.autoFromMistake) continue;
    if (b.meaningKo?.trim()) push(b.id, b.text, b.meaningKo, 'bookmark');
    else push(b.id, b.text, b.contextKo, 'bookmark', normKey(b.text) !== normKey(b.contextEn));
  }
  for (const f of input.favorites) if (f.isFavorite) push(f.id, f.text, f.meaningKo, 'favorite');
  return { cards, skipped };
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
