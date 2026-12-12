import type { StudyDatabase } from '@/db/database';

/**
 * 다른 상황 대화문 완성 기록 — appMeta 'situPractices' 한 레코드에 연습 한 번씩 (DB 스키마 변경 없음 · 백업·동기화 포함)
 * 동기화 합치기 규칙: 연습별로 updatedAt이 늦은 쪽 (services/sync/merge.ts)
 */
export const SITU_KEY = 'situPractices';

export type SituVerdict = 'great' | 'ok' | 'wrong';

export interface SituFix {
  /** 학습자 답에 있던 글자 (빠뜨린 것이면 '') */
  wrong: string;
  right: string;
  whyKo: string;
}

export interface SituCheck {
  answer: string;
  /** AI 첨삭이 아니면 null (앱은 표현을 썼는지만 확인) */
  verdict: SituVerdict | null;
  usedChunk: boolean;
  corrected: string;
  fixes: SituFix[];
  better: string;
  commentKo: string;
  ai: boolean;
  at: string;
}

export interface SituPractice {
  id: string;
  /** 통합 보관함 항목 id (ri|…) */
  itemId: string;
  chunk: string;
  meaningKo: string;
  /** 처음 배운 문장 */
  sentence: string;
  situationKo: string;
  lines: { speaker: 'A' | 'B'; en: string; ko: string }[];
  /** 빈칸 줄 (lines 안 위치) — 그 줄의 en이 모범 답 */
  blankIndex: number;
  hintKo: string;
  /** 쓴 답과 첨삭 (다시 쓰면 뒤에 추가) */
  checks: SituCheck[];
  createdAt: string;
  updatedAt: string;
}

export interface SituStore {
  list(): Promise<SituPractice[]>;
  get(id: string): Promise<SituPractice | undefined>;
  put(p: SituPractice): Promise<void>;
}

export function createSituStore(db: StudyDatabase): SituStore {
  const read = async (): Promise<Record<string, SituPractice>> => ({ ...(((await db.appMeta.get(SITU_KEY))?.value as { items?: Record<string, SituPractice> } | undefined)?.items ?? {}) });
  return {
    list: async () => Object.values(await read()).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    get: async (id) => (await read())[id],
    put: (p) =>
      db.transaction('rw', db.appMeta, async () => {
        const items = await read();
        items[p.id] = p;
        await db.appMeta.put({ key: SITU_KEY, value: { version: 1, items } });
      }),
  };
}
