import type { Rating } from '@/types/models';
import type { BookmarkItem } from '@/repositories/bookmarkStore';
import { normKey } from '@/repositories/mistakeStore';

/**
 * 북마크 문장 영작 복습 (순수 함수)
 * - 1단계: 한국어 뜻 + 고른 영어의 단어 70%를 빈칸으로 → 빈칸을 채워 문장 전체를 영어로 쓴다
 * - 2단계(암기): 고른 영어 전체가 빈칸 → 한국어 뜻만 보고 영작
 * - 고른 부분 밖(같은 줄의 나머지)은 문맥으로 그대로 보여 준다
 */

export const BLANK_RATIO_LEVEL1 = 0.7;

export interface ExercisePart {
  text: string;
  /** 고른 부분인지 */
  target: boolean;
  /** 빈칸으로 가릴 단어인지 */
  hidden: boolean;
}

export interface BookmarkExercise {
  promptKo: string;
  parts: ExercisePart[];
  hiddenWords: number;
  totalWords: number;
}

const WORD = /[A-Za-z0-9]+(?:['’][A-Za-z]+)*/g;

/** 같은 항목·같은 복습 회차면 같은 빈칸 (새로고침해도 그대로), 회차가 바뀌면 다른 빈칸 */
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

/** 단어 n개 중 가릴 개수 — 1단계 70% (2개 이상이면 최소 1개는 남김), 2단계 전부 */
export function hiddenCountFor(n: number, level: 1 | 2): number {
  if (n <= 0) return 0;
  if (level === 2 || n === 1) return n;
  return Math.min(n - 1, Math.max(1, Math.round(n * BLANK_RATIO_LEVEL1)));
}

export function bookmarkExercise(item: Pick<BookmarkItem, 'id' | 'text' | 'contextEn' | 'contextKo' | 'start' | 'level'> & { review: { reviewCount: number } }): BookmarkExercise {
  const ctx = item.contextEn || item.text;
  let start = item.start >= 0 && ctx.slice(item.start, item.start + item.text.length) === item.text ? item.start : ctx.indexOf(item.text);
  const before = start >= 0 ? ctx.slice(0, start) : '';
  const after = start >= 0 ? ctx.slice(start + item.text.length) : '';
  if (start < 0) start = 0;

  const words = [...item.text.matchAll(WORD)].map((m) => ({ s: m.index!, e: m.index! + m[0].length, len: m[0].length }));
  const n = words.length;
  const hideN = hiddenCountFor(n, item.level);
  const rand = seeded(`${item.id}|${item.review.reviewCount}|${item.level}`);
  // 긴 단어(내용어)를 먼저 가리되, 회차마다 조금씩 섞는다
  const order = words.map((w, i) => ({ i, score: Math.min(w.len, 8) + rand() * 4 })).sort((a, b) => b.score - a.score);
  const hide = new Set(order.slice(0, hideN).map((x) => x.i));

  const parts: ExercisePart[] = [];
  if (before) parts.push({ text: before, target: false, hidden: false });
  let pos = 0;
  words.forEach((w, i) => {
    if (w.s > pos) parts.push({ text: item.text.slice(pos, w.s), target: true, hidden: false });
    parts.push({ text: item.text.slice(w.s, w.e), target: true, hidden: hide.has(i) });
    pos = w.e;
  });
  if (pos < item.text.length) parts.push({ text: item.text.slice(pos), target: true, hidden: false });
  if (after) parts.push({ text: after, target: false, hidden: false });
  return { promptKo: item.contextKo.trim(), parts, hiddenWords: hideN, totalWords: n };
}

export interface BookmarkCheck {
  /** 정답 단어 중 내 답에 (순서대로) 있는 비율 */
  ratio: number;
  words: { text: string; ok: boolean }[];
  suggest: Rating;
}

/** 내 답 비교 — 정답 단어를 순서대로 맞춘 비율(LCS). 대소문자·문장부호·’/' 차이는 무시 */
export function checkBookmarkAnswer(answer: string, mine: string): BookmarkCheck {
  const ans = [...answer.matchAll(WORD)].map((m) => m[0]);
  const a = ans.map((w) => normKey(w));
  const b = normKey(mine).split(' ').filter(Boolean);
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ok = new Array<boolean>(a.length).fill(false);
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      ok[i] = true;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  const ratio = a.length ? dp[0][0] / a.length : 0;
  // 정답에 없는 말을 많이 덧붙였으면 한 단계 낮춘다
  const extra = Math.max(0, b.length - dp[0][0]);
  const score = a.length ? dp[0][0] / (a.length + extra * 0.5) : 0;
  return { ratio, words: ans.map((text, i) => ({ text, ok: ok[i] })), suggest: score >= 0.9 ? 'easy' : score >= 0.6 ? 'hard' : 'wrong' };
}

export const isBookmarkDue = (it: BookmarkItem, now = new Date()) => !!it.review.nextReviewAt && Date.parse(it.review.nextReviewAt) <= now.getTime();

/** 오늘 복습할 북마크 — 오래 밀린 것부터 */
export function dueBookmarks(items: BookmarkItem[], now = new Date()): BookmarkItem[] {
  return items.filter((x) => isBookmarkDue(x, now)).sort((x, y) => (x.review.nextReviewAt ?? '').localeCompare(y.review.nextReviewAt ?? ''));
}

/**
 * 고른 범위를 단어 경계까지 넓히고 앞뒤 공백을 뺀다 ("ould use a br" → "could use a break")
 * 반환: [시작, 끝) — 영어 단어가 없으면 null
 */
export function expandToWords(text: string, s: number, e: number): [number, number] | null {
  const isW = (c: string | undefined) => !!c && /[A-Za-z0-9'’]/.test(c);
  let a = Math.max(0, Math.min(s, text.length));
  let b = Math.max(a, Math.min(e, text.length));
  while (a > 0 && isW(text[a - 1]) && isW(text[a])) a--;
  while (b < text.length && isW(text[b - 1]) && isW(text[b])) b++;
  while (a < b && /\s/.test(text[a])) a++;
  while (b > a && /\s/.test(text[b - 1])) b--;
  if (!/[A-Za-z]{2,}/.test(text.slice(a, b))) return null;
  return [a, b];
}
