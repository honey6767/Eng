/**
 * 학습 기록 동기화 서버 처리 (Durable Object·개발 서버 공용, 프레임워크 독립)
 *
 * - 레코드 내용은 해석하지 않고 그대로 보관한다 (표 이름 검사·크기 제한만).
 * - 바뀔 때마다 전체 번호(rev)를 하나씩 올린다. 기기는 '마지막으로 본 번호' 이후만 받아 간다.
 * - 보낼 때 기기가 본 번호(base)보다 서버 번호가 크면 다른 기기가 먼저 바꾼 것 → 덮어쓰지 않고 서버 값을 돌려준다
 *   (합치는 규칙은 앱이 정한다).
 * - 서버 기록을 이 기기 기록으로 바꿀 때(reset)는 지금 기록을 보관 표로 옮겨 두고(지우지 않음) epoch를 올린다.
 * - 모든 처리는 await 없이 한 번에 끝난다 → Durable Object 안에서 다른 요청이 끼어들지 못한다.
 */

import {
  SYNC_PULL_MAX_ROWS,
  SYNC_PUSH_MAX_BYTES,
  SYNC_PUSH_MAX_ROWS,
  SYNC_ROW_MAX_BYTES,
  SYNC_TABLES,
  type SyncPushResult,
  type SyncRow,
  type SyncTable,
} from '../../src/types/syncApi.ts';

export interface SyncMeta {
  rev: number;
  epoch: number;
  createdAt: number | null;
}

export interface SyncLock {
  name: string;
  holder: string;
  until: number;
}

/** 저장소 — 모든 메서드는 동기 (SQLite Durable Object와 같은 성질) */
export interface SyncStore {
  getMeta(): SyncMeta;
  setMeta(m: SyncMeta): void;
  get(t: string, id: string): SyncRow | null;
  put(row: SyncRow): void;
  /** r > since 를 r 오름차순으로 최대 limit개 */
  listSince(since: number, limit: number): SyncRow[];
  countLive(): number;
  /** 지금 기록을 보관 표로 옮기고 비운다 (지우지 않음) */
  archiveAndClear(epoch: number, at: number): void;
  getLock(name: string): SyncLock | null;
  putLock(l: SyncLock): void;
  deleteLock(name: string): void;
  clearLocks(): void;
}

export interface SyncHandlerResult {
  status: number;
  body: unknown;
}

const TABLES = new Set<string>(SYNC_TABLES);
const MAX_ID = 300;
const MAX_DEVICE = 100;
const PULL_MAX_BYTES = 4 * 1024 * 1024;
const LOCK_MAX_SEC = 900;

const bad = (message: string, code = 'bad_request', status = 400): SyncHandlerResult => ({ status, body: { ok: false, code, message } });
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const epochChanged = (epoch: number): SyncHandlerResult => ({
  status: 409,
  body: { ok: false, code: 'epoch_changed', message: '다른 기기가 서버 기록을 새로 시작했어요. 처음부터 다시 받아야 해요.', epoch },
});

export function handleSync(
  route: 'state' | 'pull' | 'push' | 'lock' | 'reset',
  input: { query?: URLSearchParams; body?: unknown },
  deps: { store: SyncStore; now?: () => number },
): SyncHandlerResult {
  const { store } = deps;
  const now = deps.now ?? (() => Date.now());
  const meta = store.getMeta();

  if (route === 'state') {
    return { status: 200, body: { ok: true, rev: meta.rev, count: store.countLive(), createdAt: meta.createdAt, epoch: meta.epoch } };
  }

  if (route === 'pull') {
    const q = input.query ?? new URLSearchParams();
    const since = Number(q.get('since') ?? '0');
    const epoch = Number(q.get('epoch') ?? 'NaN');
    if (!Number.isInteger(since) || since < 0) return bad('since 값이 올바르지 않아요.');
    if (!Number.isInteger(epoch)) return bad('epoch 값이 필요해요.');
    if (epoch !== meta.epoch) return epochChanged(meta.epoch);
    const limit = Math.min(SYNC_PULL_MAX_ROWS, Math.max(1, Number(q.get('limit') ?? SYNC_PULL_MAX_ROWS) || SYNC_PULL_MAX_ROWS));
    // skipDev: 그 기기가 보낸 레코드는 내용을 빼고 번호만 넘긴다 (자기 기록을 다시 받지 않게)
    const skipDev = q.get('skipDev') ?? '';
    const rows = store.listSince(since, limit + 1);
    const out: SyncRow[] = [];
    let bytes = 0;
    let until = since;
    let scanned = 0;
    for (const r of rows.slice(0, limit)) {
      if (skipDev && r.dev === skipDev) {
        until = r.r;
        scanned++;
        continue;
      }
      bytes += (r.d?.length ?? 0) + r.id.length + 40;
      if (out.length > 0 && bytes > PULL_MAX_BYTES) break;
      out.push(r);
      until = r.r;
      scanned++;
    }
    const more = scanned < rows.length;
    return { status: 200, body: { ok: true, rows: out, until, more, epoch: meta.epoch } };
  }

  const body = input.body as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return bad('요청 내용을 읽지 못했어요.');

  if (route === 'lock') {
    const { name, owner, ttlSec, release } = body as { name?: unknown; owner?: unknown; ttlSec?: unknown; release?: unknown };
    if (!isStr(name, 200) || !isStr(owner, MAX_DEVICE)) return bad('잠금 이름·기기 값이 필요해요.');
    const t = now();
    const cur = store.getLock(name);
    const live = cur && cur.until > t ? cur : null;
    if (release === true) {
      if (live && live.holder === owner) store.deleteLock(name);
      return { status: 200, body: { ok: true, acquired: false, holder: live && live.holder !== owner ? live.holder : null, until: null } };
    }
    if (live && live.holder !== owner) return { status: 200, body: { ok: true, acquired: false, holder: live.holder, until: live.until } };
    const sec = Math.min(LOCK_MAX_SEC, Math.max(10, Number(ttlSec) || 300));
    const until = t + sec * 1000;
    store.putLock({ name, holder: owner, until });
    return { status: 200, body: { ok: true, acquired: true, holder: owner, until } };
  }

  if (route === 'reset') {
    const { device, confirm } = body as { device?: unknown; confirm?: unknown };
    if (!isStr(device, MAX_DEVICE) || confirm !== 'replace-server-with-this-device') return bad('확인 문구가 맞지 않아요.');
    const epoch = meta.epoch + 1;
    store.archiveAndClear(meta.epoch, now());
    store.clearLocks();
    store.setMeta({ rev: meta.rev, epoch, createdAt: null });
    return { status: 200, body: { ok: true, epoch, rev: meta.rev } };
  }

  // push
  const { device, epoch, changes, force } = body as { device?: unknown; epoch?: unknown; changes?: unknown; force?: unknown };
  if (!isStr(device, MAX_DEVICE)) return bad('기기 값이 필요해요.');
  if (typeof epoch !== 'number' || !Number.isInteger(epoch)) return bad('epoch 값이 필요해요.');
  if (epoch !== meta.epoch) return epochChanged(meta.epoch);
  if (!Array.isArray(changes) || changes.length > SYNC_PUSH_MAX_ROWS) return bad(`한 번에 ${SYNC_PUSH_MAX_ROWS}개까지 보낼 수 있어요.`);
  let total = 0;
  for (const c of changes as Record<string, unknown>[]) {
    if (!c || typeof c !== 'object' || !TABLES.has(c.t as string) || !isStr(c.id, MAX_ID)) return bad('표 이름이나 id가 올바르지 않아요.');
    if (c.d !== null && typeof c.d !== 'string') return bad('내용 형식이 올바르지 않아요.');
    if (typeof c.d === 'string' && c.d.length > SYNC_ROW_MAX_BYTES) return bad('레코드 하나가 너무 커요.', 'too_large', 413);
    if (typeof c.base !== 'number' || !Number.isInteger(c.base) || c.base < 0) return bad('base 값이 올바르지 않아요.');
    total += (typeof c.d === 'string' ? c.d.length : 0) + 50;
  }
  if (total > SYNC_PUSH_MAX_BYTES) return bad('한 번에 보내는 내용이 너무 커요.', 'too_large', 413);

  const t = now();
  let rev = meta.rev;
  let createdAt = meta.createdAt;
  const results: SyncPushResult[] = [];
  for (const c of changes as { t: SyncTable; id: string; d: string | null; base: number }[]) {
    const cur = store.get(c.t, c.id);
    const curRev = cur?.r ?? 0;
    if (force !== true && curRev > c.base) {
      results.push({ t: c.t, id: c.id, ok: false, server: cur! });
      continue;
    }
    // 같은 내용이면 번호를 올리지 않는다 / 없는 레코드를 지우는 것은 기록하지 않는다
    if ((cur && cur.d === c.d) || (!cur && c.d === null)) {
      results.push({ t: c.t, id: c.id, ok: true, r: curRev });
      continue;
    }
    rev += 1;
    store.put({ t: c.t, id: c.id, d: c.d, r: rev, dev: device, at: t });
    if (createdAt === null && c.d !== null) createdAt = t;
    results.push({ t: c.t, id: c.id, ok: true, r: rev });
  }
  if (rev !== meta.rev || createdAt !== meta.createdAt) store.setMeta({ rev, epoch: meta.epoch, createdAt });
  return { status: 200, body: { ok: true, results, rev, epoch: meta.epoch } };
}

/** 개발 서버·테스트용 메모리 저장소 */
export function memorySyncStore(): SyncStore & { archived: () => number } {
  let meta: SyncMeta = { rev: 0, epoch: 1, createdAt: null };
  let rows = new Map<string, SyncRow>();
  const archive: (SyncRow & { epoch: number })[] = [];
  const locks = new Map<string, SyncLock>();
  const k = (t: string, id: string) => `${t}\u0000${id}`;
  return {
    getMeta: () => ({ ...meta }),
    setMeta: (m) => void (meta = { ...m }),
    get: (t, id) => {
      const r = rows.get(k(t, id));
      return r ? { ...r } : null;
    },
    put: (row) => void rows.set(k(row.t, row.id), { ...row }),
    listSince: (since, limit) =>
      [...rows.values()]
        .filter((r) => r.r > since)
        .sort((a, b) => a.r - b.r)
        .slice(0, limit)
        .map((r) => ({ ...r })),
    countLive: () => [...rows.values()].filter((r) => r.d !== null).length,
    archiveAndClear: (epoch) => {
      for (const r of rows.values()) archive.push({ ...r, epoch });
      rows = new Map();
    },
    getLock: (name) => locks.get(name) ?? null,
    putLock: (l) => void locks.set(l.name, { ...l }),
    deleteLock: (name) => void locks.delete(name),
    clearLocks: () => locks.clear(),
    archived: () => archive.length,
  };
}
