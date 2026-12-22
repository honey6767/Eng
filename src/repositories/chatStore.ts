import type { StudyDatabase } from '@/db/database';
import type { Dialogue } from '@/types/models';

/**
 * 오늘의 수다 기록 — appMeta 'chatSessions' 한 레코드에 수다 한 번(세션)씩 (DB 스키마 변경 없음 · 백업·동기화 포함)
 * 동기화 합치기 규칙: 세션별로 updatedAt이 늦은 쪽 (services/sync/merge.ts)
 */
export const CHAT_KEY = 'chatSessions';

export type ChatNatural = 'great' | 'ok' | 'awkward';

export interface ChatFeedback {
  /** 이 말에서 쓴 오늘의 표현 */
  used: string[];
  natural: ChatNatural | null;
  corrected: string;
  tipKo: string;
  /** AI 피드백인지 (false = AI 없이 앱이 표현 사용만 확인) */
  ai: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'friend' | 'me';
  text: string;
  /** 친구 말의 한국어 뜻 */
  ko?: string;
  /** 앱 기본 대사인지 (AI가 아닌 첫 인사·AI 없이 이어 갈 때) */
  local?: boolean;
  /** 내 말에 대한 피드백 */
  feedback?: ChatFeedback;
  at: string;
}

export interface ChatSession {
  id: string;
  /** 로컬 날짜 YYYY-MM-DD */
  date: string;
  /** 오늘의 표현 (상단 배지) */
  chunks: string[];
  messages: ChatMessage[];
  /** 지금까지 쓴 오늘의 표현 (배지 ✓) */
  used: string[];
  maxTurns: number;
  /** 주제 대화 — 오늘의 주제 (예전 표현 배지 수다에는 없음) */
  topic?: { id: string; ko: string; en: string };
  /** 원어민 버전으로 다듬은 대화문 (아직 외우기에 저장 전) */
  polished?: Dialogue | null;
  /** '➕ 5단계 암기하기'로 외우기에 저장한 대화문 id */
  savedDialogueId?: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChatStore {
  list(): Promise<ChatSession[]>;
  get(id: string): Promise<ChatSession | undefined>;
  put(s: ChatSession): Promise<void>;
}

export function createChatStore(db: StudyDatabase): ChatStore {
  const read = async (): Promise<Record<string, ChatSession>> => ({ ...(((await db.appMeta.get(CHAT_KEY))?.value as { items?: Record<string, ChatSession> } | undefined)?.items ?? {}) });
  return {
    list: async () => Object.values(await read()).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    get: async (id) => (await read())[id],
    put: (s) =>
      db.transaction('rw', db.appMeta, async () => {
        const items = await read();
        items[s.id] = s;
        await db.appMeta.put({ key: CHAT_KEY, value: { version: 1, items } });
      }),
  };
}
