import type { StudyDatabase } from '@/db/database';
import type { Rating, ReviewState } from '@/types/models';
import { applyRating, createReviewState } from '@/services/scheduler';
import { normKey, type MistakeItem } from './mistakeStore';

/**
 * 북마크 문장 — 대화문에서 드래그해 고른 영어 문장(부분)을 따로 모아 복습 주기에 맞춰 영작으로 복습한다.
 * appMeta 'reviewBookmarks' 한 레코드에 항목별로 저장 (DB 스키마 변경 없음 · 백업·동기화에 그대로 포함)
 *
 * - 항목 id는 고른 영어 문장으로 정해진다 → 같은 문장을 다시 고르면 '이미 저장됨', 두 기기에서 저장해도 하나로 합쳐진다.
 * - 지우기는 표시(removedAt)만 남긴다 → 동기화로 합칠 때 지운 항목이 되살아나지 않는다.
 * - 동기화 합치기 규칙: 항목별로 updatedAt이 늦은 쪽 (services/sync/merge.ts)
 * - 단계: 1 = 빈칸 70% 영작, 2 = 전체 영작(암기). 1단계에서 '확실히 외웠어요' → 2단계, 2단계에서 '틀렸어요' → 1단계
 * - 복습 간격은 앱의 복습 규칙(scheduler: 바로 → 1 → 3 → 7 → 14 → 30일 …)을 그대로 쓴다
 * - 암기 화면에서 '✗ 이 줄 틀렸어요'로 담은 줄(틀린 표현 보관함)도 같은 복습에 들어온다 (syncMistakeLines)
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
  /** 틀린 표현 보관함의 '틀린 줄'과 연결 (그 항목 id) */
  fromMistake?: string | null;
  /** 표현 노트에서 직접 적은 뜻 (없으면 줄 해석을 쓴다) */
  meaningKo?: string;
  /** 틀린 줄에서 자동으로 들어온 북마크 (드래그로 저장한 것이 아님) */
  autoFromMistake?: boolean;
  /** 마지막으로 반영한 틀린 시각 — 다시 틀리면 오늘 복습으로 */
  lastMistakeAt?: string | null;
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

export interface BookmarkChunk {
  text: string;
  meaningKo: string;
  /** 언제·어떤 느낌으로 쓰는지 */
  tip: string;
}

/** 북마크 학습 노트 — 문장 속 Chunk + 상황 예문 (version: 만든 프롬프트 버전, 예전 것은 Chunk 없음) */
export interface BookmarkNote {
  chunks: BookmarkChunk[];
  examples: BookmarkExample[];
  version: string;
}

export interface BookmarkExampleEntry {
  id: string;
  examples: BookmarkExample[];
  chunks?: BookmarkChunk[];
  version?: string;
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
  /**
   * 표현 노트 ✏️ — 고른 영어·뜻 고치기. 영어가 바뀌면 새 id로 옮긴다 (복습 단계·일정·저장한 날은 그대로).
   * 고친 영어가 이미 있는 다른 북마크와 같으면 하나로 합친다 (merged: 그 북마크는 두고 이것은 뺀다).
   */
  edit(id: string, patch: { text: string; meaningKo: string }): Promise<{ ok: true; id: string; merged: boolean } | { ok: false; reason: 'empty' | 'missing' }>;
  /** 북마크 id → 학습 노트 (Chunk·상황 예문) */
  notes(): Promise<Record<string, BookmarkNote>>;
  setNotes(map: Record<string, Pick<BookmarkNote, 'chunks' | 'examples'>>, requestId: string, version: string): Promise<void>;
  /**
   * 틀린 표현 보관함의 '틀린 줄' → 북마크 복습에 넣기 (mistakes: 보관함 목록)
   * - 새 틀린 줄: 북마크로 추가 (오늘 복습) — 사용자가 지운 뒤 다시 틀리지 않았으면 되살리지 않음
   * - 이미 있는 북마크인데 다시 틀림: 1단계로, 오늘 복습으로
   * - 표시를 취소해 보관함에서 빠진 줄: 자동으로 들어왔고 아직 복습 전이면 뺀다
   */
  syncMistakeLines(mistakes: MistakeItem[]): Promise<{ added: string[]; changed: number }>;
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
  /** 바뀐 것이 있을 때만 저장 (화면을 열 때마다 부르는 맞추기용) */
  const updateIfChanged = <T extends { changed: number }>(fn: (box: BookmarkBox, t: Date) => T) =>
    db.transaction('rw', db.appMeta, async () => {
      const box = await read();
      const out = fn(box, now());
      if (out.changed > 0) await db.appMeta.put({ key: BOOKMARKS_KEY, value: box });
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
        const iso = t.toISOString();
        // 틀린 줄에서 자동으로 들어온 북마크를 직접 저장 → 내가 고른 북마크로 (복습 기록은 그대로)
        if (cur && !cur.removedAt && cur.autoFromMistake) {
          box.items[id] = { ...cur, autoFromMistake: false, updatedAt: iso };
          return { id, result: 'added' as const };
        }
        if (cur && !cur.removedAt) return { id, result: 'exists' as const };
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
    async edit(id, patch) {
      const text = patch.text.replace(/\s+/g, ' ').trim().slice(0, BOOKMARK_TEXT_MAX);
      const meaningKo = patch.meaningKo.replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!normKey(text)) return { ok: false as const, reason: 'empty' as const };
      return update((box, t) => {
        const cur = box.items[id];
        if (!cur || cur.removedAt) return { ok: false as const, reason: 'missing' as const };
        const iso = t.toISOString();
        const at = cur.contextEn.toLowerCase().indexOf(text.toLowerCase());
        const nid = bookmarkIdOf(text);
        const next: BookmarkItem = { ...cur, id: nid, text, start: at, updatedAt: iso };
        if (meaningKo) next.meaningKo = meaningKo;
        else delete next.meaningKo;
        if (nid === id) {
          box.items[id] = next;
          return { ok: true as const, id, merged: false };
        }
        box.items[id] = { ...cur, removedAt: iso, updatedAt: iso };
        const other = box.items[nid];
        if (other && !other.removedAt) {
          box.items[nid] = { ...other, autoFromMistake: false, meaningKo: other.meaningKo || meaningKo || undefined, updatedAt: iso };
          if (!box.items[nid].meaningKo) delete box.items[nid].meaningKo;
          return { ok: true as const, id: nid, merged: true };
        }
        box.items[nid] = { ...next, autoFromMistake: false };
        return { ok: true as const, id: nid, merged: false };
      });
    },
    async notes() {
      const v = (await db.appMeta.get(BOOKMARK_EXAMPLES_KEY))?.value as { items?: Record<string, BookmarkExampleEntry> } | undefined;
      const out: Record<string, BookmarkNote> = {};
      for (const [id, e] of Object.entries(v?.items ?? {})) if (e?.examples?.length || e?.chunks?.length) out[id] = { chunks: e.chunks ?? [], examples: e.examples ?? [], version: e.version ?? 'bx1' };
      return out;
    },
    setNotes: (map, requestId, version) =>
      db.transaction('rw', db.appMeta, async () => {
        const v = (await db.appMeta.get(BOOKMARK_EXAMPLES_KEY))?.value as { items?: Record<string, BookmarkExampleEntry> } | undefined;
        const items = { ...(v?.items ?? {}) };
        const iso = now().toISOString();
        for (const [id, n] of Object.entries(map)) if (n.examples.length || n.chunks.length) items[id] = { id, examples: n.examples, chunks: n.chunks, version, requestId, updatedAt: iso };
        await db.appMeta.put({ key: BOOKMARK_EXAMPLES_KEY, value: { version: 1, items } });
      }),
    syncMistakeLines: (mistakes) =>
      updateIfChanged((box, t) => {
        const iso = t.toISOString();
        const added: string[] = [];
        let changed = 0;
        const present = new Set(mistakes.filter((m) => !m.removedAt).map((m) => m.id));
        for (const m of mistakes) {
          if (m.kind !== 'line' || m.removedAt || m.resolvedAt) continue;
          const text = m.sentenceEn.replace(/\s+/g, ' ').trim().slice(0, BOOKMARK_TEXT_MAX);
          if (!normKey(text)) continue;
          const id = bookmarkIdOf(text);
          const cur = box.items[id];
          if (cur && !cur.removedAt) {
            if ((cur.lastMistakeAt ?? '') >= m.lastWrongAt) continue;
            // 다시 틀림 → 1단계, 오늘 복습
            const due = cur.review.nextReviewAt && cur.review.nextReviewAt < iso ? cur.review.nextReviewAt : iso;
            box.items[id] = { ...cur, fromMistake: m.id, lastMistakeAt: m.lastWrongAt, level: 1, review: { ...cur.review, nextReviewAt: due }, updatedAt: iso };
            changed++;
            continue;
          }
          // 사용자가 지운 뒤 다시 틀리지 않았으면 되살리지 않는다
          if (cur?.removedAt && cur.removedAt >= m.lastWrongAt) continue;
          box.items[id] = {
            id, text, contextEn: text, contextKo: m.sentenceKo.trim().slice(0, 2000), start: 0, dialogueId: m.dialogueId || null, dialogueTitle: m.dialogueTitle, lineIds: m.lineId ? [m.lineId] : [],
            level: 1, review: { ...createReviewState('sentence', id), nextReviewAt: iso }, removedAt: null, createdAt: iso, updatedAt: iso,
            fromMistake: m.id, autoFromMistake: true, lastMistakeAt: m.lastWrongAt,
          };
          added.push(id);
        }
        for (const it of Object.values(box.items)) {
          if (it.autoFromMistake && !it.removedAt && it.fromMistake && !present.has(it.fromMistake) && it.review.reviewCount === 0) {
            box.items[it.id] = { ...it, removedAt: iso, updatedAt: iso };
            changed++;
          }
        }
        return { added, changed: changed + added.length };
      }),
  };
}
