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

/** 뒤집기 카드 — 뜻이 없는 표현은 빼고, 빠진 수를 함께 돌려준다 */
export function buildFlipCards(input: FlipInput): { cards: FlipCard[]; skipped: number } {
  const seen = new Set<string>();
  const cards: FlipCard[] = [];
  let skipped = 0;
  const push = (id: string, en: string, ko: string, source: FlipSource, koIsLine = false, example?: FlipCard['example']) => {
    const key = normKey(en);
    if (!key || seen.has(key)) return;
    seen.add(key);
    const k = ko.replace(/\s+/g, ' ').trim();
    if (!k) {
      skipped++;
      return;
    }
    cards.push({ id, en: en.replace(/\s+/g, ' ').trim(), ko: k, source, koIsLine, ...(example ? { example } : {}) });
  };
  for (const c of input.mine) if (!c.removedAt) push(c.id, c.en, c.ko, 'mine');
  for (const b of input.bookmarks) {
    if (b.removedAt || b.autoFromMistake) continue;
    const line = normKey(b.contextEn) && normKey(b.contextEn) !== normKey(b.text) ? { en: b.contextEn.trim(), ko: b.contextKo.trim() } : undefined;
    if (b.meaningKo?.trim()) push(b.id, b.text, b.meaningKo, 'bookmark', false, line);
    else push(b.id, b.text, b.contextKo, 'bookmark', normKey(b.text) !== normKey(b.contextEn), line);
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

// ─────────────────────────────────────────────
// 🃏 뒤집기 카드 변형 미션 (AI 없음 · 채점 없음) — 표현을 끼워 넣은 간단한 틀만 보여 준다
// ─────────────────────────────────────────────

export type MissionKind = 'past' | 'question' | 'because' | 'negative';
export const MISSIONS: { kind: MissionKind; label: string; templates: string[] }[] = [
  { kind: 'past', label: '과거형으로 말해 보기', templates: ['Yesterday, I {p} ...', 'I {p} last night.'] },
  { kind: 'question', label: '의문문으로 물어보기', templates: ['Do you ever {p}?', 'Did you {p}?'] },
  { kind: 'because', label: 'because 붙여서 길게', templates: ['I {p} because I was really tired.'] },
  { kind: 'negative', label: '부정문으로 말하기', templates: ["I couldn't {p}.", "I didn't {p}."] },
];

/** 틀에 끼울 표현 — 앞의 주어(I·you…)와 끝 문장부호를 떼고, I가 아니면 첫 글자를 소문자로 */
export function missionPhrase(en: string): string {
  let p = en.replace(/\s+/g, ' ').trim().replace(/[.!?…]+$/u, '').trim();
  p = p.replace(/^(i|you|we|they|he|she)\s+(?=\S)/i, '');
  if (!/^I\b/.test(p)) p = p.charAt(0).toLowerCase() + p.slice(1);
  return p;
}

/** 미션 틀에 표현을 끼운 패턴 예시 (문법 분석 없음) */
export function missionExamples(kind: MissionKind, en: string): string[] {
  const p = missionPhrase(en);
  return (MISSIONS.find((m) => m.kind === kind)?.templates ?? []).map((t) => t.replace('{p}', p));
}

/** 대화문 줄들 중 이 표현이 들어 있는 첫 줄 (내 청크·즐겨찾기의 원문 예문 찾기) */
export function lineWith(lines: { en: string; ko?: string }[], text: string): { en: string; ko?: string } | undefined {
  const k = ` ${normKey(text)} `;
  if (k.trim() === '') return undefined;
  return lines.find((l) => ` ${normKey(l.en)} `.includes(k) && normKey(l.en) !== normKey(text));
}
