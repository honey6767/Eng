import { handleSync, type SyncLock, type SyncMeta, type SyncStore } from './handler.ts';
import type { SyncRow, SyncTable } from '../../src/types/syncApi.ts';

/**
 * 학습 기록 동기화 Durable Object (SQLite, Workers Free에서 사용 가능 — 결제 없음)
 *
 * - 이름이 고정된 객체 하나('sync-main')에 모든 기기의 기록을 둔다.
 * - SQLite 연산은 동기라 한 요청 처리 중 다른 요청이 끼어들지 못한다.
 * - 배포 설정: 바인딩 SYNC_STORE, 클래스 SyncHub를 new_sqlite_classes 마이그레이션으로 추가 (기존 AiLedger는 그대로).
 * - 서버 기록을 새로 시작(reset)해도 지금 기록은 records_archive 표로 옮겨 보관한다 (자동 삭제 없음).
 */

interface SqlCursor {
  toArray(): Record<string, unknown>[];
}
interface DoState {
  storage: { sql: { exec(query: string, ...bindings: unknown[]): SqlCursor } };
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
}

const toRow = (r: Record<string, unknown>): SyncRow => ({
  t: String(r.t) as SyncTable,
  id: String(r.id),
  d: r.d == null ? null : String(r.d),
  r: Number(r.r),
  dev: String(r.dev),
  at: Number(r.at),
});

export function sqliteSyncStore(sql: DoState['storage']['sql']): SyncStore {
  sql.exec('CREATE TABLE IF NOT EXISTS records (t TEXT NOT NULL, id TEXT NOT NULL, d TEXT, r INTEGER NOT NULL, dev TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (t, id))');
  sql.exec('CREATE INDEX IF NOT EXISTS records_r ON records (r)');
  sql.exec('CREATE TABLE IF NOT EXISTS records_archive (epoch INTEGER NOT NULL, archived_at INTEGER NOT NULL, t TEXT NOT NULL, id TEXT NOT NULL, d TEXT, r INTEGER NOT NULL, dev TEXT NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS locks (name TEXT PRIMARY KEY, holder TEXT NOT NULL, until INTEGER NOT NULL)');
  return {
    getMeta: (): SyncMeta => {
      const rows = sql.exec("SELECT v FROM meta WHERE k = 'meta'").toArray();
      if (!rows.length) return { rev: 0, epoch: 1, createdAt: null };
      const m = JSON.parse(String(rows[0].v)) as SyncMeta;
      return { rev: Number(m.rev) || 0, epoch: Number(m.epoch) || 1, createdAt: m.createdAt ?? null };
    },
    setMeta: (m) => void sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('meta', ?)", JSON.stringify(m)),
    get: (t, id) => {
      const rows = sql.exec('SELECT t, id, d, r, dev, at FROM records WHERE t = ? AND id = ?', t, id).toArray();
      return rows.length ? toRow(rows[0]) : null;
    },
    put: (row) => void sql.exec('INSERT OR REPLACE INTO records (t, id, d, r, dev, at) VALUES (?, ?, ?, ?, ?, ?)', row.t, row.id, row.d, row.r, row.dev, row.at),
    listSince: (since, limit) => sql.exec('SELECT t, id, d, r, dev, at FROM records WHERE r > ? ORDER BY r ASC LIMIT ?', since, limit).toArray().map(toRow),
    countLive: () => Number(sql.exec('SELECT COUNT(*) AS n FROM records WHERE d IS NOT NULL').toArray()[0]?.n ?? 0),
    archiveAndClear: (epoch, at) => {
      sql.exec('INSERT INTO records_archive (epoch, archived_at, t, id, d, r, dev, at) SELECT ?, ?, t, id, d, r, dev, at FROM records', epoch, at);
      sql.exec('DELETE FROM records');
    },
    getLock: (name): SyncLock | null => {
      const rows = sql.exec('SELECT name, holder, until FROM locks WHERE name = ?', name).toArray();
      return rows.length ? { name: String(rows[0].name), holder: String(rows[0].holder), until: Number(rows[0].until) } : null;
    },
    putLock: (l) => void sql.exec('INSERT OR REPLACE INTO locks (name, holder, until) VALUES (?, ?, ?)', l.name, l.holder, l.until),
    deleteLock: (name) => void sql.exec('DELETE FROM locks WHERE name = ?', name),
    clearLocks: () => void sql.exec('DELETE FROM locks'),
  };
}

const ROUTES = new Set(['state', 'pull', 'push', 'lock', 'reset']);

export class SyncHub {
  private store!: SyncStore;

  constructor(private readonly state: DoState) {
    void state.blockConcurrencyWhile(async () => {
      this.store = sqliteSyncStore(state.storage.sql);
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const route = url.pathname.replace(/^\//, '');
    if (!ROUTES.has(route)) return new Response(JSON.stringify({ ok: false, code: 'not_found', message: '없는 경로예요.' }), { status: 404 });
    const body = request.method === 'POST' ? await request.json().catch(() => null) : undefined;
    // body를 다 읽은 뒤에는 await 없이 처리한다
    const result = handleSync(route as 'state', { query: url.searchParams, body }, { store: this.store });
    return new Response(JSON.stringify(result.body), { status: result.status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }
}
