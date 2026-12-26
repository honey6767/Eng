import Dexie, { type Table } from 'dexie';
import type { StudyDatabase } from '@/db/database';
import {
  SYNC_PUSH_MAX_BYTES,
  SYNC_PUSH_MAX_ROWS,
  SYNC_TABLES,
  type SyncLockResponse,
  type SyncPullResponse,
  type SyncPushChange,
  type SyncPushRequest,
  type SyncPushResponse,
  type SyncResetResponse,
  type SyncRow,
  type SyncStateResponse,
  type SyncTable,
} from '@/types/syncApi';
import { createId } from '@/utils/id';
import { hashRecord, NULL_HASH } from './hash';
import { mergeRecords } from './merge';

/**
 * 기기 간 학습 기록 동기화 엔진
 *
 * 바뀐 것 찾기: 레코드마다 '마지막으로 서버와 맞춘 내용의 지문(base)'을 따로 저장해 두고(별도 DB — 학습 DB 구조는 그대로),
 * 지금 내용의 지문과 다르면 이 기기에서 바뀐 것이다. 앱의 어느 화면에서 바꿨든(복원 포함) 빠짐없이 찾는다.
 *
 * 한 번의 동기화
 *  1. 받기: 서버에서 마지막으로 본 번호 이후 바뀐 레코드를 받는다.
 *     이 기기에서 그 레코드를 안 바꿨으면 그대로 반영, 둘 다 바꿨으면 merge 규칙으로 합친다.
 *  2. 보내기: 이 기기에서 바뀐 레코드를 보낸다. 그사이 다른 기기가 먼저 바꿨으면 합쳐서 다시 보낸다.
 *  3. 한꺼번에 많이 지워졌으면(실수·초기화 가능성) 보내기 전에 멈추고 사용자에게 묻는다.
 *
 * 동기화하지 않는 것: 샘플 데이터, 기기별 처리 상태(extractionJobs·aiRequests·자동 생성 대기열 등 appMeta 대부분), 접근 코드.
 */

export const SYNC_STATE_DB_NAME = 'my-english-study-sync';
/** appMeta 중 동기화하는 키 — 나머지(자동 생성 대기열·요청 기록·스키마 정보)는 기기마다 따로 */
export const SYNCED_META_KEYS = new Set(['studyQueue', 'dayExclusions', 'dayReviewConfirmed', 'mistakeBox', 'reviewBookmarks', 'bookmarkExamples', 'sentenceQuestions', 'reviewItems', 'chatSessions', 'situPractices', 'drillSessions', 'myChunks', 'poolUsage', 'speakStats']);
/** 한 번에 이보다 많이(그리고 30% 넘게) 지워지면 보내기 전에 묻는다 */
export const MASS_DELETE_MIN = 20;
export const MASS_DELETE_RATIO = 0.3;

interface BaseRow {
  /** `${t}|${id}` */
  k: string;
  t: string;
  id: string;
  h: string;
  r: number;
}

export interface SyncMetaState {
  deviceId: string;
  joined: boolean;
  epoch: number;
  lastRev: number;
  joinedAt: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  /** 서버 기록이 새로 시작돼 다시 연결해야 함 */
  needsRejoin: boolean;
  /** 지우기 확인 대기 (개수) */
  pendingDeletes: number;
  /** 합치지 못하고 건너뛴 레코드 수 (같은 고유 키를 가진 다른 레코드가 이미 있음) */
  skipped: number;
}

class SyncStateDatabase extends Dexie {
  base!: Table<BaseRow, string>;
  meta!: Table<{ key: string; value: unknown }, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ base: 'k, t', meta: 'key' });
  }
}

export interface SyncTransport {
  state(): Promise<SyncStateResponse>;
  pull(since: number, epoch: number, skipDevice: string): Promise<SyncPullResponse>;
  push(req: SyncPushRequest): Promise<SyncPushResponse>;
  reset(device: string): Promise<SyncResetResponse>;
  lock(name: string, owner: string, opts: { ttlSec?: number; release?: boolean }): Promise<SyncLockResponse>;
}

export class SyncHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly epoch?: number,
  ) {
    super(message);
  }
}

export type SyncResult =
  | { kind: 'ok'; pulled: number; pushed: number; merged: number }
  | { kind: 'not_joined' }
  | { kind: 'busy' }
  | { kind: 'needs_rejoin' }
  | { kind: 'confirm_deletes'; count: number }
  | { kind: 'error'; message: string; auth: boolean };

export type JoinMode =
  /** 서버가 비어 있음 → 이 기기 기록을 올린다 */
  | 'upload'
  /** 이 기기에 학습 기록이 없음 → 서버 기록을 받는다 */
  | 'download'
  /** 둘 다 있음 → 이 기기 기록을 안전 복사본으로 남기고 서버 기록으로 바꾼다 */
  | 'use_server'
  /** 둘 다 있음 → 서버 기록을 서버 보관 표로 옮기고 이 기기 기록으로 서버를 새로 시작한다 */
  | 'use_local';

export interface JoinInspection {
  server: SyncStateResponse;
  /** 이 기기의 동기화 대상 학습 기록 수 (샘플·기본 설정 제외) */
  localCount: number;
  suggested: JoinMode | 'choose';
}

type Rec = Record<string, unknown>;

export interface SyncEngineDeps {
  db: StudyDatabase;
  transport: SyncTransport;
  stateDbName?: string;
  now?: () => Date;
  /** 지우거나 바꾸기 전에 안전 복사본 만들기 (만든 id) */
  snapshot?: (reason: string) => Promise<string | null>;
}

const keyOf = (t: string, id: string) => `${t}|${id}`;
const idOf = (t: SyncTable, rec: Rec) => String(t === 'appMeta' ? rec.key : rec.id);
const syncable = (t: SyncTable, rec: Rec | undefined | null): rec is Rec =>
  !!rec && (t === 'appMeta' ? SYNCED_META_KEYS.has(String(rec.key)) : rec.isSample !== true && typeof rec.id === 'string');

export function createSyncEngine(deps: SyncEngineDeps) {
  const { db, transport } = deps;
  const now = deps.now ?? (() => new Date());
  const sdb = new SyncStateDatabase(deps.stateDbName ?? SYNC_STATE_DB_NAME);
  const dirty = new Set<SyncTable>(SYNC_TABLES);
  const listeners = new Set<(m: SyncMetaState) => void>();
  const changeListeners = new Set<() => void>();
  let applying = 0;
  let running: Promise<SyncResult> | null = null;

  // 앱 어디서든 레코드가 바뀌면 그 표만 다시 비교하도록 표시 (쓰기는 하지 않음)
  for (const t of SYNC_TABLES) {
    const table = db.table(t);
    const mark = () => {
      dirty.add(t);
      if (!applying) changeListeners.forEach((l) => l());
    };
    table.hook('creating', mark);
    table.hook('updating', mark);
    table.hook('deleting', mark);
  }

  async function getMeta(): Promise<SyncMetaState> {
    const v = (await sdb.meta.get('state'))?.value as Partial<SyncMetaState> | undefined;
    const base: SyncMetaState = { deviceId: '', joined: false, epoch: 0, lastRev: 0, joinedAt: null, lastSyncAt: null, lastError: null, needsRejoin: false, pendingDeletes: 0, skipped: 0 };
    const m = { ...base, ...(v ?? {}) };
    if (!m.deviceId) {
      m.deviceId = createId();
      await sdb.meta.put({ key: 'state', value: m });
    }
    return m;
  }
  async function setMeta(patch: Partial<SyncMetaState>) {
    const m = { ...(await getMeta()), ...patch };
    await sdb.meta.put({ key: 'state', value: m });
    listeners.forEach((l) => l(m));
    return m;
  }

  async function readLocal(t: SyncTable): Promise<Rec[]> {
    const all = (await db.table(t).toArray()) as Rec[];
    return all.filter((r) => syncable(t, r));
  }

  async function localUserCount(): Promise<number> {
    let n = 0;
    for (const t of SYNC_TABLES) if (t !== 'appMeta') n += (await readLocal(t)).length;
    // 보관함·북마크 문장에 항목이 있으면 학습 기록으로 센다
    for (const key of ['mistakeBox', 'reviewBookmarks', 'sentenceQuestions']) {
      const box = (await db.appMeta.get(key))?.value as { items?: Record<string, unknown> } | undefined;
      n += Object.keys(box?.items ?? {}).length;
    }
    return n;
  }

  /** 받은 레코드를 이 기기에 반영 (표별로 한 번에). 고유 키가 겹치면 그 레코드만 건너뛴다 */
  async function applyLocal(ops: { t: SyncTable; id: string; rec: Rec | null }[]): Promise<number> {
    let skipped = 0;
    const byTable = new Map<SyncTable, { id: string; rec: Rec | null }[]>();
    for (const o of ops) {
      if (o.t === 'appMeta' && !SYNCED_META_KEYS.has(o.id)) continue;
      const arr = byTable.get(o.t) ?? [];
      arr.push(o);
      byTable.set(o.t, arr);
    }
    applying++;
    try {
      for (const [t, list] of byTable) {
        const table = db.table(t);
        const puts = list.filter((x) => x.rec).map((x) => x.rec!);
        const dels = list.filter((x) => !x.rec).map((x) => x.id);
        try {
          await db.transaction('rw', table, async () => {
            if (dels.length) await table.bulkDelete(dels);
            if (puts.length) await table.bulkPut(puts);
          });
        } catch {
          // 하나씩 다시 (고유 키 충돌 등은 그 레코드만 건너뜀)
          for (const id of dels) await table.delete(id).catch(() => skipped++);
          for (const rec of puts) await table.put(rec).catch(() => skipped++);
        }
        dirty.add(t);
      }
    } finally {
      applying--;
    }
    return skipped;
  }

  /** 1. 받기 */
  async function pullAll(meta: SyncMetaState): Promise<{ pulled: number; merged: number; skipped: number; lastRev: number }> {
    let since = meta.lastRev;
    let pulled = 0;
    let merged = 0;
    let skipped = 0;
    for (let guard = 0; guard < 10_000; guard++) {
      const page = await transport.pull(since, meta.epoch, meta.deviceId);
      if (page.rows.length) {
        const r = await applyIncoming(page.rows);
        pulled += page.rows.length;
        merged += r.merged;
        skipped += r.skipped;
      }
      since = page.until;
      await setMeta({ lastRev: since });
      if (!page.more) break;
    }
    return { pulled, merged, skipped, lastRev: since };
  }

  async function applyIncoming(rows: SyncRow[]): Promise<{ merged: number; skipped: number }> {
    const bases = await sdb.base.bulkGet(rows.map((r) => keyOf(r.t, r.id)));
    const ops: { t: SyncTable; id: string; rec: Rec | null }[] = [];
    const newBase: BaseRow[] = [];
    let merged = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!(SYNC_TABLES as readonly string[]).includes(row.t)) continue;
      const incoming = row.d == null ? null : (JSON.parse(row.d) as Rec);
      const local = ((await db.table(row.t).get(row.id)) as Rec | undefined) ?? null;
      const localRec = syncable(row.t, local) ? local : null;
      const hIn = hashRecord(incoming);
      const hLocal = hashRecord(localRec);
      const b = bases[i];
      newBase.push({ k: keyOf(row.t, row.id), t: row.t, id: row.id, h: hIn, r: row.r });
      if (hLocal === hIn) continue; // 이미 같음
      if (local && !localRec) continue; // 이 기기의 샘플·기기 전용 레코드와 id가 같음 — 건드리지 않음
      const localChanged = b ? b.h !== hLocal : localRec !== null;
      if (!localChanged) {
        ops.push({ t: row.t, id: row.id, rec: incoming });
      } else {
        // 둘 다 바뀜 → 합친 값 (서버 값과 다르면 다음 보내기에서 올라간다)
        const m = mergeRecords(row.t, localRec, incoming);
        merged++;
        if (hashRecord(m) !== hLocal) ops.push({ t: row.t, id: row.id, rec: m });
      }
    }
    const skipped = await applyLocal(ops);
    await sdb.base.bulkPut(newBase);
    return { merged, skipped };
  }

  /** 2. 이 기기에서 바뀐 레코드 찾기 */
  async function localChanges(all: boolean): Promise<{ changes: (SyncPushChange & { h: string })[]; deletes: number; liveBase: number }> {
    const tables = all ? [...SYNC_TABLES] : SYNC_TABLES.filter((t) => dirty.has(t));
    const changes: (SyncPushChange & { h: string })[] = [];
    let deletes = 0;
    let liveBase = 0;
    for (const t of tables) {
      dirty.delete(t);
      const [recs, bases] = await Promise.all([readLocal(t), sdb.base.where('t').equals(t).toArray()]);
      const baseById = new Map(bases.map((b) => [b.id, b]));
      const seen = new Set<string>();
      for (const rec of recs) {
        const id = idOf(t, rec);
        seen.add(id);
        const h = hashRecord(rec);
        const b = baseById.get(id);
        if (b && b.h === h) continue;
        changes.push({ t, id, d: JSON.stringify(rec), base: b?.r ?? 0, h });
      }
      for (const b of bases) {
        if (b.h === NULL_HASH) continue;
        liveBase++;
        if (seen.has(b.id)) continue;
        // 샘플·기기 전용으로 바뀐 레코드는 지운 것으로 보지 않는다
        const cur = (await db.table(t).get(b.id)) as Rec | undefined;
        if (cur) continue;
        changes.push({ t, id: b.id, d: null, base: b.r, h: NULL_HASH });
        deletes++;
      }
    }
    return { changes, deletes, liveBase };
  }

  async function pushChanges(meta: SyncMetaState, changes: (SyncPushChange & { h: string })[], force = false): Promise<{ pushed: number; conflicts: SyncRow[] }> {
    let pushed = 0;
    const conflicts: SyncRow[] = [];
    let i = 0;
    while (i < changes.length) {
      const batch: (SyncPushChange & { h: string })[] = [];
      let bytes = 0;
      while (i < changes.length && batch.length < SYNC_PUSH_MAX_ROWS) {
        const size = (changes[i].d?.length ?? 0) + 80;
        if (batch.length > 0 && bytes + size > SYNC_PUSH_MAX_BYTES * 0.85) break;
        batch.push(changes[i]);
        bytes += size;
        i++;
      }
      const res = await transport.push({ device: meta.deviceId, epoch: meta.epoch, force, changes: batch.map(({ t, id, d, base }) => ({ t, id, d, base })) });
      const newBase: BaseRow[] = [];
      res.results.forEach((r, j) => {
        const c = batch[j];
        if (r.ok) {
          if (r.r > 0 || c.d === null) newBase.push({ k: keyOf(c.t, c.id), t: c.t, id: c.id, h: c.h, r: r.r });
          pushed++;
        } else conflicts.push(r.server);
      });
      await sdb.base.bulkPut(newBase);
    }
    return { pushed, conflicts };
  }

  async function cycle(opts: { allowMassDelete?: boolean; full?: boolean }): Promise<SyncResult> {
    let meta = await getMeta();
    if (!meta.joined) return { kind: 'not_joined' };
    if (meta.needsRejoin) return { kind: 'needs_rejoin' };
    let pulled = 0;
    let pushed = 0;
    let merged = 0;
    let skipped = 0;
    try {
      const p = await pullAll(meta);
      pulled += p.pulled;
      merged += p.merged;
      skipped += p.skipped;
      meta = await getMeta();
      for (let round = 0; round < 3; round++) {
        const { changes, deletes, liveBase } = await localChanges(opts.full === true || round > 0);
        if (!opts.allowMassDelete && deletes >= MASS_DELETE_MIN && deletes > liveBase * MASS_DELETE_RATIO) {
          // 다시 비교하도록 표시를 남기고 멈춘다
          SYNC_TABLES.forEach((t) => dirty.add(t));
          await setMeta({ pendingDeletes: deletes });
          return { kind: 'confirm_deletes', count: deletes };
        }
        if (!changes.length) break;
        const r = await pushChanges(meta, changes);
        pushed += r.pushed;
        if (!r.conflicts.length) break;
        const m = await applyIncoming(r.conflicts);
        merged += m.merged;
        skipped += m.skipped;
      }
      await setMeta({ lastSyncAt: now().toISOString(), lastError: null, pendingDeletes: 0, skipped: (meta.skipped ?? 0) + skipped });
      return { kind: 'ok', pulled, pushed, merged };
    } catch (e) {
      if (e instanceof SyncHttpError && e.code === 'epoch_changed') {
        await setMeta({ needsRejoin: true, lastError: e.message });
        return { kind: 'needs_rejoin' };
      }
      const auth = e instanceof SyncHttpError && (e.status === 401 || e.code.startsWith('auth_'));
      const message = e instanceof Error ? e.message : '동기화하지 못했어요.';
      await setMeta({ lastError: message });
      return { kind: 'error', message, auth };
    }
  }

  /** 한 탭에서 한 번에 하나만 (다른 탭이 하고 있으면 건너뜀) */
  function exclusive(fn: () => Promise<SyncResult>): Promise<SyncResult> {
    if (running) return running;
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    const run = async (): Promise<SyncResult> => {
      if (!locks) return fn();
      let out: SyncResult = { kind: 'busy' };
      await locks.request('mes-sync', { ifAvailable: true }, async (lock) => {
        if (lock) out = await fn();
      });
      return out;
    };
    running = run().finally(() => (running = null));
    return running;
  }

  async function wipeLocalForDownload() {
    applying++;
    try {
      const keep = new Set(['initializedAt', 'schemaVersion', 'migrationLog', 'sampleSeededAt']);
      await db.transaction('rw', db.tables, async () => {
        for (const table of db.tables) {
          if (table.name === 'appMeta') {
            const keys = ((await table.toCollection().primaryKeys()) as string[]).filter((k) => !keep.has(k));
            await table.bulkDelete(keys);
          } else await table.clear();
        }
      });
    } finally {
      applying--;
    }
    await sdb.base.clear();
  }

  const api = {
    getMeta,
    subscribe(l: (m: SyncMetaState) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    /** 이 기기에서 기록이 바뀔 때 (동기화가 반영한 것은 제외) */
    onLocalChange(l: () => void) {
      changeListeners.add(l);
      return () => changeListeners.delete(l);
    },

    async inspect(): Promise<JoinInspection> {
      const [server, localCount] = await Promise.all([transport.state(), localUserCount()]);
      const suggested: JoinInspection['suggested'] = server.count === 0 ? 'upload' : localCount === 0 ? 'download' : 'choose';
      return { server, localCount, suggested };
    },

    /** 동기화 연결 (처음, 또는 서버 기록이 새로 시작된 뒤 다시) */
    join(mode: JoinMode): Promise<SyncResult> {
      return exclusive(async () => {
        try {
          const meta = await getMeta();
          const server = await transport.state();
          if (mode === 'upload' && server.count > 0) throw new Error('서버에 이미 기록이 있어요. 다시 확인해 주세요.');
          if (mode === 'download' && (await localUserCount()) > 0) throw new Error('이 기기에 학습 기록이 있어요. 어느 쪽 기록을 쓸지 골라 주세요.');
          if (mode === 'use_server' || mode === 'use_local') await deps.snapshot?.(mode === 'use_server' ? 'before_sync_use_server' : 'before_sync_use_local');
          await sdb.base.clear();
          SYNC_TABLES.forEach((t) => dirty.add(t));

          if (mode === 'use_local') {
            const reset = await transport.reset(meta.deviceId);
            const m = await setMeta({ joined: true, epoch: reset.epoch, lastRev: reset.rev, needsRejoin: false, joinedAt: now().toISOString(), lastError: null, pendingDeletes: 0, skipped: 0 });
            const { changes } = await localChanges(true);
            await pushChanges(m, changes, true);
          } else {
            if (mode === 'use_server') await wipeLocalForDownload();
            await setMeta({ joined: true, epoch: server.epoch, lastRev: 0, needsRejoin: false, joinedAt: now().toISOString(), lastError: null, pendingDeletes: 0, skipped: 0 });
          }
        } catch (e) {
          const message = e instanceof Error ? e.message : '연결하지 못했어요.';
          return { kind: 'error', message, auth: e instanceof SyncHttpError && e.status === 401 };
        }
        return cycle({ full: true, allowMassDelete: mode !== 'download' && mode !== 'use_server' ? false : true });
      });
    },

    sync(opts: { allowMassDelete?: boolean; full?: boolean } = {}): Promise<SyncResult> {
      return exclusive(() => cycle(opts));
    },

    /** 이 기기 동기화 끄기 — 학습 기록은 그대로, 맞춰 둔 표시만 지운다 (다시 켜면 연결 선택부터) */
    async disconnect() {
      await sdb.base.clear();
      await setMeta({ joined: false, epoch: 0, lastRev: 0, joinedAt: null, lastSyncAt: null, lastError: null, needsRejoin: false, pendingDeletes: 0, skipped: 0 });
      SYNC_TABLES.forEach((t) => dirty.add(t));
    },

    /** 자료 생성 작업 잠금 — 두 기기가 같은 영상을 동시에 만들지 않게. 연결 안 됨·서버 문제면 그냥 진행(true) */
    async tryLock(name: string, ttlSec = 600): Promise<boolean> {
      const meta = await getMeta();
      if (!meta.joined || meta.needsRejoin) return true;
      try {
        return (await transport.lock(name, meta.deviceId, { ttlSec })).acquired;
      } catch {
        return true;
      }
    },
    async releaseLock(name: string) {
      const meta = await getMeta();
      if (!meta.joined) return;
      await transport.lock(name, meta.deviceId, { release: true }).catch(() => undefined);
    },
    /** 테스트용 */
    close: () => sdb.close(),
  };
  return api;
}

export type SyncEngine = ReturnType<typeof createSyncEngine>;
