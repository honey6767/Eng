import { db } from '@/db/database';
import { backupStore, snapshotStore } from '@/repositories';
import { createSnapshot } from '@/services/backup/backupService';
import { createSyncEngine, type SyncMetaState, type SyncResult } from './engine';
import { httpSyncTransport } from './transport';

/** 앱 전역 동기화 엔진 — 학습 DB 구조는 그대로 두고, 맞춘 상태는 별도 DB(my-english-study-sync)에 둔다 */
export const syncEngine = createSyncEngine({
  db,
  transport: httpSyncTransport,
  snapshot: (reason) => createSnapshot(backupStore, snapshotStore, reason).catch(() => null),
});

export type { SyncMetaState, SyncResult, JoinMode, JoinInspection } from './engine';

// ── 화면에 보여 줄 상태 ──
export interface SyncView {
  meta: SyncMetaState | null;
  running: boolean;
  last: SyncResult | null;
}
let view: SyncView = { meta: null, running: false, last: null };
const viewListeners = new Set<(v: SyncView) => void>();
const emit = (patch: Partial<SyncView>) => {
  view = { ...view, ...patch };
  viewListeners.forEach((l) => l(view));
};
syncEngine.subscribe((meta) => emit({ meta }));
void syncEngine.getMeta().then((meta) => emit({ meta }));

export const syncView = {
  get: () => view,
  subscribe(l: (v: SyncView) => void) {
    viewListeners.add(l);
    return () => void viewListeners.delete(l);
  },
};

/** 동기화 한 번 (화면 상태 갱신 포함) */
export async function runSync(opts: { allowMassDelete?: boolean; full?: boolean } = {}): Promise<SyncResult> {
  emit({ running: true });
  try {
    const last = await syncEngine.sync(opts);
    if (last.kind !== 'busy') emit({ last });
    return last;
  } finally {
    emit({ running: false, meta: await syncEngine.getMeta() });
  }
}

export async function runJoin(mode: Parameters<typeof syncEngine.join>[0]): Promise<SyncResult> {
  emit({ running: true });
  try {
    const last = await syncEngine.join(mode);
    emit({ last });
    return last;
  } finally {
    emit({ running: false, meta: await syncEngine.getMeta() });
  }
}

// ── 자동 동기화: 앱을 열 때 · 기록이 바뀐 뒤 5초 · 화면에 있는 동안 1분마다 · 다시 볼 때 · 인터넷이 다시 연결될 때 ──
const LOCAL_CHANGE_DELAY_MS = 5_000;
const INTERVAL_MS = 60_000;
let started = false;

export function startAutoSync() {
  if (started || typeof window === 'undefined') return;
  started = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const go = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    void syncEngine.getMeta().then((m) => {
      if (m.joined && !m.needsRejoin && m.pendingDeletes === 0) void runSync();
    });
  };
  syncEngine.onLocalChange(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(go, LOCAL_CHANGE_DELAY_MS);
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') go();
  }, INTERVAL_MS);
  document.addEventListener('visibilitychange', go);
  window.addEventListener('online', go);
  go();
}

/** 자료 생성: 시작 전 다른 기기 기록을 받고 그 영상을 잡는다 / 끝나면 결과를 먼저 올린 뒤 놓는다 */
export async function claimPrepVideo(videoId: string): Promise<boolean> {
  const meta = await syncEngine.getMeta();
  if (!meta.joined || meta.needsRejoin) return true;
  await runSync();
  return syncEngine.tryLock(`prep:${videoId}`, 900);
}
export async function releasePrepVideo(videoId: string): Promise<void> {
  const meta = await syncEngine.getMeta();
  if (!meta.joined || meta.needsRejoin) return;
  await runSync();
  await syncEngine.releaseLock(`prep:${videoId}`);
}
