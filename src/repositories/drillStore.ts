import type { StudyDatabase } from '@/db/database';
import type { DrillTurnSpec } from '@/types/aiApi';

/**
 * 학습 마무리 훈련(청크 변형 & 연결고리 대화) 기록 — appMeta 'drillSessions' 한 레코드에 훈련 한 번씩 (DB 스키마 변경 없음 · 백업·동기화 포함)
 * 동기화 합치기 규칙: 훈련별로 updatedAt이 늦은 쪽 (services/sync/merge.ts)
 */
export const DRILL_KEY = 'drillSessions';

export interface DrillTurn extends DrillTurnSpec {
  friendEn: string;
  friendKo: string;
  hintKo: string;
  /** 모범 답 (AI 미션일 때만, 앱 기본 미션은 '') */
  modelEn: string;
}

/** 앱이 직접 확인한 것 (null = 앱이 확인할 수 없는 조건) */
export interface DrillLocalCheck {
  usedChunk: boolean;
  connector: boolean | null;
  form: boolean | null;
  tense: boolean | null;
}

export interface DrillResult {
  usedChunk: boolean;
  /** 미션 조건(시제·형태·연결고리)을 지켰는지 — AI 채점이 아니면 앱 확인으로 알 수 있을 때만 */
  missionOk: boolean | null;
  natural: 'great' | 'ok' | 'awkward' | null;
  corrected: string;
  native: string;
  noteKo: string;
  local: DrillLocalCheck;
}

export interface DrillGrade {
  ai: boolean;
  results: DrillResult[];
  summaryKo: string;
  at: string;
}

export interface DrillSession {
  id: string;
  /** 로컬 날짜 YYYY-MM-DD */
  date: string;
  source: { kind: 'dialogue' | 'item'; id: string; title: string };
  chunks: { text: string; meaningKo: string }[];
  topicKo: string;
  turns: DrillTurn[];
  /** AI가 만든 미션인지 (false = 앱 기본 미션) */
  aiMissions: boolean;
  answers: string[];
  grade: DrillGrade | null;
  /** '오늘의 학습 완료' 도장 */
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DrillStore {
  list(): Promise<DrillSession[]>;
  get(id: string): Promise<DrillSession | undefined>;
  put(s: DrillSession): Promise<void>;
}

export function createDrillStore(db: StudyDatabase): DrillStore {
  const read = async (): Promise<Record<string, DrillSession>> => ({ ...(((await db.appMeta.get(DRILL_KEY))?.value as { items?: Record<string, DrillSession> } | undefined)?.items ?? {}) });
  return {
    list: async () => Object.values(await read()).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    get: async (id) => (await read())[id],
    put: (s) =>
      db.transaction('rw', db.appMeta, async () => {
        const items = await read();
        items[s.id] = s;
        await db.appMeta.put({ key: DRILL_KEY, value: { version: 1, items } });
      }),
  };
}
