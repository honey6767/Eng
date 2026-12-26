import { db } from '@/db/database';
import { createIndexedDbRepositories } from './indexeddb';
import { createBackupStore, createSnapshotStore } from './backupStore';
import { createExtractionStore } from './extractionStore';
import { createContentStore } from './contentStore';
import { createMistakeStore, readPracticeSources } from './mistakeStore';
import { createBookmarkStore } from './bookmarkStore';
import { createQuestionStore } from './questionStore';
import { createReviewItemStore } from './reviewItemStore';
import { createChatStore } from './chatStore';
import { createSituStore } from './situStore';
import { createDrillStore } from './drillStore';
import { createPoolStore } from './poolStore';
import { createCollectedMerge } from './collectedMerge';
import { createLineFix } from './lineFix';
import { createSpeakStore } from './speakStore';
import type { Repositories } from './types';

/**
 * 앱 전역 저장소 인스턴스.
 * Supabase로 이전할 때는 같은 Repositories 인터페이스의 구현을 만들어 여기서 교체한다.
 */
export const repos: Repositories = createIndexedDbRepositories(db);

export type { Repositories } from './types';

/** B0 — 백업·복원 (추가 전용 쓰기) / 임시 안전 복사본 (별도 저장소) */
export const backupStore = createBackupStore(db);
export const snapshotStore = createSnapshotStore();

/** B1-b — 자동 자막 추출 (새 테이블과 appMeta 'extractionRun'에만 쓰기) */
export const extractionStore = createExtractionStore(db);

/** 학습 콘텐츠(문장·Chunk)·통합 대화문 (추가 전용 쓰기 + 선택 표시) */
export const contentStore = createContentStore(db);

/** 틀린 표현 보관함 (appMeta 'mistakeBox' — 스키마 변경 없음) */
export const mistakeStore = createMistakeStore(db);

/** 북마크 문장 (appMeta 'reviewBookmarks' — 스키마 변경 없음) */
export const bookmarkStore = createBookmarkStore(db);

/** 문장 질문 (appMeta 'sentenceQuestions' — 스키마 변경 없음) */
export const questionStore = createQuestionStore(db);

/** 통합 복습 보관함 (appMeta 'reviewItems' — 북마크·틀린 표현을 하나로, 스키마 변경 없음) */
export const reviewItemStore = createReviewItemStore(db);

/** 오늘의 수다 기록 (appMeta 'chatSessions' — 스키마 변경 없음) */
export const chatStore = createChatStore(db);
export const situStore = createSituStore(db);
export const drillStore = createDrillStore(db);
/** 내 표현 풀 (appMeta 'myChunks'·'poolUsage' 동기화 · 'poolDraft' 이 기기만) */
export const poolStore = createPoolStore(db);
/** 내 청크 ↔ 북마크 같은 표현 합치기 */
export const collectedMerge = createCollectedMerge(db);
/** 대화문 줄 해석 고치기 → 북마크 원문 맞추기 · 알려 준 해석 수정 */
export const lineFix = createLineFix(db);
/** 🎤 바로 말하기 기록 · 오늘의 코스 */
export const speakStore = createSpeakStore(db);
export const practiceSources = (dialogueIds: string[]) => readPracticeSources(db, dialogueIds);
