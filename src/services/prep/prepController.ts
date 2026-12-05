import type { DayExclusionResult, DayRestoreResult, PrepState } from '@/repositories/contentStore';
import { createId } from '@/utils/id';
import { currentDayDialogue } from './packService';
import { nextPacificMidnight } from '@/utils/pacific';
import { computeRows, processVideo, summarizeRows, type PrepDeps, type PrepRow, type PrepStage, type PrepSummary } from './prepRunner';

/** Gemini가 처리하다 실패한 경우 — 다음 영상도 줄줄이 실패하지 않게 대기열을 멈춘다 (사용자가 '이어서 만들기'를 누를 때까지) */
const SERVICE_FAIL_CODES = new Set(['gemini_failed', 'gemini_rejected', 'unknown']);

/**
 * 학습 자료 자동 생성 실행 관리 — 시작·멈춤·이어하기, 화면에 보여 줄 상태.
 * - 한 탭에서만 실행 (Web Locks 'mes-extraction' — 기존 자막 추출과 같은 잠금이라 둘이 동시에 돌지 않음)
 * - 앱을 열 때 resume(): 대기 중인 영상이나 진행 중이던 요청이 있으면 이어서
 * - 하루 한도로 멈췄으면 초기화 시각에 (앱이 열려 있으면) 자동으로 다시 시작
 * - 자동 준비 몫(하루 실제 요청 수)을 다 쓰면 자동 영상만 멈추고, 사용자가 직접 넣은 영상은 계속
 * - Google 한도 초과로 보류된 영상은 초기화 뒤 먼저, 1번만 이어서 (또 보류되면 실패로 두고 사용자가 다시 시도)
 * - Gemini 처리 실패는 그 영상만 실패로 두고(자동 재시도 없음) 대기열을 멈춘다
 */

export type PrepRunStatus =
  | { kind: 'idle' }
  | { kind: 'running'; videoId: string; title: string; stage: PrepStage; since: string; note?: string }
  | { kind: 'paused'; code: string; message: string; until: string | null; httpStatus: number | null }
  | { kind: 'other_tab' }
  | { kind: 'done' };

export interface PrepSnapshot {
  status: PrepRunStatus;
  summary: PrepSummary | null;
  rows: PrepRow[];
  state: PrepState | null;
}

export interface PrepControllerDeps extends PrepDeps {
  withLock?: (fn: () => Promise<void>, signal?: AbortSignal) => Promise<boolean>;
  /**
   * 기기 간 동기화를 켠 경우: 영상 작업을 시작하기 전에 다른 기기 기록을 받아 오고 그 영상을 잡는다.
   * false = 다른 기기가 지금 그 영상을 만드는 중 (잠시 뒤 다시 확인)
   */
  claimVideo?: (videoId: string) => Promise<boolean>;
  releaseVideo?: (videoId: string) => Promise<void>;
}

/** 다른 기기가 만드는 중일 때 다시 확인할 간격 */
const CLAIM_RETRY_MS = 30_000;
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });

const defaultLock = async (fn: () => Promise<void>, signal?: AbortSignal) => {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (!locks) {
    await fn();
    return true;
  }
  let got = false;
  try {
    await locks.request('mes-extraction', { signal }, async () => {
      got = true;
      await fn();
    });
  } catch {
    /* 멈춤 */
  }
  return got;
};

export function createPrepController(deps: PrepControllerDeps) {
  const withLock = deps.withLock ?? defaultLock;
  const now = deps.now ?? (() => new Date());
  let snapshot: PrepSnapshot = { status: { kind: 'idle' }, summary: null, rows: [], state: null };
  const listeners = new Set<(s: PrepSnapshot) => void>();
  let loop: Promise<void> | null = null;
  let abort: AbortController | null = null;
  let wakeTimer: ReturnType<typeof setTimeout> | null = null;

  const emit = (patch: Partial<PrepSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const l of listeners) l(snapshot);
  };
  const refresh = async () => {
    const [ov, state] = await Promise.all([deps.store.readPrepOverview(), deps.store.getPrep()]);
    const rows = computeRows(ov, state, { canLookupDuration: !!deps.lookupDuration });
    emit({ rows, summary: summarizeRows(rows), state });
    return { rows, state };
  };

  const scheduleWake = (until: string | null) => {
    if (wakeTimer) clearTimeout(wakeTimer);
    wakeTimer = null;
    if (!until) return;
    const ms = Date.parse(until) - now().getTime() + 5_000;
    if (ms > 0 && ms < 26 * 3_600_000) wakeTimer = setTimeout(() => void api.start(), ms);
  };

  async function runLoop(signal: AbortSignal) {
    while (!signal.aborted) {
      const { rows, state } = await refresh();
      const t = now().getTime();
      if (state.stopped) {
        emit({ status: { kind: 'paused', code: 'stopped', message: state.stopped.message, until: null, httpStatus: null } });
        return;
      }
      if (state.pausedUntil && Date.parse(state.pausedUntil) > t) {
        emit({ status: { kind: 'paused', code: state.pauseReason ?? 'daily_cap', message: state.pauseMessage ?? '', until: state.pausedUntil, httpStatus: null } });
        scheduleWake(state.pausedUntil);
        return;
      }
      const manual = new Set(state.manual ?? []);
      const held = state.held ?? {};
      const autoPaused = !!state.autoPausedUntil && Date.parse(state.autoPausedUntil) > t;
      const queued = rows.filter((r) => r.status === 'queued');
      const pickable = queued.filter((r) => !autoPaused || manual.has(r.video.id));
      // 한도 초과로 보류됐던 영상을 먼저 이어서
      const next = pickable.find((r) => (held[r.video.id] ?? 0) > 0) ?? pickable[0];
      if (!next) {
        if (queued.length && autoPaused) {
          emit({ status: { kind: 'paused', code: 'auto_cap', message: '오늘 자동 준비 몫을 다 썼어요. 직접 누르는 작업은 계속할 수 있어요.', until: state.autoPausedUntil!, httpStatus: null } });
          scheduleWake(state.autoPausedUntil!);
          return;
        }
        emit({ status: { kind: 'done' } });
        return;
      }
      const id = next.video.id;
      const auto = !manual.has(id);
      const since = now().toISOString();
      const retry = state.retry.includes(id);
      emit({ status: { kind: 'running', videoId: id, title: next.video.title, stage: next.stage, since } });
      if (deps.claimVideo) {
        // 다른 기기와 같은 영상을 동시에 만들지 않게 — 받아 온 기록으로 다시 확인한 뒤 시작
        if (!(await deps.claimVideo(id))) {
          emit({ status: { kind: 'running', videoId: id, title: next.video.title, stage: next.stage, since, note: '다른 기기에서 만드는 중이라 기다려요' } });
          await sleep(CLAIM_RETRY_MS, signal);
          continue;
        }
        const again = (await refresh()).rows.find((r) => r.video.id === id);
        if (!again || again.status !== 'queued' || again.stage !== next.stage) {
          await deps.releaseVideo?.(id);
          continue;
        }
      }
      const out = await (async () => {
        try {
          return await processVideo(next, deps, retry, (n) => emit({ status: { kind: 'running', videoId: id, title: next.video.title, stage: n.stage, since, note: n.note } }), signal, auto);
        } finally {
          // 결과를 먼저 올린 뒤 놓는다 (동기화를 켠 경우)
          await deps.releaseVideo?.(id);
        }
      })();
      const iso = now().toISOString();
      if (out.kind === 'pause') {
        if (out.code === 'cancelled') return;
        if (out.code === 'auto_cap') {
          // 자동 영상만 초기화 시각까지 멈춤 — 사용자가 넣은 영상이 있으면 계속
          await deps.store.updatePrep((s) => ({ ...s, autoPausedUntil: out.until ?? nextPacificMidnight(now().getTime()) }));
          continue;
        }
        const until = out.until ?? (out.code === 'daily_cap' || out.code === 'gemini_quota' ? iso : null);
        await deps.store.updatePrep((s) => {
          let next2: PrepState = { ...s, pausedUntil: until, pauseReason: out.code, pauseMessage: out.message };
          if (out.code === 'gemini_quota') {
            // 보류 1번째: 초기화 뒤 이어서 / 2번째: 더 이어서 보내지 않고 실패로 (사용자가 다시 시도)
            const heldNow = { ...(s.held ?? {}) };
            const n = (heldNow[id] ?? 0) + 1;
            if (n >= 2) {
              delete heldNow[id];
              const videos = { ...s.videos, [id]: { status: 'failed' as const, stage: next.stage === 'done' ? 'pack' : next.stage, error: { code: 'gemini_quota', message: `Gemini 한도 초과로 두 번 보류돼 자동으로 이어서 보내지 않아요. 초기화 시각 이후 '다시 시도'를 눌러 주세요. (${out.message})`, httpStatus: out.httpStatus }, attempts: (s.videos[id]?.attempts ?? 0) + 1, updatedAt: iso } };
              next2 = { ...next2, held: heldNow, videos, queue: s.queue.filter((x) => x !== id), retry: s.retry.filter((x) => x !== id), manual: (s.manual ?? []).filter((x) => x !== id) };
            } else next2 = { ...next2, held: { ...heldNow, [id]: n } };
          }
          return next2;
        });
        emit({ status: { kind: 'paused', code: out.code, message: out.message, until: out.until, httpStatus: out.httpStatus } });
        await refresh();
        scheduleWake(out.until);
        return;
      }
      const stop = out.kind === 'fail' && SERVICE_FAIL_CODES.has(out.code);
      await deps.store.updatePrep((s) => {
        const videos = { ...s.videos };
        const heldNow = { ...(s.held ?? {}) };
        delete heldNow[id];
        if (out.kind === 'ok') delete videos[id];
        else videos[id] = { status: out.skip ? 'skipped' : 'failed', stage: out.stage, error: { code: out.code, message: out.message, httpStatus: out.httpStatus }, attempts: (s.videos[id]?.attempts ?? 0) + 1, updatedAt: iso };
        return {
          ...s, videos, held: heldNow, retry: s.retry.filter((x) => x !== id), queue: s.queue.filter((x) => x !== id), manual: (s.manual ?? []).filter((x) => x !== id),
          ...(stop ? { stopped: { code: out.code, message: `Gemini 처리 실패로 자동 생성을 멈췄어요 (${next.video.title}). 실패한 영상은 자동으로 다시 보내지 않아요. 원인을 확인한 뒤 '이어서 만들기'를 눌러 주세요.`, at: iso } } : {}),
        };
      });
      if (stop) {
        await refresh();
        const st = (await deps.store.getPrep()).stopped!;
        emit({ status: { kind: 'paused', code: 'stopped', message: st.message, until: null, httpStatus: null } });
        return;
      }
    }
  }

  const api = {
    subscribe(fn: (s: PrepSnapshot) => void) {
      listeners.add(fn);
      fn(snapshot);
      return () => void listeners.delete(fn);
    },
    getSnapshot: () => snapshot,
    refresh,
    /** 대기열 실행 (이미 실행 중이면 그대로) */
    start(): Promise<void> {
      if (loop) return loop;
      abort = new AbortController();
      const signal = abort.signal;
      loop = (async () => {
        try {
          const got = await withLock(() => runLoop(signal), signal);
          if (!got && !signal.aborted) emit({ status: { kind: 'other_tab' } });
        } catch (e) {
          console.error(e);
          emit({ status: { kind: 'paused', code: 'app_error', message: `자료 생성 중 앱 오류로 멈췄어요: ${e instanceof Error ? e.message : String(e)}`, until: null, httpStatus: null } });
        } finally {
          loop = null;
          abort = null;
        }
      })();
      return loop;
    },
    async stop() {
      abort?.abort();
      await loop;
      emit({ status: { kind: 'idle' } });
    },
    /** 새로 등록한 영상·'학습 시작'한 영상을 대기열 앞에 넣고 시작 */
    async enqueue(ids: string[], opts: { manual?: boolean } = {}) {
      // Day 1~100 영상은 이 경로(등록·학습 시작·자막 다시 시도)로 넣지 않는다 — 'Day 자료 만들기'(makeDay)로만
      const videoIds = await withoutDays(ids);
      if (!videoIds.length) return;
      await deps.store.updatePrep((s) => ({
        ...s,
        queue: [...s.queue, ...videoIds.filter((id) => !s.queue.includes(id))],
        // 사용자가 직접 넣은 영상은 자동 준비 몫으로 세지 않는다
        manual: opts.manual ? [...new Set([...(s.manual ?? []), ...videoIds])] : (s.manual ?? []),
      }));
      await clearServerPause();
      void api.start();
    },
    /** '기존 영상 자료 만들기 시작' — 한 번 누르면 이후 자동 */
    async startAll() {
      await deps.store.updatePrep((s) => ({ ...s, allStarted: true }));
      await clearServerPause();
      void api.start();
    },
    /** '실패만 다시 시도' (videoIds 없으면 실패 전체) */
    async retryFailed(ids?: string[]) {
      const videoIds = ids ? await withoutDays(ids) : undefined;
      if (videoIds && !videoIds.length) return;
      // 전체 다시 시도는 화면에 '실패'로 보이는 영상만 (자막이 생겨 지난 일이 된 자막 단계 실패는 제외)
      // Day 1~100 영상은 각 영상의 'Day 자료 만들기'로만 다시 보낸다 (전체 다시 시도에 넣지 않음)
      const shown = videoIds ? null : new Set((await refresh()).rows.filter((r) => r.status === 'failed' && r.series === 'general').map((r) => r.video.id));
      await deps.store.updatePrep((s) => {
        const ids = videoIds ?? Object.entries(s.videos).filter(([id, v]) => v.status === 'failed' && shown!.has(id)).map(([id]) => id);
        const videos = { ...s.videos };
        const heldNow = { ...(s.held ?? {}) };
        for (const id of ids) {
          delete videos[id];
          delete heldNow[id];
        }
        // 다시 시도는 사용자가 누른 작업
        return { ...s, videos, held: heldNow, retry: [...new Set([...s.retry, ...ids])], manual: [...new Set([...(s.manual ?? []), ...ids])] };
      });
      await clearServerPause();
      void api.start();
    },
    /**
     * Day 1~100 영상의 'Day 자료 만들기' — 사용자가 누를 때만 (사용자 작업으로 셈).
     * 문장이 없는 영상이면 '지금 문장 찾기'·'다시 찾기' (같은 대기열, 사용자 작업으로 먼저)
     * 이미 Day 자료가 있으면 아무것도 하지 않는다. 예전 방식(자막·자료) 실패 기록은 지우지 않고 그대로 둔다
     */
    async makeDay(videoId: string): Promise<boolean> {
      const { rows } = await refresh();
      const row = rows.find((r) => r.video.id === videoId);
      if (!row || row.series !== 'day' || row.status === 'ready') return false;
      await deps.store.updatePrep((s) => {
        const videos = { ...s.videos };
        const heldNow = { ...(s.held ?? {}) };
        // 번호 문장 찾기 실패·건너뜀도 같은 버튼(다시 찾기)으로 다시 보낸다
        const hadFailure = videos[videoId]?.stage === 'dayuser' || videos[videoId]?.stage === 'daysentences';
        if (hadFailure) delete videos[videoId];
        delete heldNow[videoId];
        return {
          ...s, videos, held: heldNow,
          queue: s.queue.includes(videoId) ? s.queue : [...s.queue, videoId],
          manual: [...new Set([...(s.manual ?? []), videoId])],
          retry: hadFailure ? [...new Set([...s.retry, videoId])] : s.retry,
        };
      });
      await clearServerPause();
      void api.start();
      return true;
    },
    /**
     * Day 자료에서 문장 빼기·다시 넣기 (Day 1~100 영상, 사용자 문장만).
     * 요청이 대기·진행 중이거나 Day 자료가 이미 있으면 바꾸지 않는다. 문장·학습·복습 기록은 건드리지 않음
     */
    async setDayExcluded(videoId: string, sentenceId: string, excluded: boolean): Promise<DayExclusionResult | 'busy' | 'not_day'> {
      const { rows } = await refresh();
      const row = rows.find((r) => r.video.id === videoId);
      if (!row || row.series !== 'day') return 'not_day';
      // Day 자료가 있어도 바꿀 수 있다 (새로 만들 자료의 재료에만 영향). 요청 대기·진행 중에는 막는다
      const running = snapshot.status.kind === 'running' && snapshot.status.videoId === videoId;
      // 번호 문장 찾기 대기는 뺄 문장이 아직 없으니 막지 않는다 (저장소가 판단)
      if (running || (row.status === 'queued' && row.stage !== 'daysentences')) return 'busy';
      const r = await deps.store.setDayExcluded(videoId, sentenceId, excluded);
      await refresh();
      return r;
    },
    /**
     * 확인 필요 자막 번호 문장을 확인하고 Day 자료에 넣기 / 확인 취소 (Day 1~100 영상).
     * 요청이 대기·진행 중이거나 Day 자료가 이미 있으면 바꾸지 않는다. 문장·뺀 문장·학습·복습 기록은 건드리지 않음
     */
    async setDayReviewConfirmed(videoId: string, sentenceId: string, confirmed: boolean): Promise<DayExclusionResult | 'busy' | 'not_day'> {
      const { rows } = await refresh();
      const row = rows.find((r) => r.video.id === videoId);
      if (!row || row.series !== 'day') return 'not_day';
      // Day 자료가 있어도 확인할 수 있다 (새로 만들 자료의 재료에만 영향). 요청 대기·진행 중에는 막는다
      const running = snapshot.status.kind === 'running' && snapshot.status.videoId === videoId;
      if (running || (row.status === 'queued' && row.stage !== 'daysentences')) return 'busy';
      const r = await deps.store.setDayReviewConfirmed(videoId, sentenceId, confirmed);
      await refresh();
      return r;
    },
    /**
     * '기존 자료 보관하고 새로 만들기' (Day 1~100 영상, 현재 Day 자료가 있을 때만).
     * 작업 id: 같은 현재 자료에 대해 이미 있는 작업(실패해 다시 누름 등)이면 그 id를 다시 쓰고, 아니면 새로 발급한다.
     * 대기·진행 중이면 아무것도 바꾸지 않는다 (중복 클릭). 기존 자료는 새 자료 저장이 성공할 때만 보관된다
     */
    async rebuildDay(videoId: string): Promise<{ status: 'ok'; jobId: string; reused: boolean } | { status: 'busy' | 'not_day' | 'no_material' }> {
      const { rows } = await refresh();
      const row = rows.find((r) => r.video.id === videoId);
      if (!row || row.series !== 'day') return { status: 'not_day' };
      if (!row.hasMaterial) return { status: 'no_material' };
      const running = snapshot.status.kind === 'running' && snapshot.status.videoId === videoId;
      if (running || row.status === 'queued') return { status: 'busy' };
      const current = currentDayDialogue((await deps.store.readPrepOverview()).dialogues, videoId);
      if (!current) return { status: 'no_material' };
      const at = (deps.now ?? (() => new Date()))().toISOString();
      let out: { jobId: string; reused: boolean } = { jobId: '', reused: false };
      await deps.store.updatePrep((s) => {
        const prev = s.rebuild?.[videoId];
        const reused = !!prev && prev.fromDialogueId === current.id;
        const job = reused ? prev! : { jobId: (deps.newId ?? createId)(), fromDialogueId: current.id, createdAt: at };
        out = { jobId: job.jobId, reused };
        const videos = { ...s.videos };
        const hadFailure = videos[videoId]?.stage === 'dayuser';
        if (hadFailure) delete videos[videoId];
        const heldNow = { ...(s.held ?? {}) };
        delete heldNow[videoId];
        return {
          ...s, videos, held: heldNow,
          queue: s.queue.includes(videoId) ? s.queue : [...s.queue, videoId],
          manual: [...new Set([...(s.manual ?? []), videoId])],
          retry: hadFailure ? [...new Set([...s.retry, videoId])] : s.retry,
          rebuild: { ...(s.rebuild ?? {}), [videoId]: job },
        };
      });
      await clearServerPause();
      void api.start();
      return { status: 'ok', ...out };
    },
    /**
     * 보관 자료를 현재 자료로 되돌리기 (현재 자료는 보관). 아무것도 지우지 않는다.
     * 요청 대기·진행 중이면 막고, 성공하면 남아 있던 다시 만들기 작업(이전 현재 자료 기준)은 지운다
     */
    async restoreDay(videoId: string, archivedId: string): Promise<DayRestoreResult | 'busy' | 'not_day'> {
      const { rows } = await refresh();
      const row = rows.find((r) => r.video.id === videoId);
      if (!row || row.series !== 'day') return 'not_day';
      const running = snapshot.status.kind === 'running' && snapshot.status.videoId === videoId;
      if (running || row.status === 'queued') return 'busy';
      const current = currentDayDialogue((await deps.store.readPrepOverview()).dialogues, videoId);
      if (!current) return 'not_found';
      const r = await deps.store.restoreDayMaterial(videoId, archivedId, current.id, (deps.now ?? (() => new Date()))().toISOString());
      if (r === 'ok') {
        await deps.store.updatePrep((s) => {
          if (!s.rebuild?.[videoId] && s.videos[videoId]?.stage !== 'dayuser') return s;
          const rebuild = { ...(s.rebuild ?? {}) };
          delete rebuild[videoId];
          const videos = { ...s.videos };
          if (videos[videoId]?.stage === 'dayuser') delete videos[videoId];
          return { ...s, rebuild, videos };
        });
      }
      await refresh();
      return r;
    },
    /** Gemini 처리 실패로 멈춘 대기열을 사용자가 이어서 (실패한 영상은 다시 보내지 않음) */
    async continueQueue() {
      await clearServerPause();
      void api.start();
    },
    /** 앱을 열 때 — 할 일이 있으면 이어서 */
    async resume() {
      const { rows } = await refresh();
      if (rows.some((r) => r.status === 'queued')) void api.start();
    },
  };

  async function withoutDays(ids: string[]): Promise<string[]> {
    if (!ids.length) return ids;
    const { rows } = await refresh();
    const days = new Set(rows.filter((r) => r.series === 'day').map((r) => r.video.id));
    return ids.filter((id) => !days.has(id));
  }

  /** 사용자가 다시 시작하면: 하루 한도 멈춤은 초기화 시각까지 유지, 서버·연결 문제 멈춤은 풀고 다시 시도 */
  async function clearServerPause() {
    await deps.store.updatePrep((s) =>
      s.pausedUntil && Date.parse(s.pausedUntil) > now().getTime() && (s.pauseReason === 'daily_cap' || s.pauseReason === 'gemini_quota')
        ? { ...s, stopped: null }
        : { ...s, pausedUntil: null, pauseReason: null, pauseMessage: null, stopped: null },
    );
  }

  return api;
}

export type PrepController = ReturnType<typeof createPrepController>;
