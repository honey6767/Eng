import type { StudyDatabase } from '@/db/database';
import type { Rating, ReviewState } from '@/types/models';
import { applyRating, createReviewState } from '@/services/scheduler';
import { normKey } from './mistakeStore';

/**
 * 북마크 문장 — 대화문에서 드래그해 고른 영어 문장(부분)을 따로 모아 복습 주기에 맞춰 영작으로 복습한다.
 * appMeta 'reviewBookmarks' 한 레코드에 항목별로 저장 (DB 스키마 변경 없음 · 백업·동기화에 그대로 포함)
 *
 * - 항목 id는 고른 영어 문장으로 정해진다 → 같은 문장을 다시 고르면 '이미 저장됨', 두 기기에서 저장해도 하나로 합쳐진다.
 * - 지우기는 표시(removedAt)만 남긴다 → 동기화로 합칠 때 지운 항목이 되살아나지 않는다.
 * - 동기화 합치기 규칙: 항목별로 updatedAt이 늦은 쪽 (services/sync/merge.ts)
 * - 단계: 1 = 빈칸 70% 영작, 2 = 전체 영작(암기). 1단계에서 '확실히 외웠어요' → 2단계, 2단계에서 '틀렸어요' → 1단계
 * - 복습 간격은 앱의 복습 규칙(scheduler: 바로 → 1 → 3 → 7 → 14 → 30일 …)을 그대로 쓴다
 */

export const BOOKMARKS_KEY = 'reviewBookmarks';
/** 북마크별 상황 예문 (Gemini) — 복습 기록과 따로 저장해서, 예문이 늦게 도착해도 다른 기기의 복습 평가를 덮지 않는다 */
export const BOOKMARK_EXAMPLES_KEY = 'bookmarkExamples';
export const BOOKMARK_TEXT_MAX = 400;

export type BookmarkLevel = 1 | 2;

export interface BookmarkItem {
  id: string;
  /** 고른 영어 (원문 그대로) */
  text: string;
  /** 고른 부분이 들어 있는 대화문 줄(들)의 영어 전체 */
  contextEn: string;
  /** 그 줄(들)의 한국어 뜻 */
  contextKo: string;
  /** contextEn 안에서 text가 시작하는 위치 (못 찾으면 -1) */
  start: number;
  dialogueId: string | null;
  dialogueTitle: string;
  lineIds: string[];
  level: BookmarkLevel;
  review: ReviewState;
  removedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookmarkBox {
  version: 1;
  items: Record<string, BookmarkItem>;
}

export interface BookmarkExample {
  /** 어떤 상황인지 (한국어) */
  situationKo: string;
  en: string;
  ko: string;
}

export interface BookmarkExampleEntry {
  id: string;
  examples: BookmarkExample[];
  requestId: string;
  updatedAt: string;
}

export type BookmarkInput = Pick<BookmarkItem, 'text' | 'contextEn' | 'contextKo' | 'start' | 'dialogueId' | 'dialogueTitle' | 'lineIds'>;

export const bookmarkIdOf = (text: string) => `bm|${normKey(text)}`;

export interface BookmarkStore {
  list(): Promise<BookmarkItem[]>;
  get(id: string): Promise<BookmarkItem | null>;
  /** 'exists' = 이미 저장한 문장 (그대로 둠) */
  add(input: BookmarkInput): Promise<{ id: string; result: 'added' | 'exists' }>;
  /** 방금 저장한 것 취소 */
  undoAdd(id: string): Promise<void>;
  /** keepLevel: 표현을 보고 쓰는 연습(내 문장 만들기)은 단계를 바꾸지 않고 복습 간격만 */
  rate(id: string, rating: Rating, opts?: { keepLevel?: boolean }): Promise<BookmarkItem | null>;
  remove(id: string): Promise<void>;
  /** 북마크 id → 상황 예문 */
  examples(): Promise<Record<string, BookmarkExample[]>>;
  setExamples(map: Record<string, BookmarkExample[]>, requestId: string): Promise<void>;
}

/** 평가 → 다음 단계 (순수 함수) */
export function nextLevel(level: BookmarkLevel, rating: Rating): BookmarkLevel {
  if (level === 1 && rating === 'easy') return 2;
  if (level === 2 && rating === 'wrong') return 1;
  return level;
}

export function createBookmarkStore(db: StudyDatabase, now: () => Date = () => new Date()): BookmarkStore {
  const read = async (): Promise<BookmarkBox> => {
    const v = (await db.appMeta.get(BOOKMARKS_KEY))?.value as Partial<BookmarkBox> | undefined;
    return { version: 1, items: { ...(v?.items ?? {}) } };
  };
  const update = <T>(fn: (box: BookmarkBox, t: Date) => T) =>
    db.transaction('rw', db.appMeta, async () => {
      const box = await read();
      const out = fn(box, now());
      await db.appMeta.put({ key: BOOKMARKS_KEY, value: box });
      return out;
    });

  return {
    async list() {
      const box = await read();
      return Object.values(box.items)
        .filter((i) => !i.removedAt)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async get(id) {
      const it = (await read()).items[id];
      return it && !it.removedAt ? it : null;
    },
    async add(input) {
      const text = input.text.replace(/\s+/g, ' ').trim().slice(0, BOOKMARK_TEXT_MAX);
      const id = bookmarkIdOf(text);
      if (!normKey(text)) throw new Error('영어 문장을 골라 주세요.');
      return update((box, t) => {
        const cur = box.items[id];
        if (cur && !cur.removedAt) return { id, result: 'exists' as const };
        const iso = t.toISOString();
        // 저장하자마자 오늘 복습 목록에 (그 뒤로는 복습 규칙대로)
        const review = { ...createReviewState('sentence', id), nextReviewAt: iso };
        box.items[id] = {
          ...input,
          text,
          contextEn: input.contextEn.replace(/\s+/g, ' ').trim().slice(0, 2000),
          contextKo: input.contextKo.trim().slice(0, 2000),
          id,
          level: 1,
          review,
          removedAt: null,
          createdAt: iso,
          updatedAt: iso,
        };
        return { id, result: 'added' as const };
      });
    },
    undoAdd: (id) =>
      update((box, t) => {
        const it = box.items[id];
        if (it) box.items[id] = { ...it, removedAt: t.toISOString(), updatedAt: t.toISOString() };
      }),
    rate: (id, rating, opts) =>
      update((box, t) => {
        const it = box.items[id];
        if (!it || it.removedAt) return null;
        const next: BookmarkItem = { ...it, review: applyRating(it.review, rating, t), level: opts?.keepLevel ? it.level : nextLevel(it.level, rating), updatedAt: t.toISOString() };
        box.items[id] = next;
        return next;
      }),
    remove: (id) =>
      update((box, t) => {
        const it = box.items[id];
        if (it) box.items[id] = { ...it, removedAt: t.toISOString(), updatedAt: t.toISOString() };
      }),
    async examples() {
      const v = (await db.appMeta.get(BOOKMARK_EXAMPLES_KEY))?.value as { items?: Record<string, BookmarkExampleEntry> } | undefined;
      const out: Record<string, BookmarkExample[]> = {};
      for (const [id, e] of Object.entries(v?.items ?? {})) if (e?.examples?.length) out[id] = e.examples;
      return out;
    },
    setExamples: (map, requestId) =>
      db.transaction('rw', db.appMeta, async () => {
        const v = (await db.appMeta.get(BOOKMARK_EXAMPLES_KEY))?.value as { items?: Record<string, BookmarkExampleEntry> } | undefined;
        const items = { ...(v?.items ?? {}) };
        const iso = now().toISOString();
        for (const [id, examples] of Object.entries(map)) if (examples.length) items[id] = { id, examples, requestId, updatedAt: iso };
        await db.appMeta.put({ key: BOOKMARK_EXAMPLES_KEY, value: { version: 1, items } });
      }),
  };
}
