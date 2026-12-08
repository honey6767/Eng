import type { StudyDatabase } from '@/db/database';
import { normKey } from './mistakeStore';
import { bookmarkIdOf, type BookmarkItem } from './bookmarkStore';

/**
 * 문장 질문 — 암기 화면 오른쪽 패널에서 대화문 한 줄에 대해 AI에게 물은 것과 답.
 * appMeta 'sentenceQuestions' 한 레코드에 항목별로 저장 (DB 스키마 변경 없음 · 백업·동기화에 그대로 포함)
 *
 * - ☆ 북마크(saved)한 질문은 그 줄의 북마크 복습에 '💭 헷갈렸던 표현'으로 작게 보인다.
 * - 지우기는 표시(removedAt)만 남긴다 → 동기화로 합칠 때 지운 항목이 되살아나지 않는다.
 * - 동기화 합치기 규칙: 항목별로 updatedAt이 늦은 쪽 (services/sync/merge.ts)
 */

export const QUESTIONS_KEY = 'sentenceQuestions';

export type AskVerdict = 'common' | 'ok' | 'awkward';

export interface AskMine {
  /** 내가 떠올린 영어 (그대로) */
  en: string;
  verdict: AskVerdict;
  noteKo: string;
}

export interface AskAlternative {
  en: string;
  ko: string;
  noteKo: string;
}

export interface SentenceQuestion {
  id: string;
  /** 질문한 줄 — 북마크 id와 같은 규칙 (bookmarkIdOf) */
  sentenceKey: string;
  sentenceEn: string;
  sentenceKo: string;
  dialogueId: string | null;
  dialogueTitle: string;
  lineIds: string[];
  question: string;
  answerKo: string;
  mine: AskMine | null;
  alternatives: AskAlternative[];
  /** ☆ 북마크 — 복습할 때 작게 보여 준다 */
  saved: boolean;
  requestId: string;
  removedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type QuestionInput = Omit<SentenceQuestion, 'id' | 'sentenceKey' | 'saved' | 'removedAt' | 'createdAt' | 'updatedAt'>;

export interface QuestionStore {
  /** 지우지 않은 것, 최근 것부터 */
  list(): Promise<SentenceQuestion[]>;
  add(input: QuestionInput, id: string): Promise<SentenceQuestion>;
  setSaved(id: string, saved: boolean): Promise<SentenceQuestion | null>;
  remove(id: string): Promise<void>;
}

/** 같은 줄·같은 질문인지 (다시 물어도 새로 요청하지 않으려고) */
export const sameQuestion = (q: Pick<SentenceQuestion, 'sentenceKey' | 'question'>, sentenceEn: string, question: string) => q.sentenceKey === bookmarkIdOf(sentenceEn) && normKey(q.question) === normKey(question);

/** 이 북마크 문장에 딸린 질문 — 같은 줄이거나, 같은 대화문의 겹치는 줄 */
export function questionsForBookmark(all: SentenceQuestion[], bm: Pick<BookmarkItem, 'id' | 'dialogueId' | 'lineIds'>): SentenceQuestion[] {
  return all.filter((q) => q.sentenceKey === bm.id || (!!q.dialogueId && q.dialogueId === bm.dialogueId && q.lineIds.some((l) => bm.lineIds.includes(l))));
}

export function createQuestionStore(db: StudyDatabase, now: () => Date = () => new Date()): QuestionStore {
  const read = async (): Promise<{ version: 1; items: Record<string, SentenceQuestion> }> => {
    const v = (await db.appMeta.get(QUESTIONS_KEY))?.value as { items?: Record<string, SentenceQuestion> } | undefined;
    return { version: 1, items: { ...(v?.items ?? {}) } };
  };
  const update = <T>(fn: (items: Record<string, SentenceQuestion>, iso: string) => T) =>
    db.transaction('rw', db.appMeta, async () => {
      const box = await read();
      const out = fn(box.items, now().toISOString());
      await db.appMeta.put({ key: QUESTIONS_KEY, value: box });
      return out;
    });
  return {
    async list() {
      return Object.values((await read()).items)
        .filter((q) => !q.removedAt)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    add: (input, id) =>
      update((items, iso) => {
        const q: SentenceQuestion = { ...input, id, sentenceKey: bookmarkIdOf(input.sentenceEn), saved: false, removedAt: null, createdAt: iso, updatedAt: iso };
        items[id] = q;
        return q;
      }),
    setSaved: (id, saved) =>
      update((items, iso) => {
        const q = items[id];
        if (!q || q.removedAt) return null;
        items[id] = { ...q, saved, updatedAt: iso };
        return items[id];
      }),
    remove: (id) =>
      update((items, iso) => {
        const q = items[id];
        if (q) items[id] = { ...q, removedAt: iso, updatedAt: iso };
      }),
  };
}
