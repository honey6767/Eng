import { afterEach, describe, expect, it } from 'vitest';
import { StudyDatabase } from '@/db/database';
import { handleSync, memorySyncStore, type SyncStore } from '../../../server/sync/handler';
import { createSyncEngine, SyncHttpError, type SyncEngine, type SyncTransport } from './engine';
import { mergeRecords } from './merge';
import type { DialogueProgress, ReviewState, StudyLog, Video } from '@/types/models';

/** 서버 처리 함수를 그대로 부르는 가짜 네트워크 (JSON 왕복으로 실제와 같게) */
function memoryTransport(store: SyncStore): SyncTransport & { offline: boolean } {
  const t = {
    offline: false,
    async run(route: 'state' | 'pull' | 'push' | 'lock' | 'reset', input: { query?: URLSearchParams; body?: unknown }) {
      if (t.offline) throw new SyncHttpError(0, 'network', '오프라인');
      const r = handleSync(route, { query: input.query, body: input.body === undefined ? undefined : JSON.parse(JSON.stringify(input.body)) }, { store });
      const body = JSON.parse(JSON.stringify(r.body));
      if (r.status !== 200) throw new SyncHttpError(r.status, body.code, body.message, body.epoch);
      return body;
    },
    state: () => t.run('state', {}),
    pull: (since: number, epoch: number, skipDev: string) => t.run('pull', { query: new URLSearchParams({ since: String(since), epoch: String(epoch), skipDev, limit: '7' }) }),
    push: (req: unknown) => t.run('push', { body: req }),
    reset: (device: string) => t.run('reset', { body: { device, confirm: 'replace-server-with-this-device' } }),
    lock: (name: string, owner: string, opts: object) => t.run('lock', { body: { name, owner, ...opts } }),
  };
  return t as unknown as SyncTransport & { offline: boolean };
}

let n = 0;
const opened: { db: StudyDatabase; engine: SyncEngine }[] = [];
async function device(store: SyncStore, snaps: string[] = []) {
  n++;
  const db = new StudyDatabase(`sync-test-${n}`);
  await db.open();
  const transport = memoryTransport(store);
  const engine = createSyncEngine({ db, transport, stateDbName: `sync-test-state-${n}`, snapshot: async (r) => (snaps.push(r), 'snap') });
  opened.push({ db, engine });
  return { db, engine, transport };
}
afterEach(async () => {
  for (const o of opened.splice(0)) {
    o.engine.close();
    await o.db.delete();
  }
});

const iso = (m: number) => new Date(Date.UTC(2026, 11, 1, 0, m)).toISOString();
const video = (id: string, title: string, m = 0, extra: Partial<Video> = {}): Video =>
  ({ id, title, youtubeVideoId: `yt-${id}`, status: 'new', createdAt: iso(0), updatedAt: iso(m), playlistId: null, orderIndex: 0, randomOrderKey: 0.5, sources: [], ...extra }) as unknown as Video;
const log = (id: string): StudyLog => ({ id, timestamp: iso(1), date: '2026-12-01', activity: 'dialogue_step', itemType: 'dialogue', itemId: 'd1', isReview: false });
const progress = (step: DialogueProgress['highestCompletedStep'], m: number, results: DialogueProgress['stepResults'] = []): DialogueProgress => ({
  id: 'd1', dialogueId: 'd1', currentStep: 1, highestCompletedStep: step, stepResults: results, memorized: false, memorizedAt: null, blankMastery: {}, updatedAt: iso(m),
});

describe('기기 간 동기화', () => {
  it('첫 기기 올리기 → 둘째 기기 받기 → 양쪽 변경이 서로 전해진다', async () => {
    const store = memorySyncStore();
    const A = await device(store);
    const B = await device(store);
    await A.db.videos.bulkAdd([video('v1', 'One'), video('v2', 'Two')]);
    await A.db.studyLogs.bulkAdd(Array.from({ length: 12 }, (_, i) => log(`l${i}`)));
    await A.db.videos.add(video('s1', 'Sample', 0, { isSample: true }));

    expect((await A.engine.inspect()).suggested).toBe('upload');
    expect(await A.engine.join('upload')).toMatchObject({ kind: 'ok', pushed: 14 }); // 영상 2 + 기록 12 (샘플 제외)
    expect((await B.engine.inspect()).suggested).toBe('download');
    expect(await B.engine.join('download')).toMatchObject({ kind: 'ok' });
    expect((await B.db.videos.toArray()).map((v) => v.id).sort()).toEqual(['v1', 'v2']); // 샘플은 안 감
    expect(await B.db.studyLogs.count()).toBe(12);

    // B에서 바꾸고 지우고 추가 → A가 받음
    await B.db.videos.update('v1', { status: 'completed', updatedAt: iso(5) });
    await B.db.videos.delete('v2');
    await B.db.studyLogs.add(log('fromB'));
    expect(await B.engine.sync()).toMatchObject({ kind: 'ok', pushed: 3 });
    expect(await A.engine.sync()).toMatchObject({ kind: 'ok', pulled: 3 });
    expect((await A.db.videos.get('v1'))?.status).toBe('completed');
    expect(await A.db.videos.get('v2')).toBeUndefined();
    expect(await A.db.studyLogs.get('fromB')).toBeTruthy();
    expect(await A.db.videos.get('s1')).toBeTruthy(); // 이 기기 샘플은 그대로
    // 더 바뀐 게 없으면 아무것도 보내지 않음
    expect(await A.engine.sync()).toMatchObject({ kind: 'ok', pulled: 0, pushed: 0 });
  });

  it('같은 레코드를 두 기기가 동시에 바꾸면 합친다 (진도: 단계 기록 합침·높은 단계)', async () => {
    const store = memorySyncStore();
    const A = await device(store);
    const B = await device(store);
    await A.db.dialogueProgress.add(progress(1, 1, [{ step: 1, accuracy: 1, rating: 'easy', completedAt: iso(1) }]));
    await A.engine.join('upload');
    await B.engine.join('download');
    // 오프라인에서 각자 공부
    await A.db.dialogueProgress.put(progress(3, 10, [{ step: 1, accuracy: 1, rating: 'easy', completedAt: iso(1) }, { step: 3, accuracy: 1, rating: 'easy', completedAt: iso(10) }]));
    await B.db.dialogueProgress.put(progress(2, 12, [{ step: 1, accuracy: 1, rating: 'easy', completedAt: iso(1) }, { step: 2, accuracy: 0.6, rating: 'hard', completedAt: iso(12) }]));
    await A.engine.sync();
    expect(await B.engine.sync()).toMatchObject({ kind: 'ok', merged: 1 });
    await A.engine.sync();
    for (const d of [A.db, B.db]) {
      const p = await d.dialogueProgress.get('d1');
      expect(p?.highestCompletedStep).toBe(3);
      expect(p?.stepResults.map((r) => r.step)).toEqual([1, 3, 2]);
    }
  });

  it('보내는 사이 다른 기기가 먼저 바꾸면(서버 거절) 합쳐서 다시 보낸다', async () => {
    const store = memorySyncStore();
    const A = await device(store);
    const B = await device(store);
    await A.db.videos.add(video('v1', 'One', 0));
    await A.engine.join('upload');
    await B.engine.join('download');
    await A.db.videos.update('v1', { title: 'A edit', updatedAt: iso(3) });
    await A.engine.sync();
    // B는 받기 전에 바꿈 (더 나중 시각) → 받을 때 충돌 → 더 늦은 B 값이 남고 서버로 올라감
    await B.db.videos.update('v1', { title: 'B edit', updatedAt: iso(4) });
    await B.engine.sync();
    await A.engine.sync();
    expect((await A.db.videos.get('v1'))?.title).toBe('B edit');
    expect((await B.db.videos.get('v1'))?.title).toBe('B edit');
  });

  it('한꺼번에 많이 지워지면 보내기 전에 멈추고 확인을 기다린다 (서버 기록 보호)', async () => {
    const store = memorySyncStore();
    const A = await device(store);
    await A.db.studyLogs.bulkAdd(Array.from({ length: 40 }, (_, i) => log(`l${i}`)));
    await A.engine.join('upload');
    await A.db.studyLogs.clear();
    expect(await A.engine.sync()).toEqual({ kind: 'confirm_deletes', count: 40 });
    expect((await A.engine.getMeta()).pendingDeletes).toBe(40);
    expect((handleSync('state', {}, { store }).body as { count: number }).count).toBe(40); // 서버는 그대로
    expect(await A.engine.sync({ allowMassDelete: true })).toMatchObject({ kind: 'ok', pushed: 40 });
    expect((handleSync('state', {}, { store }).body as { count: number }).count).toBe(0);
  });

  it('둘 다 기록이 있을 때: 서버 기록 쓰기(이 기기는 안전 복사본) / 이 기기 기록으로 서버 새로 시작', async () => {
    const store = memorySyncStore();
    const snaps: string[] = [];
    const A = await device(store, snaps);
    const B = await device(store, snaps);
    const C = await device(store, snaps);
    await A.db.videos.add(video('a1', 'A only'));
    await A.engine.join('upload');
    await B.db.videos.add(video('b1', 'B only'));
    expect((await B.engine.inspect()).suggested).toBe('choose');
    expect(await B.engine.join('use_server')).toMatchObject({ kind: 'ok' });
    expect(snaps).toEqual(['before_sync_use_server']);
    expect((await B.db.videos.toArray()).map((v) => v.id)).toEqual(['a1']);

    await C.db.videos.add(video('c1', 'C only'));
    expect(await C.engine.join('use_local')).toMatchObject({ kind: 'ok' });
    expect(store.archived()).toBeGreaterThan(0);
    // A·B는 서버가 새로 시작된 것을 알아채고 다시 연결을 기다린다 (자동으로 지우거나 올리지 않음)
    expect(await A.engine.sync()).toEqual({ kind: 'needs_rejoin' });
    expect((await A.engine.getMeta()).needsRejoin).toBe(true);
    expect(await A.db.videos.get('a1')).toBeTruthy();
    expect(await A.engine.join('use_server')).toMatchObject({ kind: 'ok' });
    expect((await A.db.videos.toArray()).map((v) => v.id)).toEqual(['c1']);
  });

  it('오프라인이면 오류만 기록하고, 다시 연결되면 이어서 보낸다', async () => {
    const store = memorySyncStore();
    const A = await device(store);
    await A.engine.join('upload');
    await A.db.videos.add(video('v9', 'Offline'));
    A.transport.offline = true;
    expect(await A.engine.sync()).toMatchObject({ kind: 'error' });
    expect((await A.engine.getMeta()).lastError).toBe('오프라인');
    A.transport.offline = false;
    expect(await A.engine.sync()).toMatchObject({ kind: 'ok', pushed: 1 });
    expect((await A.engine.getMeta()).lastError).toBeNull();
  });

  it('동기화하지 않는 것: 샘플·기기별 처리 상태(appMeta 자동 생성 대기열, extractionJobs)', async () => {
    const store = memorySyncStore();
    const A = await device(store);
    const B = await device(store);
    await A.db.appMeta.bulkPut([{ key: 'prepState', value: { queue: ['x'] } }, { key: 'mistakeBox', value: { version: 1, items: {} } }]);
    await A.db.extractionJobs.add({ id: 'j1', videoId: 'v1' } as never);
    await A.engine.join('upload');
    await B.engine.join('download');
    expect(await B.db.appMeta.get('prepState')).toBeUndefined();
    expect(await B.db.appMeta.get('mistakeBox')).toBeTruthy();
    expect(await B.db.extractionJobs.count()).toBe(0);
  });

  it('바로 말하기 기록(speakStats)은 기기 사이에 항목별로 합치고, 오늘의 코스 표시(courseDay)는 이 기기에만', async () => {
    const store = memorySyncStore();
    const A = await device(store);
    const B = await device(store);
    const stat = (n: number, at: string) => ({ id: 'drift off', text: 'drift off', level: n, updatedAt: at });
    await A.db.appMeta.bulkPut([
      { key: 'speakStats', value: { version: 1, items: { 'drift off': stat(2, '2026-12-01T00:00:00.000Z') } } },
      { key: 'courseDay', value: { date: '2026-12-26', marks: { flip: 'done' } } },
    ]);
    await A.engine.join('upload');
    await B.engine.join('download');
    expect(await B.db.appMeta.get('courseDay')).toBeUndefined();
    expect(((await B.db.appMeta.get('speakStats'))?.value as { items: Record<string, { level: number }> }).items['drift off'].level).toBe(2);
    expect(mergeRecords('appMeta', { key: 'speakStats', value: { version: 1, items: { a: stat(1, '2026-12-02T00:00:00.000Z') } } }, { key: 'speakStats', value: { version: 1, items: { a: stat(3, '2026-12-03T00:00:00.000Z'), b: stat(0, '2026-12-01T00:00:00.000Z') } } })).toMatchObject({
      value: { items: { a: { level: 3 }, b: { level: 0 } } },
    });
  });

  it('잠금: 연결된 두 기기 중 하나만 같은 영상 작업을 잡는다', async () => {
    const store = memorySyncStore();
    const A = await device(store);
    const B = await device(store);
    expect(await A.engine.tryLock('prep:v1')).toBe(true); // 연결 전에는 그냥 진행
    await A.engine.join('upload');
    await B.engine.join('download');
    expect(await A.engine.tryLock('prep:v1')).toBe(true);
    expect(await B.engine.tryLock('prep:v1')).toBe(false);
    await A.engine.releaseLock('prep:v1');
    expect(await B.engine.tryLock('prep:v1')).toBe(true);
  });
});

describe('합치기 규칙', () => {
  it('한쪽이 지웠으면 남아 있는 쪽 / updatedAt이 늦은 쪽 / 복습은 최근 공부 / 보관함은 항목별', () => {
    expect(mergeRecords('videos', null, { id: 'x' })).toEqual({ id: 'x' });
    expect(mergeRecords('videos', { id: 'x', t: 1 }, null)).toEqual({ id: 'x', t: 1 });
    expect(mergeRecords('videos', { id: 'x', updatedAt: iso(5) }, { id: 'x', updatedAt: iso(3) })).toMatchObject({ updatedAt: iso(5) });
    const rs = (m: number, c: number) => ({ id: 'r', lastStudiedAt: iso(m), reviewCount: c }) as unknown as ReviewState;
    expect(mergeRecords('reviewStates', rs(1, 9) as never, rs(2, 1) as never)).toMatchObject({ reviewCount: 1 });
    const box = (items: Record<string, { updatedAt: string; n: number }>) => ({ key: 'mistakeBox', value: { version: 1, items } });
    expect(mergeRecords('appMeta', box({ a: { updatedAt: iso(5), n: 1 }, b: { updatedAt: iso(1), n: 1 } }), box({ b: { updatedAt: iso(2), n: 2 }, c: { updatedAt: iso(1), n: 3 } }))).toEqual(
      box({ a: { updatedAt: iso(5), n: 1 }, b: { updatedAt: iso(2), n: 2 }, c: { updatedAt: iso(1), n: 3 } }),
    );
  });
});
