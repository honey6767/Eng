import type { StudyDatabase } from '@/db/database';
import type { Rating, ReviewState } from '@/types/models';
import { applyRating } from '@/services/scheduler';
import { normKey } from './mistakeStore';

/**
 * 통합 복습 보관함 — 북마크한 문장과 틀린 문장을 하나의 형식으로 (appMeta 'reviewItems' · DB 스키마 변경 없음 · 백업·동기화 포함)
 *
 * 문장(대화문 한 줄) 하나가 항목 하나다. 같은 줄을 북마크하고 그 줄의 Chunk를 틀렸다면 한 항목에 📌 북마크 + 🔥 틀린 횟수로 합쳐진다.
 *
 * 두 종류의 값:
 * - 원본에서 오는 값 (문장·뜻·Chunk·출처 Day·틀린 횟수·북마크 여부) — 북마크 저장소·틀린 표현 보관함을 읽어 매번 다시 맞춘다
 *   (services/reviewItems/reconcile.ts). 원본 기록은 지우거나 바꾸지 않는다.
 * - 이 보관함이 가진 값 (숙련도·복습 예정일·복습 기록) — 복습 결과로만 바뀐다.
 *
 * 지우기는 표시(removedAt)만 남긴다 → 동기화로 합칠 때 되살아나지 않는다. 합치기 규칙: 항목별로 updatedAt이 늦은 쪽.
 */

export const REVIEW_ITEMS_KEY = 'reviewItems';

/** 0 새로·다시 틀림 · 1 익숙해지는 중 · 2 거의 외움 · 3 마스터 완료 */
export type MasteryLevel = 0 | 1 | 2 | 3;
export const MASTERY_MAX: MasteryLevel = 3;
export const MASTERY_LABEL: Record<MasteryLevel, string> = { 0: '새로·다시', 1: '익숙해지는 중', 2: '거의 외움', 3: '마스터 완료' };

export interface ReviewItem {
  /** `ri|` + 문장 비교 키 */
  id: string;
  /** 원문 (대화문 줄 영어) */
  sentence: string;
  /** 한글 뜻 */
  meaning: string;
  /** 핵심 표현 (대표 하나, 모르면 '') */
  coreChunk: string;
  /** 이 문장에서 아는 Chunk 전부 (대표 포함, 중요한 순) */
  chunks: string[];
  /** 드래그로 고른 부분 (북마크한 문장 일부, 없으면 '') */
  focus: string;
  /** 출처 Day (Day 자료가 아니면 null) */
  sourceDay: number | null;
  dialogueId: string | null;
  dialogueTitle: string;
  lineIds: string[];
  /** 틀린 횟수 (이 문장에서 틀린 표현들의 합) */
  wrongCount: number;
  isBookmarked: boolean;
  masteryLevel: MasteryLevel;
  /** 망각곡선 복습 예정일 (ISO) */
  nextReviewDate: string;
  /** 복습 간격 계산용 (scheduler) */
  review: ReviewState;
  /** 어떤 원본에서 왔는지 (북마크 id · 틀린 표현 id) */
  sources: { bookmarkIds: string[]; mistakeIds: string[] };
  /** 마지막으로 틀린 시각 — 이보다 새로 틀리면 숙련도를 0으로 */
  lastWrongAt: string | null;
  masteredAt: string | null;
  removedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const reviewItemIdOf = (sentence: string) => `ri|${normKey(sentence)}`;

export interface ReviewItemStore {
  /** 지우지 않은 항목 */
  list(): Promise<ReviewItem[]>;
  get(id: string): Promise<ReviewItem | null>;
  /** 전체 (지운 것 포함) — 맞추기용 */
  all(): Promise<Record<string, ReviewItem>>;
  /**
   * 맞추기 — 한 트랜잭션 안에서 현재 항목을 읽고 바뀐 항목만 저장 (그 사이 복습 결과를 덮어쓰지 않게).
   * fn 안에서는 appMeta의 다른 저장소(북마크·보관함)만 읽는다.
   */
  reconcile(fn: (items: Record<string, ReviewItem>) => Promise<ReviewItem[]>): Promise<ReviewItem[]>;
  /** 복습 결과 → 숙련도·다음 복습일 */
  rate(id: string, rating: Rating): Promise<ReviewItem | null>;
}

/**
 * 복습 결과 반영 (순수 함수)
 * - easy(통과): 숙련도 +1, 간격 다음 단계 · 3이 되면 마스터 완료
 * - hard(겨우): 숙련도 그대로, 간격 짧게
 * - wrong(실패): 숙련도 -1, 10분 뒤 다시
 */
export function rateItem(it: ReviewItem, rating: Rating, now: Date): ReviewItem {
  const review = applyRating(it.review, rating, now);
  const masteryLevel = (rating === 'easy' ? Math.min(MASTERY_MAX, it.masteryLevel + 1) : rating === 'wrong' ? Math.max(0, it.masteryLevel - 1) : it.masteryLevel) as MasteryLevel;
  const iso = now.toISOString();
  return {
    ...it,
    review,
    masteryLevel,
    nextReviewDate: review.nextReviewAt ?? iso,
    masteredAt: masteryLevel === MASTERY_MAX ? (it.masteredAt ?? iso) : null,
    updatedAt: iso,
  };
}

export function createReviewItemStore(db: StudyDatabase, now: () => Date = () => new Date()): ReviewItemStore {
  const read = async (): Promise<Record<string, ReviewItem>> => ({ ...(((await db.appMeta.get(REVIEW_ITEMS_KEY))?.value as { items?: Record<string, ReviewItem> } | undefined)?.items ?? {}) });
  const write = (fn: (items: Record<string, ReviewItem>) => boolean) =>
    db.transaction('rw', db.appMeta, async () => {
      const items = await read();
      if (fn(items)) await db.appMeta.put({ key: REVIEW_ITEMS_KEY, value: { version: 1, items } });
      return items;
    });
  return {
    async list() {
      return Object.values(await read())
        .filter((x) => !x.removedAt)
        .sort((a, b) => a.nextReviewDate.localeCompare(b.nextReviewDate) || b.createdAt.localeCompare(a.createdAt));
    },
    async get(id) {
      const it = (await read())[id];
      return it && !it.removedAt ? it : null;
    },
    all: read,
    reconcile: (fn) =>
      db.transaction('rw', db.appMeta, async () => {
        const items = await read();
        const changed = await fn({ ...items });
        if (changed.length) {
          for (const it of changed) items[it.id] = it;
          await db.appMeta.put({ key: REVIEW_ITEMS_KEY, value: { version: 1, items } });
        }
        return changed;
      }),
    async rate(id, rating) {
      let out: ReviewItem | null = null;
      await write((items) => {
        const it = items[id];
        if (!it || it.removedAt) return false;
        out = rateItem(it, rating, now());
        items[id] = out;
        return true;
      });
      return out;
    },
  };
}
