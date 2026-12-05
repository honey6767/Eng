import type { ContentStore, PrepOverview, PrepState, PrepVideoState } from '@/repositories/contentStore';
import type { ExtractionStore } from '@/repositories/extractionStore';
import type { AiClient } from '@/services/integrations/aiClient';
import type { Expression, Video } from '@/types/models';
import { markApplied, runAiTask } from '@/services/ai/taskRunner';
import { autoApplyPending, retryJob } from '@/services/extraction/manage';
import { makeJob, POLL_MS, RETRY_MS, stepJob } from '@/services/extraction/runner';
import { hasContent, seriesOf, transcriptText } from '@/services/content/contentService';
import { parseDayNumber } from '@/db/upgradeV2toV3';
import { createId } from '@/utils/id';
import { daySentenceProblem, daySeriesOf, excludedSetOf, includedDaySentences, materializeSubtitleCandidates, reuseExistingSentences, withSubtitleCandidates } from '@/services/days/daySeries';
import { currentTranscriptOf } from '@/services/days/numberedSentences';
import { nextPacificMidnight } from '@/utils/pacific';
import { buildDaySentencesRequest, hasDaySentences, validateDaySentences, videoSentenceRecords } from '@/services/days/daySentencesAi';
import { aiSentencesOf, buildDayPackRequest, buildDayUserRequest, buildPackRequest, daySentenceMap, hasDayDialogue, planPack, validateDayPack, validatePack } from './packService';

/**
 * 학습 자료 자동 생성 대기열 — 한 번에 한 영상씩, 앱이 열려 있는 동안 백그라운드로.
 *
 * 영상 1개의 단계 (이미 있는 단계는 건너뜀 = 누락분만 보완)
 *  ① 자막: 기기에 저장된 자막 → 없으면 AI 자막 (기존 자막 추출과 같은 작업·같은 요청 식별자 규칙)
 *  ② 학습 자료: 문장이 없으면 pack(자막 → 문장·Chunk·공통 Chunk·Day 대화문), 문장이 있으면 daypack(문장 → 공통 Chunk·Day 대화문)
 *  ③ 빈칸 자료: ②를 저장할 때 기기에서 계산 (AI 없음)
 *
 * - 대상: '기존 영상 자료 만들기 시작'을 누른 뒤의 모든 영상 + 새로 등록한 영상 + 진행 중이던 요청이 있는 영상
 * - 요청 식별자·보낸 내용은 기기에 먼저 저장 → 앱을 닫았다 열면 같은 식별자로 이어서 확인 (새로 생성하지 않음)
 * - 서버가 같은 작업은 한 번만 생성하고 결과를 보관 → 다른 기기도 같은 결과를 받는다
 * - 하루 상한·무료 한도·서버 문제는 대기열 전체를 멈춤, 영상 문제(거절·결과 모름·품질)는 그 영상만 '실패'
 */

/**
 * dayuser: Day 1~100 영상의 Day 자료 (사용자가 입력·선택한 핵심 문장으로, 버튼을 눌렀을 때만)
 * daysentences: 문장이 하나도 없는 Day 영상 — Gemini가 영상에서 번호 문장만 찾는다 (자동 준비 몫 안에서 자동, 또는 눌러서)
 */
export type PrepStage = 'transcript' | 'pack' | 'daypack' | 'dayuser' | 'daysentences' | 'done';
export type PrepRowStatus = 'ready' | 'queued' | 'failed' | 'skipped' | 'not_queued';

export interface PrepRow {
  video: Video;
  dayNumber: number | null;
  stage: PrepStage;
  status: PrepRowStatus;
  failure: PrepVideoState | null;
  /** 이전에 보낸 요청이 진행 중 (먼저 이어서 확인) */
  inflight: boolean;
  /** day: Day 1~100 영상 (자동 처리 안 함) · general: 일반 영상 (자동 준비) */
  series: 'day' | 'general';
  /** Day 영상: 사용자가 입력·선택한 핵심 문장 수 */
  daySentences?: number;
  /** Day 영상: 현재 Day 자료가 있음 */
  hasMaterial?: boolean;
  /** Day 영상: '기존 자료 보관하고 새로 만들기' 작업이 있음 (대기·진행·실패) */
  rebuild?: boolean;
}

/** 이 영상의 Day 자료 요청 기록 키인지 (처음 만들기 'dayuser:<영상>' · 다시 만들기 'dayuser:<영상>#job:<작업>') */
export const isDayUserTaskKey = (key: string, videoId: string) => key === `dayuser:${videoId}` || key.startsWith(`dayuser:${videoId}#`);
export const dayRebuildTaskKey = (videoId: string, jobId: string) => `dayuser:${videoId}#job:${jobId}`;

/** 다시 만들기 요청의 variant: 이 영상의 Day 자료 요청들이 쓴 값보다 1 크게 (요청마다 내용이 달라 서버가 예전 결과를 돌려주지 않음, 최대 99) */
export function nextDayVariant(tasks: Record<string, { body?: unknown }>, videoId: string): number {
  let max = 1;
  for (const [k, t] of Object.entries(tasks)) {
    if (!isDayUserTaskKey(k, videoId)) continue;
    const v = (t.body as { variant?: unknown } | undefined)?.variant;
    if (typeof v === 'number' && v > max) max = v;
  }
  return Math.min(99, Math.max(2, max + 1));
}

/** 자동 준비 집계 — 일반 영상만 */
export interface PrepSummary {
  total: number;
  ready: number;
  queued: number;
  failed: number;
  skipped: number;
  notQueued: number;
  /** Day 1~100 영상 별도 집계 */
  day: DaySummary;
}

export interface DaySummary {
  total: number;
  /** Day 자료 있음 */
  done: number;
  /** 핵심 문장 입력 전 */
  noSentences: number;
  /** 문장이 있어 만들 수 있음 (아직 누르지 않음) */
  canMake: number;
  /** 만드는 중·대기 (보류 포함) */
  queued: number;
  failed: number;
  /** Gemini가 영상에서 번호 문장을 찾는 중·대기 */
  finding: number;
  /** 번호 문장을 찾지 못함·찾기 실패 (직접 넣거나 다시 찾기) */
  findFailed: number;
}

const hasTranscript = (ov: PrepOverview, videoId: string) =>
  ov.transcripts.some((t) => t.videoId === videoId && t.status === 'success' && (t.segments.length > 0 || t.rawText.trim().length > 0));

export function computeRows(ov: PrepOverview, st: PrepState, opts: { canLookupDuration?: boolean } = {}): PrepRow[] {
  const dayByVideo = new Map(ov.days.map((d) => [d.videoId, d.dayNumber]));
  const assignment = new Map(ov.days.map((d) => [d.videoId, d]));
  const manual = new Set(st.manual ?? []);
  const rows: PrepRow[] = [];
  for (const v of ov.videos) {
    if (v.isSample || !v.youtubeVideoId) continue;
    const sentences = ov.sentences.filter((s) => s.videoId === v.id);
    const series = daySeriesOf(v, assignment.get(v.id));
    if (series.isDay) {
      // Day 1~100: 자동 처리 대상이 아님 (등록·전체 시작·앱 재실행·예전 대기열 항목 모두 무시 — 기록은 그대로 둔다).
      // 사용자가 'Day 자료 만들기'를 눌러 대기열에 넣었을 때만 처리. 예전 방식(자막→자료) 실패 기록은 보여 주지 않는다
      const done = hasDayDialogue(ov.dialogues, v.id);
      const saved = st.videos[v.id];
      const failure = saved && saved.stage === 'dayuser' ? saved : null;
      const retrying = st.retry.includes(v.id) && manual.has(v.id);
      const requested = (st.queue.includes(v.id) && manual.has(v.id)) || retrying;
      // 다시 만들기 작업: 현재 자료는 그대로 두고 대기·진행·실패를 보여 준다
      const rebuilding = done && !!st.rebuild?.[v.id];
      const status: PrepRowStatus = rebuilding ? (failure && !retrying ? failure.status : requested ? 'queued' : 'ready') : done ? 'ready' : failure && !retrying ? failure.status : requested ? 'queued' : 'not_queued';
      // 문장 수 = Day 자료에 실제로 쓰는 문장 (뺀 문장 제외) — 자막 번호 문장(아직 저장 전) 포함
      const material = withSubtitleCandidates(v.id, sentences, currentTranscriptOf(ov.transcripts.filter((t) => t.videoId === v.id)), excludedSetOf(ov.dayReviewConfirmed ?? {}, v.id));
      const rebuildActive = rebuilding && (requested || !!failure);
      const daySentences = includedDaySentences(material, excludedSetOf(ov.dayExclusions, v.id)).length;
      // 문장이 하나도 없는 Day 영상(뺀 문장·확인 전 문장도 없음): Gemini가 영상에서 번호 문장을 찾는다 — 자동으로 대기열에 (실패·건너뜀은 다시 누를 때까지 그대로)
      if (!done && material.length === 0 && !hasDaySentences(sentences) && (v.durationSec || opts.canLookupDuration)) {
        const found = saved && saved.stage === 'daysentences' ? saved : null;
        const retryingFind = st.retry.includes(v.id);
        rows.push({ video: v, dayNumber: series.dayNumber, stage: 'daysentences', status: found && !retryingFind ? found.status : 'queued', failure: found, inflight: false, series: 'day', daySentences: 0, hasMaterial: false, rebuild: false });
        continue;
      }
      rows.push({ video: v, dayNumber: series.dayNumber, stage: done && !rebuildActive ? 'done' : 'dayuser', status, failure: done && !rebuilding ? null : failure, inflight: false, series: 'day', daySentences, hasMaterial: done, rebuild: rebuilding });
      continue;
    }
    const items = ov.items.filter((i) => i.videoId === v.id);
    const stage: PrepStage = hasDayDialogue(ov.dialogues, v.id) ? 'done' : hasContent(sentences, items) && aiSentencesOf(sentences).length > 0 ? 'daypack' : hasTranscript(ov, v.id) ? 'pack' : 'transcript';
    const job = ov.jobs.find((j) => j.videoId === v.id);
    const inflight = stage === 'transcript' && job?.status === 'running' && !!job.currentRequestId;
    const saved = st.videos[v.id] ?? null;
    const retrying = st.retry.includes(v.id);
    // 자막 단계 실패·건너뜀 뒤에 자막이 생겼으면(직접 입력 등) 그 기록은 지난 일 — 실패로 보지 않는다.
    // 다만 Gemini를 자동으로 부르지 않도록 '전체 시작' 상태여도 대기열에 넣지 않고, 사용자가 '이 영상 자료 만들기'를 눌러야 시작한다.
    const stale = !!saved && saved.stage === 'transcript' && stage !== 'transcript';
    const failure = stale ? null : saved;
    const inQueue = stale ? st.queue.includes(v.id) || retrying : st.allStarted || st.queue.includes(v.id) || inflight || retrying;
    const status: PrepRowStatus = stage === 'done' ? 'ready' : failure && !retrying ? failure.status : inQueue ? 'queued' : 'not_queued';
    rows.push({ video: v, dayNumber: dayByVideo.get(v.id) ?? parseDayNumber(v.title), stage, status, failure: stage === 'done' ? null : failure, inflight, series: 'general' });
  }
  // 처리 순서: 진행 중이던 요청 → 새로 넣은 영상(넣은 순서) → Day 번호 순 → 일반 영상(등록 순서)
  const q = new Map(st.queue.map((id, i) => [id, i]));
  return rows.sort(
    (a, b) =>
      Number(b.inflight) - Number(a.inflight) ||
      (q.get(a.video.id) ?? 1e9) - (q.get(b.video.id) ?? 1e9) ||
      (a.dayNumber ?? 1e6) - (b.dayNumber ?? 1e6) ||
      a.video.orderIndex - b.video.orderIndex,
  );
}

export function summarizeRows(rows: PrepRow[]): PrepSummary {
  const general = rows.filter((r) => r.series === 'general');
  const c = (s: PrepRowStatus) => general.filter((r) => r.status === s).length;
  return { total: general.length, ready: c('ready'), queued: c('queued'), failed: c('failed'), skipped: c('skipped'), notQueued: c('not_queued'), day: summarizeDays(rows) };
}

export function summarizeDays(rows: PrepRow[]): DaySummary {
  const all = rows.filter((r) => r.series === 'day');
  const find = all.filter((r) => r.stage === 'daysentences');
  const days = all.filter((r) => r.stage !== 'daysentences');
  const waiting = days.filter((r) => r.status === 'not_queued');
  return {
    total: all.length,
    done: days.filter((r) => r.status === 'ready').length,
    noSentences: waiting.filter((r) => !r.daySentences).length + find.filter((r) => r.status === 'failed' || r.status === 'skipped').length,
    canMake: waiting.filter((r) => !!r.daySentences).length,
    queued: days.filter((r) => r.status === 'queued').length,
    failed: days.filter((r) => r.status === 'failed' || r.status === 'skipped').length,
    finding: find.filter((r) => r.status === 'queued').length,
    findFailed: find.filter((r) => r.status === 'failed' || r.status === 'skipped').length,
  };
}

// ─────────────────────────────────────────────
// 영상 1개 처리
// ─────────────────────────────────────────────

export type StepNote = { stage: PrepStage; note?: string };

export type VideoOutcome =
  | { kind: 'ok' }
  /** 이 영상만 실패/건너뜀 → 다음 영상으로 */
  | { kind: 'fail'; stage: PrepVideoState['stage']; skip?: boolean; code: string; message: string; httpStatus: number | null }
  /** 대기열 전체를 멈춤 (하루 한도·무료 한도·접근 코드·서버 설정·연결) */
  | { kind: 'pause'; code: string; message: string; until: string | null; httpStatus: number | null };

export interface PrepDeps {
  store: ContentStore;
  extraction: ExtractionStore;
  client: AiClient;
  now?: () => Date;
  newId?: () => string;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** 학습 자료 조회 간격 (기본 10초) */
  pollMs?: number;
  /** 자막 추출 조회 간격 (기본 10초) */
  extractPollMs?: number;
  /** 길이를 모르는 영상의 길이를 우리 서버(공식 YouTube Data API)로 알아낸다 — 실패하면 null */
  lookupDuration?: (youtubeVideoId: string) => Promise<number | null>;
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });

/** 대기열 전체를 멈춰야 하는 오류 */
const PAUSE_CODES = new Set(['daily_cap', 'auto_cap', 'gemini_quota', 'auth', 'gemini_not_configured', 'ledger_unavailable', 'bad_request', 'network', 'server', 'cancelled']);

function pauseFor(code: string, message: string, httpStatus: number | null, now: Date, until?: string | null): VideoOutcome {
  const reset = code === 'daily_cap' || code === 'auto_cap' || code === 'gemini_quota' ? (until ?? nextPacificMidnight(now.getTime())) : null;
  return { kind: 'pause', code, message, until: reset, httpStatus };
}

async function runTranscript(video: Video, deps: PrepDeps, retry: boolean, onNote: (n: StepNote) => void, signal?: AbortSignal, auto = false): Promise<VideoOutcome> {
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? defaultSleep;
  const ex = deps.extraction;
  const rdeps = { store: ex, client: deps.client, now: deps.now, newId: deps.newId, origin: auto ? ('auto' as const) : ('user' as const) };
  const id = `job-${video.id}`;
  let job = await ex.getJob(id);
  if (!job) {
    job = makeJob(video, now().toISOString());
    await ex.addJobs([job]);
  }
  if (job.status === 'skipped') return { kind: 'fail', stage: 'transcript', skip: true, code: job.lastError?.code ?? 'skipped', message: `${job.lastError?.message ?? '자동 처리 대상이 아니에요.'} 자막 탭에서 자막을 붙여 넣으면 이어서 만들어요.`, httpStatus: null };
  if (job.status === 'failed_permanent') {
    if (!retry) return { kind: 'fail', stage: 'transcript', code: job.lastError?.code ?? 'failed', message: job.lastError?.message ?? 'AI 자막을 만들지 못했어요.', httpStatus: null };
    await retryJob(rdeps, job.id);
  }
  const checkSaved = async (): Promise<VideoOutcome> => {
    await autoApplyPending(rdeps);
    const ctx = await deps.store.readVideo(video.id);
    return ctx?.transcript
      ? { kind: 'ok' }
      : { kind: 'fail', stage: 'transcript', code: 'needs_review', message: 'AI 자막 품질 확인이 필요해 자동으로 저장하지 않았어요. AI 자막 관리의 ‘확인 필요’에서 적용하면 이어서 만들어요.', httpStatus: null };
  };
  if (job.status === 'succeeded') return checkSaved();
  let transportFails = 0;
  while (!signal?.aborted) {
    const cur = (await ex.getJob(id))!;
    if (cur.attemptAfter && Date.parse(cur.attemptAfter) > now().getTime()) return pauseFor(cur.lastError?.code ?? 'daily_cap', cur.lastError?.message ?? '하루 한도에 닿았어요.', null, now(), cur.attemptAfter);
    onNote({ stage: 'transcript', note: cur.currentRequestId ? 'AI가 영상을 보고 자막을 만드는 중' : '자막 요청 보내는 중' });
    const out = await stepJob(cur, video, rdeps);
    if (out.kind === 'pending') {
      transportFails = 0;
      await sleep(deps.extractPollMs ?? POLL_MS, signal);
      continue;
    }
    if (out.kind === 'retry') {
      if (++transportFails > 3) return pauseFor('network', out.message ?? 'AI 서버에 연결하지 못했어요.', out.httpStatus ?? null, now());
      await sleep(deps.extractPollMs ? deps.extractPollMs * 2 : RETRY_MS, signal);
      continue;
    }
    if (out.kind === 'done') return checkSaved();
    if (out.kind === 'pause') return pauseFor(out.code ?? out.reason, out.message, out.httpStatus ?? null, now(), out.until);
    return { kind: 'fail', stage: 'transcript', skip: out.code === 'too_long', code: out.code, message: out.message ?? 'AI 자막을 만들지 못했어요.', httpStatus: out.httpStatus ?? null };
  }
  return pauseFor('cancelled', '멈췄어요.', null, now());
}

async function runPack(video: Video, kind: 'pack' | 'daypack', deps: PrepDeps, retry: boolean, onNote: (n: StepNote) => void, signal?: AbortSignal, auto = false): Promise<VideoOutcome> {
  const now = deps.now ?? (() => new Date());
  const ctx = await deps.store.readVideo(video.id);
  if (!ctx) return { kind: 'fail', stage: kind, code: 'not_found', message: '영상을 찾지 못했어요.', httpStatus: null };
  if (kind === 'pack' && !ctx.transcript) return { kind: 'fail', stage: 'pack', code: 'no_transcript', message: '저장된 자막이 없어요.', httpStatus: null };
  // 너무 짧은 자막은 보내지 않는다 (요청 형식 오류로 대기열 전체가 멈추지 않게)
  if (kind === 'pack' && transcriptText(ctx.transcript!).trim().length < 20)
    return { kind: 'fail', stage: 'pack', code: 'transcript_too_short', message: '저장된 자막이 너무 짧아 학습 자료를 만들 수 없어요. 자막 탭에서 자막을 다시 넣어 주세요.', httpStatus: null };
  const exprs = new Map<string, Expression>(ctx.expressions.map((e) => [e.id, e]));
  const key = `${kind}:${video.id}`;
  const makeBody = () => (kind === 'pack' ? buildPackRequest(video, ctx.transcript!, ctx.day) : buildDayPackRequest(video, ctx.day, ctx.sentences, ctx.items, exprs, ctx.transcript));
  const out = await runAiTask(key, makeBody, deps, (p) => onNote({ stage: kind, note: p.phase === 'processing' ? p.note : p.phase === 'sending' ? '요청 보내는 중' : undefined }), signal, { retryFailed: retry, origin: auto ? 'auto' : 'user' });
  if (!out.ok) {
    if (PAUSE_CODES.has(out.code)) return pauseFor(out.code, out.message, out.httpStatus, now());
    return { kind: 'fail', stage: kind, code: out.code, message: out.message, httpStatus: out.httpStatus };
  }
  // 이어서 확인한 요청이면 그때 보낸 문장 기준으로 검사
  const st = await deps.store.getTask(key);
  const sentBody = st?.body;
  const v =
    kind === 'pack'
      ? validatePack(out.text, video.durationSec ?? null)
      : validateDayPack(out.text, sentBody && sentBody.task === 'daypack' ? sentBody.sentences : aiSentencesOf(ctx.sentences).map((s) => ({ number: s.aiNumber ?? s.order, text: s.english })));
  if (!v.ok) {
    if (st) await deps.store.putTask(key, { ...st, status: 'failed', resultText: null, error: { code: 'invalid_result', message: v.error, httpStatus: null } });
    return { kind: 'fail', stage: kind, code: 'invalid_result', message: `AI 결과를 쓸 수 없어요: ${v.error}`, httpStatus: null };
  }
  const { dayNumber } = seriesOf(video, ctx.day);
  await deps.store.applyPack(video.id, (c) => planPack({ ...c, dayNumber, content: v.content, pack: v.pack, requestId: out.requestId, now: now().toISOString(), newId: deps.newId ?? createId }));
  await markApplied(deps.store, key);
  return { kind: 'ok' };
}

/**
 * Day 1~100 영상의 Day 자료 — 사용자가 'Day 자료 만들기'를 눌렀을 때만 (자동 준비로는 부르지 않음)
 * - 재료: 사용자가 입력하거나 자막에서 고른 핵심 문장만 (AI 문장·자막·힌트는 보내지 않음), 1~20개
 * - 결과는 추가만: 원문 문장은 고치지 않고, 이미 Day 자료가 있으면 저장하지 않는다
 * - 보낸 뒤 문장이 바뀌었으면 결과를 저장하지 않는다 (잘못된 연결 방지)
 */
async function runDayUser(video: Video, deps: PrepDeps, retry: boolean, onNote: (n: StepNote) => void, signal?: AbortSignal): Promise<VideoOutcome> {
  const now = deps.now ?? (() => new Date());
  const ctx = await deps.store.readVideo(video.id);
  if (!ctx) return { kind: 'fail', stage: 'dayuser', code: 'not_found', message: '영상을 찾지 못했어요.', httpStatus: null };
  if (!daySeriesOf(video, ctx.day).isDay) return { kind: 'fail', stage: 'dayuser', code: 'not_day', message: 'Day 1~100 영상이 아니에요.', httpStatus: null };
  // 다시 만들기 작업이면 작업마다 다른 요청 기록 키 (같은 작업의 재시도만 같은 키 → 이전 작업 결과를 다시 쓰지 않음)
  const job = (await deps.store.getPrep()).rebuild?.[video.id] ?? null;
  const key = job ? dayRebuildTaskKey(video.id, job.jobId) : `dayuser:${video.id}`;
  const prev = await deps.store.getTask(key);
  const resuming = !!prev && (prev.status === 'sent' || (prev.status === 'succeeded' && !!prev.resultText));
  // Day 자료에서 뺀 문장은 개수·길이 검사와 요청에서 모두 빠진다
  const excluded = await deps.store.getDayExcluded(video.id);
  // 재료 계산용 문장: 저장된 문장 + 자막의 번호 문장(아직 저장 전 — 결과를 저장할 때 자료에 쓰인 것만 추가)
  // 확인 필요 문장은 사용자가 확인하고 넣은 것만 (확인하지 않은 문장은 요청에 보내지 않음)
  const confirmed = await deps.store.getDayReviewConfirmed(video.id);
  const material = withSubtitleCandidates(video.id, ctx.sentences, ctx.transcript, confirmed);
  if (!resuming) {
    const problem = daySentenceProblem(includedDaySentences(material, excluded));
    if (problem) return { kind: 'fail', stage: 'dayuser', code: 'day_sentences', message: problem, httpStatus: null };
  }
  // 앞 결과가 규칙(고른 문장 모두 원문 그대로)에 맞지 않아 다시 누른 경우: 같은 문장으로 새로 생성 (서버 보관 결과를 다시 받지 않게)
  const prevBody = prev?.body && prev.body.task === 'daypack' ? prev.body : null;
  // 다시 만들기: 보낼 때마다 이 영상에서 쓰지 않은 variant (서버가 같은 내용의 예전 결과를 돌려주지 않게)
  const variant = job ? nextDayVariant(await deps.store.listTasks(`dayuser:${video.id}`), video.id) : prev?.status === 'failed' && prev.error?.code === 'invalid_result' ? (prevBody?.variant ?? 1) + 1 : 1;
  const out = await runAiTask(key, () => buildDayUserRequest(video, ctx.day, material, excluded, variant), deps, (p) => onNote({ stage: 'dayuser', note: p.phase === 'processing' ? p.note : p.phase === 'sending' ? '요청 보내는 중' : undefined }), signal, { retryFailed: retry, origin: 'user' });
  if (!out.ok) {
    if (PAUSE_CODES.has(out.code)) return pauseFor(out.code, out.message, out.httpStatus, now());
    return { kind: 'fail', stage: 'dayuser', code: out.code, message: out.message, httpStatus: out.httpStatus };
  }
  const st = await deps.store.getTask(key);
  const sent = st?.body && st.body.task === 'daypack' ? st.body.sentences : [];
  const failTask = async (code: string, message: string) => {
    if (st) await deps.store.putTask(key, { ...st, status: 'failed', resultText: null, error: { code, message, httpStatus: null } });
    return { kind: 'fail', stage: 'dayuser', code, message, httpStatus: null } satisfies VideoOutcome;
  };
  const v = validateDayPack(out.text, sent, { requireAll: true });
  if (!v.ok) return failTask('invalid_result', `AI 결과를 쓸 수 없어요: ${v.error} 저장하지 않았어요. ‘Day 자료 다시 만들기’를 누르면 같은 문장으로 새로 만들어요 (AI 요청 1회).`);
  const { dayNumber } = seriesOf(video, ctx.day);
  let changed = false;
  // 저장 직전의 뺀 문장 기준으로 다시 맞춰 본다 (보낸 뒤 빼기·다시 넣기를 했다면 저장하지 않음)
  const excludedNow = await deps.store.getDayExcluded(video.id);
  const confirmedNow = await deps.store.getDayReviewConfirmed(video.id);
  const iso = now().toISOString();
  const planDay = (c: Parameters<Parameters<typeof deps.store.applyPack>[1]>[0]) => {
    // 저장 직전의 문장 기준 (자막 번호 문장은 같은 자막이면 같은 id)
    const current = withSubtitleCandidates(video.id, c.existingSentences, ctx.transcript, confirmedNow);
    const found = daySentenceMap(sent, current, excludedNow);
    if (!found) {
      changed = true;
      return { sentences: [], expressions: [], items: [], dialogue: null, summary: { sentences: 0, chunks: 0, core: 0, lines: 0, sourcedLines: 0 } };
    }
    // 같은 문장이 이미 저장돼 있으면 그 문장에 연결 (중복 문장·복습 기록을 만들지 않음)
    const map = reuseExistingSentences(found, current, c.existingSentences);
    const usedIds = new Set(map.values());
    // 자료에 쓰인 자막 번호 문장을 핵심 문장으로 추가 (추가만 — 기존 문장·학습 기록은 그대로)
    const added = materializeSubtitleCandidates(current.filter((s) => usedIds.has(s.id)), c.existingSentences, iso);
    const plan = planPack({ ...c, existingSentences: [...c.existingSentences, ...added], dayNumber, content: null, pack: v.pack, requestId: out.requestId, now: iso, newId: deps.newId ?? createId, sentenceIdByNumber: map });
    return added.length ? { ...plan, sentences: [...added, ...plan.sentences] } : plan;
  };
  if (job) {
    // 기존 자료 보관 + 새 자료 저장 (한 트랜잭션, 시작할 때의 현재 자료가 그대로일 때만)
    const r = await deps.store.applyDayRebuild(video.id, job.fromDialogueId, planDay, iso);
    if (changed) return failTask('sentences_changed', '요청을 보낸 뒤 핵심 문장이 바뀌어 결과를 저장하지 않았어요. 기존 자료는 그대로예요. 문장을 확인하고 다시 만들어 주세요.');
    if (r.status === 'changed' || r.status === 'not_found') {
      await clearRebuildJob(deps, video.id, job.jobId);
      return failTask('rebuild_changed', '다시 만들기를 시작한 뒤 현재 자료가 바뀌어(되돌리기 등) 저장하지 않았어요. 기존 자료는 그대로예요.');
    }
    await clearRebuildJob(deps, video.id, job.jobId);
    await markApplied(deps.store, key);
    return { kind: 'ok' };
  }
  const applied = await deps.store.applyPack(video.id, planDay);
  if (changed) return failTask('sentences_changed', '요청을 보낸 뒤 핵심 문장이 바뀌어 결과를 저장하지 않았어요. 문장을 확인하고 다시 만들어 주세요.');
  // applied === null: 그 사이 Day 자료가 이미 생겼음 → 기존 자료를 그대로 두고 끝
  void applied;
  await markApplied(deps.store, key);
  return { kind: 'ok' };
}

/**
 * 문장이 없는 Day 영상: Gemini가 영상을 보고 번호 문장을 찾아 영상 원문 후보로 저장 (대화문은 만들지 않음).
 * 번호 문장이 없다고 하면 건너뜀(직접 넣거나 다시 찾기), 그 사이 문장이 생겼으면 저장하지 않고 끝
 */
async function runDaySentences(video: Video, deps: PrepDeps, retry: boolean, onNote: (n: StepNote) => void, signal?: AbortSignal, auto = false): Promise<VideoOutcome> {
  const now = deps.now ?? (() => new Date());
  const ctx = await deps.store.readVideo(video.id);
  if (!ctx) return { kind: 'fail', stage: 'daysentences', code: 'not_found', message: '영상을 찾지 못했어요.', httpStatus: null };
  if (hasDaySentences(ctx.sentences)) return { kind: 'ok' };
  if (video.youtubeVideoId && !video.durationSec && deps.lookupDuration) {
    // 길이를 모르는 영상: 공식 API로 길이만 알아내 저장 (Gemini 사용량 계산·길이 상한 검사에 필요)
    const sec = await deps.lookupDuration(video.youtubeVideoId).catch(() => null);
    if (sec && sec > 0) {
      await deps.store.fillVideoDuration(video.id, Math.round(sec), now().toISOString());
      video = { ...video, durationSec: Math.round(sec) };
    }
  }
  if (!video.youtubeVideoId || !video.durationSec) return { kind: 'fail', stage: 'daysentences', skip: true, code: 'no_duration', message: '영상 길이를 알 수 없어 문장을 찾지 않았어요. 인터넷·접근 코드를 확인한 뒤 ‘다시 찾기’를 누르거나, 핵심 문장을 직접 넣어 주세요.', httpStatus: null };
  const key = `daysentences:${video.id}`;
  const prev = await deps.store.getTask(key);
  const prevBody = prev?.body && prev.body.task === 'daysentences' ? prev.body : null;
  // 앞 결과를 쓸 수 없었던 경우(문장 없음·형식 오류) 다시 찾기는 새로 생성 (서버 보관 결과를 다시 받지 않게)
  const variant = retry && prev?.status === 'failed' && (prev.error?.code === 'no_sentences' || prev.error?.code === 'invalid_result') ? (prevBody?.variant ?? 1) + 1 : (prevBody?.variant ?? 1);
  const out = await runAiTask(key, () => buildDaySentencesRequest(video, ctx.day, variant), deps, (p) => onNote({ stage: 'daysentences', note: p.phase === 'processing' ? 'Gemini가 영상을 보고 번호 문장을 찾는 중' : p.phase === 'sending' ? '요청 보내는 중' : undefined }), signal, { retryFailed: retry, origin: auto ? 'auto' : 'user' });
  if (!out.ok) {
    if (PAUSE_CODES.has(out.code)) return pauseFor(out.code, out.message, out.httpStatus, now());
    return { kind: 'fail', stage: 'daysentences', code: out.code, message: out.message, httpStatus: out.httpStatus };
  }
  const st = await deps.store.getTask(key);
  const failTask = async (code: string, message: string, skip = false) => {
    if (st) await deps.store.putTask(key, { ...st, status: 'failed', resultText: null, error: { code, message, httpStatus: null } });
    return { kind: 'fail', stage: 'daysentences', skip, code, message, httpStatus: null } satisfies VideoOutcome;
  };
  const v = validateDaySentences(out.text, video.durationSec);
  if (!v.ok) return failTask('invalid_result', `AI 결과를 쓸 수 없어요: ${v.error} ‘다시 찾기’를 누르면 새로 찾아요 (AI 요청 1회).`);
  if (!v.sentences.length)
    return failTask('no_sentences', `Gemini가 이 영상에서 번호 문장을 찾지 못했어요${v.notes ? ` (${v.notes})` : ''}. 핵심 문장 탭에서 직접 넣거나 ‘다시 찾기’를 눌러 주세요.`, true);
  const iso = now().toISOString();
  await deps.store.addDayVideoSentences(video.id, (existing) => (hasDaySentences(existing) ? null : videoSentenceRecords(video.id, v.sentences, out.requestId, iso)));
  await markApplied(deps.store, key);
  return { kind: 'ok' };
}

/** 다시 만들기 작업 기록을 지운다 (그 작업일 때만 — 더 새 작업은 그대로) */
async function clearRebuildJob(deps: PrepDeps, videoId: string, jobId: string) {
  await deps.store.updatePrep((s) => {
    if (s.rebuild?.[videoId]?.jobId !== jobId) return s;
    const rebuild = { ...s.rebuild };
    delete rebuild[videoId];
    return { ...s, rebuild };
  });
}

/** 영상 1개: 빠진 단계만 차례로 */
/** auto: 사용자가 누르지 않은 자동 준비 (서버가 하루 자동 준비 몫으로 셈) */
export async function processVideo(row: PrepRow, deps: PrepDeps, retry: boolean, onNote: (n: StepNote) => void, signal?: AbortSignal, auto = false): Promise<VideoOutcome> {
  let stage = row.stage;
  // Day 1~100 영상은 자막·예전 방식 자료 단계를 거치지 않는다. 번호 문장 찾기(자동 가능)와 Day 자료(사용자가 누른 경우만)
  if (row.series === 'day') {
    if (stage === 'daysentences') return runDaySentences(row.video, deps, retry, onNote, signal, auto);
    return stage === 'dayuser' && !auto ? runDayUser(row.video, deps, retry, onNote, signal) : { kind: 'ok' };
  }
  if (stage === 'transcript') {
    const r = await runTranscript(row.video, deps, retry, onNote, signal, auto);
    if (r.kind !== 'ok') return r;
    stage = 'pack';
  }
  if (stage === 'pack' || stage === 'daypack') return runPack(row.video, stage, deps, retry, onNote, signal, auto);
  return { kind: 'ok' };
}
