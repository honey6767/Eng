import type { BookmarkItem, BookmarkNote } from '@/repositories/bookmarkStore';
import { normKey, type MistakeItem } from '@/repositories/mistakeStore';
import { MASTERY_MAX, reviewItemIdOf, type MasteryLevel, type ReviewItem } from '@/repositories/reviewItemStore';
import { createReviewState } from '@/services/scheduler';
import { addDays } from '@/utils/date';
import type { Dialogue, ReviewState } from '@/types/models';

/**
 * 통합 보관함 맞추기 (순수 함수) — 북마크 문장 + 틀린 표현 보관함 → 통합 복습 항목
 *
 * 처음 실행 = 옮기기(마이그레이션): 기존 북마크의 단계·복습 기록과 틀린 표현의 횟수·'다 외웠어요'를 숙련도·복습일로 옮긴다.
 * 그 뒤로는 원본에서 오는 값만 다시 맞추고, 숙련도·복습일(이 보관함의 값)은 그대로 둔다. 예외:
 * - 원본에서 새로 틀림(lastWrongAt이 늦어짐) → 숙련도 0 · 오늘 복습
 * - 원본이 모두 없어짐(북마크 지움 · 틀린 표현 지움) → 지움 표시 / 다시 생기면 되살림
 * 원본 기록은 읽기만 한다.
 */

export type DialogueInfo = Pick<Dialogue, 'id' | 'title' | 'lines' | 'chunkUsages' | 'sourceDays'>;

export interface ReconcileInput {
  existing: Record<string, ReviewItem>;
  /** 지우지 않은 북마크 */
  bookmarks: BookmarkItem[];
  /** 지우지 않은 틀린 표현 ('다 외웠어요' 포함) */
  mistakes: MistakeItem[];
  notes: Record<string, BookmarkNote>;
  dialogues: Map<string, DialogueInfo>;
  now: Date;
}

interface Group {
  sentence: string;
  bookmarks: BookmarkItem[];
  mistakes: MistakeItem[];
}

const ts = (s: string | null | undefined) => (s ? Date.parse(s) : -Infinity);
const uniqBy = (xs: string[]) => {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = normKey(x);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/** 통합 항목에 들어가는 문장 — 북마크는 고른 부분이 든 줄 전체, 틀린 표현은 그 줄 */
export const sentenceOfBookmark = (b: Pick<BookmarkItem, 'contextEn' | 'text'>) => (b.contextEn.trim() ? b.contextEn : b.text);

function groupSources(bookmarks: BookmarkItem[], mistakes: MistakeItem[]): Map<string, Group> {
  const groups = new Map<string, Group>();
  const at = (sentence: string) => {
    const id = reviewItemIdOf(sentence);
    if (id === 'ri|') return null;
    let g = groups.get(id);
    if (!g) groups.set(id, (g = { sentence: sentence.replace(/\s+/g, ' ').trim(), bookmarks: [], mistakes: [] }));
    return g;
  };
  for (const m of mistakes) at(m.sentenceEn)?.mistakes.push(m);
  for (const b of bookmarks) at(sentenceOfBookmark(b))?.bookmarks.push(b);
  return groups;
}

/** 그 줄에서 강사가 가르친 ★ 핵심 Chunk (기본형) */
function keyChunksOf(d: DialogueInfo | undefined, lineIds: string[]): string[] {
  if (!d) return [];
  const usage = new Map((d.chunkUsages ?? []).map((u) => [u.learningItemId, u.text]));
  const out: string[] = [];
  for (const l of d.lines.filter((x) => lineIds.includes(x.id)))
    for (const s of l.segments) if (s.kind === 'key') out.push((s.learningItemId && usage.get(s.learningItemId)) || s.text);
  return out;
}

function derived(id: string, g: Group, notes: Record<string, BookmarkNote>, dialogues: Map<string, DialogueInfo>) {
  const ms = [...g.mistakes].sort((a, b) => b.wrongCount - a.wrongCount || a.createdAt.localeCompare(b.createdAt));
  const bs = [...g.bookmarks].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const dialogueId = ms[0]?.dialogueId ?? bs.find((b) => b.dialogueId)?.dialogueId ?? null;
  const d = dialogueId ? dialogues.get(dialogueId) : undefined;
  const lineIds = [...new Set([...ms.map((m) => m.lineId), ...bs.flatMap((b) => b.lineIds)])].filter(Boolean);
  const chunks = uniqBy([
    ...ms.filter((m) => m.kind === 'chunk' || m.kind === 'phrase').map((m) => m.text),
    ...keyChunksOf(d, lineIds),
    ...bs.flatMap((b) => notes[b.id]?.chunks.map((c) => c.text) ?? []),
    ...ms.filter((m) => m.kind === 'word').map((m) => m.text),
  ]).slice(0, 8);
  const days = (d?.sourceDays ?? []).filter((n) => Number.isFinite(n));
  const lastWrong = ms.reduce<string | null>((acc, m) => (ts(m.lastWrongAt) > ts(acc) ? m.lastWrongAt : acc), null);
  return {
    id,
    sentence: g.sentence,
    meaning: ms.find((m) => m.sentenceKo)?.sentenceKo ?? bs.find((b) => b.contextKo)?.contextKo ?? '',
    coreChunk: chunks[0] ?? '',
    chunks,
    focus: bs.find((b) => normKey(b.text) !== normKey(g.sentence))?.text ?? '',
    sourceDay: days.length ? Math.min(...days) : null,
    dialogueId,
    dialogueTitle: ms[0]?.dialogueTitle || bs.find((b) => b.dialogueTitle)?.dialogueTitle || d?.title || '',
    lineIds,
    wrongCount: ms.reduce((n, m) => n + m.wrongCount, 0),
    // '✗ 이 줄 틀렸어요'로 자동으로 들어온 북마크는 📌가 아님 (사용자가 직접 고른 것만)
    isBookmarked: bs.some((b) => !b.autoFromMistake),
    sources: { bookmarkIds: bs.map((b) => b.id), mistakeIds: ms.map((m) => m.id) },
    lastWrongAt: lastWrong,
  };
}

/** 처음 옮길 때의 숙련도·복습 기록 */
function initialOwned(id: string, g: Group, now: Date): Pick<ReviewItem, 'masteryLevel' | 'review' | 'nextReviewDate' | 'masteredAt' | 'createdAt'> {
  const iso = now.toISOString();
  const open = g.mistakes.filter((m) => !m.resolvedAt);
  const bm = [...g.bookmarks].sort((a, b) => ts(b.review.lastStudiedAt) - ts(a.review.lastStudiedAt))[0];
  const bmLevel: MasteryLevel | null = bm ? (bm.level === 2 ? 2 : bm.review.reviewCount > 0 ? 1 : 0) : null;
  let mastery: MasteryLevel;
  let review: ReviewState;
  if (open.length) {
    const mk: MasteryLevel = open.every((m) => m.rightStreak >= 2) ? 1 : 0;
    mastery = Math.min(bmLevel ?? MASTERY_MAX, mk) as MasteryLevel;
    const lastWrong = Math.max(...open.map((m) => ts(m.lastWrongAt)));
    // 북마크 복습 뒤에 또 틀렸으면 오늘 다시
    review = bm && ts(bm.review.lastStudiedAt) > lastWrong ? { ...bm.review } : { ...(bm?.review ?? createReviewState('sentence', id)), intervalIndex: 0, streak: 0, nextReviewAt: iso };
  } else if (bm) {
    mastery = bmLevel!;
    review = { ...bm.review, nextReviewAt: bm.review.nextReviewAt ?? iso };
  } else {
    // 틀린 표현을 모두 '다 외웠어요' 표시함 → 마스터 완료, 한 달 뒤 확인
    mastery = MASTERY_MAX;
    review = { ...createReviewState('sentence', id), intervalIndex: 5, nextReviewAt: addDays(now, 30).toISOString() };
  }
  review = { ...review, id: `sentence:${id}`, itemType: 'sentence', itemId: id };
  const created = [...g.bookmarks.map((b) => b.createdAt), ...g.mistakes.map((m) => m.createdAt)].sort()[0] ?? iso;
  return { masteryLevel: mastery, review, nextReviewDate: review.nextReviewAt ?? iso, masteredAt: mastery === MASTERY_MAX ? iso : null, createdAt: created };
}

const sameContent = (a: ReviewItem, b: ReviewItem) => JSON.stringify({ ...a, updatedAt: '' }) === JSON.stringify({ ...b, updatedAt: '' });

/** 바뀐(새로 생긴 · 원본이 바뀐 · 지움 표시) 항목만 돌려준다 */
export function reconcileReviewItems(input: ReconcileInput): { changed: ReviewItem[]; added: number } {
  const { existing, notes, dialogues, now } = input;
  const iso = now.toISOString();
  const groups = groupSources(input.bookmarks, input.mistakes);
  const changed: ReviewItem[] = [];
  let added = 0;
  for (const [id, g] of groups) {
    const cur = existing[id];
    const base = derived(id, g, notes, dialogues);
    let next: ReviewItem;
    if (!cur) {
      next = { ...base, ...initialOwned(id, g, now), removedAt: null, updatedAt: iso };
      added++;
    } else {
      next = { ...cur, ...base, removedAt: null };
      // 새로 틀림 → 숙련도 0 · 오늘 복습
      const reWrong = ts(base.lastWrongAt) > ts(cur.lastWrongAt) && g.mistakes.some((m) => !m.resolvedAt && m.lastWrongAt === base.lastWrongAt);
      if (reWrong) {
        next.masteryLevel = 0;
        next.masteredAt = null;
        next.review = { ...cur.review, intervalIndex: 0, streak: 0, nextReviewAt: iso };
        next.nextReviewDate = iso;
      }
      if (sameContent(next, cur)) continue;
      next.updatedAt = iso;
    }
    changed.push(next);
  }
  // 원본이 모두 없어진 항목 → 지움 표시 (숙련도 기록은 남김)
  for (const cur of Object.values(existing)) {
    if (cur.removedAt || groups.has(cur.id)) continue;
    changed.push({ ...cur, isBookmarked: false, sources: { bookmarkIds: [], mistakeIds: [] }, removedAt: iso, updatedAt: iso });
  }
  return { changed, added };
}

/** 오늘 복습할 차례인 항목 (예정일이 지난 것), 예정일 이른 순 */
export function dueReviewItems(items: ReviewItem[], now = new Date()): ReviewItem[] {
  return items.filter((x) => !x.removedAt && ts(x.nextReviewDate) <= now.getTime()).sort((a, b) => a.nextReviewDate.localeCompare(b.nextReviewDate));
}
