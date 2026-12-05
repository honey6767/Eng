import { describe, expect, it } from 'vitest';
import { handleSync, memorySyncStore, type SyncStore } from './handler';
import { sqliteSyncStore } from './durableObject';
import type { SyncPullResponse, SyncPushResponse, SyncStateResponse } from '../../src/types/syncApi';

/** node:sqlite로 Durable Object SQL 흉내 (exec(query, ...bindings).toArray()) */
async function sqliteStore(): Promise<SyncStore | null> {
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(':memory:');
    return sqliteSyncStore({
      exec(query: string, ...bindings: unknown[]) {
        const st = db.prepare(query);
        const isRead = /^\s*SELECT/i.test(query);
        const rows = isRead ? (st.all(...(bindings as never[])) as Record<string, unknown>[]) : (st.run(...(bindings as never[])), []);
        return { toArray: () => rows };
      },
    });
  } catch {
    return null;
  }
}

const push = (store: SyncStore, body: unknown) => handleSync('push', { body }, { store }) as { status: number; body: SyncPushResponse };
const pull = (store: SyncStore, since: number, epoch = 1, limit?: number) =>
  handleSync('pull', { query: new URLSearchParams({ since: String(since), epoch: String(epoch), ...(limit ? { limit: String(limit) } : {}) }) }, { store }) as { status: number; body: SyncPullResponse };

async function suite(name: string, make: () => Promise<SyncStore | null>) {
  describe(`동기화 서버 (${name})`, () => {
    it('빈 상태 → 보내기 → 받기 (번호가 하나씩 올라감)', async () => {
      const store = (await make())!;
      expect((handleSync('state', {}, { store }).body as SyncStateResponse)).toMatchObject({ rev: 0, count: 0, createdAt: null, epoch: 1 });
      const r = push(store, { device: 'A', epoch: 1, changes: [{ t: 'videos', id: 'v1', d: '{"a":1}', base: 0 }, { t: 'studyLogs', id: 'l1', d: '{}', base: 0 }] });
      expect(r.status).toBe(200);
      expect(r.body.results).toEqual([{ t: 'videos', id: 'v1', ok: true, r: 1 }, { t: 'studyLogs', id: 'l1', ok: true, r: 2 }]);
      const p = pull(store, 0);
      expect(p.body.rows.map((x) => [x.t, x.id, x.r, x.dev])).toEqual([['videos', 'v1', 1, 'A'], ['studyLogs', 'l1', 2, 'A']]);
      expect(p.body.until).toBe(2);
      expect(pull(store, 2).body.rows).toEqual([]);
      expect((handleSync('state', {}, { store }).body as SyncStateResponse).count).toBe(2);
    });

    it('다른 기기가 먼저 바꾼 레코드는 덮어쓰지 않고 서버 값을 돌려준다', async () => {
      const store = (await make())!;
      push(store, { device: 'A', epoch: 1, changes: [{ t: 'videos', id: 'v1', d: '"a1"', base: 0 }] });
      push(store, { device: 'B', epoch: 1, changes: [{ t: 'videos', id: 'v1', d: '"b1"', base: 1 }] });
      const stale = push(store, { device: 'A', epoch: 1, changes: [{ t: 'videos', id: 'v1', d: '"a2"', base: 1 }] });
      expect(stale.body.results[0]).toMatchObject({ ok: false, server: { d: '"b1"', r: 2, dev: 'B' } });
      // 같은 내용은 번호를 올리지 않음
      const same = push(store, { device: 'A', epoch: 1, changes: [{ t: 'videos', id: 'v1', d: '"b1"', base: 2 }] });
      expect(same.body.results[0]).toEqual({ t: 'videos', id: 'v1', ok: true, r: 2 });
      expect(same.body.rev).toBe(2);
    });

    it('지우기는 내용 없이 번호만 남고, 없는 레코드 지우기는 기록하지 않는다', async () => {
      const store = (await make())!;
      push(store, { device: 'A', epoch: 1, changes: [{ t: 'videos', id: 'v1', d: '1', base: 0 }] });
      const del = push(store, { device: 'A', epoch: 1, changes: [{ t: 'videos', id: 'v1', d: null, base: 1 }, { t: 'videos', id: 'nope', d: null, base: 0 }] });
      expect(del.body.results).toEqual([{ t: 'videos', id: 'v1', ok: true, r: 2 }, { t: 'videos', id: 'nope', ok: true, r: 0 }]);
      expect(pull(store, 1).body.rows).toMatchObject([{ id: 'v1', d: null, r: 2 }]);
      expect((handleSync('state', {}, { store }).body as SyncStateResponse).count).toBe(0);
    });

    it('나눠 받기 (limit·more)', async () => {
      const store = (await make())!;
      push(store, { device: 'A', epoch: 1, changes: Array.from({ length: 7 }, (_, i) => ({ t: 'studyLogs', id: `l${i}`, d: '{}', base: 0 })) });
      const a = pull(store, 0, 1, 3);
      expect(a.body).toMatchObject({ until: 3, more: true });
      const b = pull(store, a.body.until, 1, 3);
      const c = pull(store, b.body.until, 1, 3);
      expect([...a.body.rows, ...b.body.rows, ...c.body.rows].map((r) => r.id)).toEqual(['l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6']);
      expect(c.body.more).toBe(false);
    });

    it('잘못된 표 이름·형식은 거부 (아무것도 저장하지 않음)', async () => {
      const store = (await make())!;
      expect(push(store, { device: 'A', epoch: 1, changes: [{ t: 'extractionJobs', id: 'x', d: '{}', base: 0 }] }).status).toBe(400);
      expect(push(store, { device: 'A', epoch: 1, changes: [{ t: 'videos', id: 'x', d: 5, base: 0 }] }).status).toBe(400);
      expect(push(store, { device: '', epoch: 1, changes: [] }).status).toBe(400);
      expect(push(store, { device: 'A', epoch: 1, changes: [{ t: 'videos', id: 'x', d: 'x'.repeat(1024 * 1024 + 1), base: 0 }] }).status).toBe(413);
      expect((handleSync('state', {}, { store }).body as SyncStateResponse).rev).toBe(0);
    });

    it('서버 새로 시작(reset): 지금 기록은 보관하고 epoch를 올림, 예전 epoch 요청은 409', async () => {
      const store = (await make())!;
      push(store, { device: 'A', epoch: 1, changes: [{ t: 'videos', id: 'v1', d: '1', base: 0 }] });
      expect(handleSync('reset', { body: { device: 'B', confirm: 'nope' } }, { store }).status).toBe(400);
      const r = handleSync('reset', { body: { device: 'B', confirm: 'replace-server-with-this-device' } }, { store });
      expect(r.body).toMatchObject({ ok: true, epoch: 2 });
      expect(pull(store, 0, 1).status).toBe(409);
      expect(push(store, { device: 'A', epoch: 1, changes: [] }).status).toBe(409);
      expect(pull(store, 0, 2).body.rows).toEqual([]);
      // force: 번호 비교 없이 기록
      const f = push(store, { device: 'B', epoch: 2, force: true, changes: [{ t: 'videos', id: 'v1', d: '2', base: 0 }] });
      expect(f.body.results[0]).toMatchObject({ ok: true, r: 2 });
      expect((handleSync('state', {}, { store }).body as SyncStateResponse)).toMatchObject({ epoch: 2, count: 1 });
    });

    it('잠금: 다른 기기가 잡고 있으면 못 잡고, 시간이 지나거나 풀면 잡을 수 있다', async () => {
      const store = (await make())!;
      let t = 1_000_000;
      const lock = (body: unknown) => handleSync('lock', { body }, { store, now: () => t }).body as { acquired: boolean; holder: string | null };
      expect(lock({ name: 'prep:v1', owner: 'A', ttlSec: 60 })).toMatchObject({ acquired: true });
      expect(lock({ name: 'prep:v1', owner: 'B', ttlSec: 60 })).toMatchObject({ acquired: false, holder: 'A' });
      expect(lock({ name: 'prep:v1', owner: 'A', ttlSec: 60 })).toMatchObject({ acquired: true });
      t += 61_000;
      expect(lock({ name: 'prep:v1', owner: 'B', ttlSec: 60 })).toMatchObject({ acquired: true });
      lock({ name: 'prep:v1', owner: 'A', release: true }); // 남의 잠금은 못 품
      expect(lock({ name: 'prep:v1', owner: 'A', ttlSec: 60 })).toMatchObject({ acquired: false, holder: 'B' });
      lock({ name: 'prep:v1', owner: 'B', release: true });
      expect(lock({ name: 'prep:v1', owner: 'A', ttlSec: 60 })).toMatchObject({ acquired: true });
    });
  });
}

await suite('메모리', async () => memorySyncStore());
const sqlite = await sqliteStore();
if (sqlite) await suite('SQLite', sqliteStore);
else it.skip('SQLite (node:sqlite 없음)', () => {});

it('reset은 지금 기록을 보관 표로 옮긴다 (지우지 않음)', () => {
  const store = memorySyncStore();
  push(store, { device: 'A', epoch: 1, changes: [{ t: 'videos', id: 'v1', d: '1', base: 0 }, { t: 'videos', id: 'v2', d: '2', base: 0 }] });
  handleSync('reset', { body: { device: 'A', confirm: 'replace-server-with-this-device' } }, { store });
  expect(store.archived()).toBe(2);
});
