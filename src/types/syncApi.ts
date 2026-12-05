/**
 * 기기 간 학습 기록 동기화 — 브라우저 ↔ 서버(/api/sync/*) 형식 (서버·앱 공용)
 *
 * 레코드 하나 = (표 이름, id, 내용 JSON). 서버는 내용을 해석하지 않고 그대로 보관하며,
 * 바뀔 때마다 전체에서 하나씩 늘어나는 번호(rev)를 붙인다. 지운 레코드는 내용 없이(d=null) 번호만 남긴다.
 */

export const SYNC_BASE_PATH = '/api/sync';
export const SYNC_PATHS = {
  state: `${SYNC_BASE_PATH}/state`,
  pull: `${SYNC_BASE_PATH}/pull`,
  push: `${SYNC_BASE_PATH}/push`,
  lock: `${SYNC_BASE_PATH}/lock`,
  reset: `${SYNC_BASE_PATH}/reset`,
} as const;

/** 동기화하는 표 — 기기마다 따로인 처리 상태(extractionJobs·aiRequests)는 넣지 않는다. appMeta는 정해진 키만 */
export const SYNC_TABLES = [
  'playlists',
  'videos',
  'transcripts',
  'expressionNotes',
  'keySentences',
  'dialogues',
  'dialogueCompositions',
  'expressions',
  'reviewStates',
  'dialogueProgress',
  'studyLogs',
  'appMeta',
  'learningItems',
  'dayAssignments',
  'studySessions',
  'dialogueDrafts',
  'extractionDrafts',
] as const;
export type SyncTable = (typeof SYNC_TABLES)[number];

/** 한 번에 보내는 최대 개수·크기 */
export const SYNC_PUSH_MAX_ROWS = 300;
export const SYNC_PUSH_MAX_BYTES = 4 * 1024 * 1024;
export const SYNC_ROW_MAX_BYTES = 1024 * 1024;
export const SYNC_PULL_MAX_ROWS = 500;

/** 서버가 보내는 레코드 */
export interface SyncRow {
  t: SyncTable;
  id: string;
  /** 내용 JSON 문자열 (지움 = null) */
  d: string | null;
  r: number;
  /** 마지막으로 바꾼 기기 */
  dev: string;
  /** 서버가 받은 시각 (ms) */
  at: number;
}

export interface SyncStateResponse {
  ok: true;
  rev: number;
  /** 지우지 않은 레코드 수 */
  count: number;
  /** 처음 기록을 받은 시각 (없으면 null = 비어 있음) */
  createdAt: number | null;
  /** 서버 기록을 처음부터 다시 시작한 횟수 — 기기는 이 값이 바뀌면 처음부터 다시 받는다 */
  epoch: number;
}

export interface SyncPullResponse {
  ok: true;
  rows: SyncRow[];
  /** 이번에 보낸 마지막 번호 (다음 since) */
  until: number;
  more: boolean;
  epoch: number;
}

export interface SyncPushChange {
  t: SyncTable;
  id: string;
  d: string | null;
  /** 이 기기가 마지막으로 본 서버 번호 (처음 = 0) */
  base: number;
}

export interface SyncPushRequest {
  device: string;
  epoch: number;
  changes: SyncPushChange[];
  /** 이 기기 기록으로 서버를 바꿀 때만 — 번호 비교 없이 덮어쓴다 */
  force?: boolean;
}

export type SyncPushResult =
  | { t: SyncTable; id: string; ok: true; r: number }
  /** 다른 기기가 먼저 바꿈 — 서버의 지금 값 */
  | { t: SyncTable; id: string; ok: false; server: SyncRow };

export interface SyncPushResponse {
  ok: true;
  results: SyncPushResult[];
  rev: number;
  epoch: number;
}

export interface SyncLockRequest {
  name: string;
  owner: string;
  /** 잠금 유지 시간 (초, 최대 900) — release=true면 푼다 */
  ttlSec?: number;
  release?: boolean;
}
export interface SyncLockResponse {
  ok: true;
  acquired: boolean;
  holder: string | null;
  until: number | null;
}

export interface SyncResetRequest {
  device: string;
  /** 실수 방지 문구 */
  confirm: 'replace-server-with-this-device';
}
export interface SyncResetResponse {
  ok: true;
  epoch: number;
  rev: number;
}

export type SyncErrorCode = 'bad_request' | 'too_large' | 'epoch_changed' | 'unavailable' | 'not_found';
export interface SyncErrorResponse {
  ok: false;
  code: SyncErrorCode | string;
  message: string;
  epoch?: number;
}
