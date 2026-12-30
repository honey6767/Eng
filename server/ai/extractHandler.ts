import type { AiExtractRequest, AiExtractResponse, AiFailureCode, AiTaskRequest, AiUsageResponse } from '../../src/types/aiApi.ts';
import { isValidVideoId } from '../../src/utils/youtubeUrl.ts';
import { bodyHashSource, isTextLaneName, isTextLaneTask, isVideoTask, validateTaskRequest } from './tasks.ts';
import type { GeminiClient, GeminiFailureDetail } from './gemini.ts';
import { CREATE_LEASE_MS, nextPacificMidnight, pacificDate, type LedgerRow, type LedgerStore } from './ledger.ts';

/**
 * POST /api/ai/extract 처리 (Durable Object와 개발 서버 공용)
 *
 * 같은 Idempotency-Key로 다시 보내면 = 그 요청의 상태 조회. Gemini 생성 요청은 식별자당 최대 1회.
 * - 새 식별자: 상한 확인 → creating 기록 + 사용량 미리 더하기(한 덩어리) → Gemini 생성(background) 1회 → id 기록
 * - running: 같은 interaction id로 조회만 한다 (새로 생성하지 않음)
 * - creating인데 점유 시간이 지남: 결과 모름(사용한 것으로 셈). 서버는 절대 자동으로 다시 생성하지 않는다.
 * - Gemini가 처리하지 않은 것이 확실한 거절(429·4xx·키 없음)만 사용량을 되돌리고 consumed=false로 알린다.
 */

export interface AiCaps {
  /** 하루 영상 분량 상한 (초) — 무료 등급 하루 8시간보다 낮게 */
  dailyVideoSec: number;
  /** 하루 생성 요청 수 상한 — AI Studio에 보이는 무료 RPD보다 낮게 */
  dailyRequests: number;
  /** 한 번에 처리할 최대 영상 길이 (초) */
  maxVideoSec: number;
  /** 자동 준비의 하루 상한 — 실제 Gemini 요청 수 기준, 전체 상한 안에서. 없으면 전체 상한과 같음.
   *  사용자 표시(origin: 'user')가 없는 요청은 모두 여기로 센다 (구버전 앱 포함) */
  dailyAutoRequests?: number;
  /** 생성 요청 사이 최소 간격 (ms) — RPM 한도 보호. 없거나 0이면 간격 검사 안 함 */
  minGapMs?: number;
  /** 가벼운 텍스트 모델(복습 게임 등)의 하루 요청 상한 — 영상 분석 상한과 따로. 그 모델의 무료 RPD보다 낮게 */
  dailyTextRequests?: number;
  /** 가벼운 텍스트 모델 요청 사이 최소 간격 (ms) */
  textMinGapMs?: number;
  /** 화면 표시용: 가벼운 텍스트 모델 이름 (첫 번째) */
  textModel?: string;
}

/**
 * 기본값 — Google 무료 RPD 20회보다 낮게(16회) 두고, 그중 자동 준비는 6회까지 (나머지는 사용자가 누르는 작업 몫)
 * 생성 요청은 15초 간격(1분 4회, RPM 5회보다 낮게)
 */
export const DEFAULT_AI_CAPS: AiCaps = { dailyVideoSec: 6 * 3600, dailyRequests: 16, maxVideoSec: 30 * 60, dailyAutoRequests: 6, minGapMs: 15_000, dailyTextRequests: 16, textMinGapMs: 13_000 };

export function parseCaps(env: { AI_DAILY_VIDEO_SEC_CAP?: string; AI_DAILY_REQUEST_CAP?: string; AI_MAX_VIDEO_SEC?: string; AI_DAILY_AUTO_CAP?: string; AI_MIN_GAP_SEC?: string; AI_TEXT_DAILY_REQUEST_CAP?: string; AI_TEXT_MIN_GAP_SEC?: string; GEMINI_TEXT_MODEL?: string }): AiCaps {
  const pos = (v: string | undefined, d: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : d;
  };
  const dailyRequests = pos(env.AI_DAILY_REQUEST_CAP, DEFAULT_AI_CAPS.dailyRequests, 10_000);
  const gap = Number(env.AI_MIN_GAP_SEC);
  const textGap = Number(env.AI_TEXT_MIN_GAP_SEC);
  return {
    // 무료 등급 하루 YouTube 8시간을 넘지 못하게 막는다
    dailyVideoSec: pos(env.AI_DAILY_VIDEO_SEC_CAP, DEFAULT_AI_CAPS.dailyVideoSec, 8 * 3600),
    dailyRequests,
    maxVideoSec: pos(env.AI_MAX_VIDEO_SEC, DEFAULT_AI_CAPS.maxVideoSec, 3 * 3600),
    dailyAutoRequests: Math.min(pos(env.AI_DAILY_AUTO_CAP, DEFAULT_AI_CAPS.dailyAutoRequests!, 10_000), dailyRequests),
    minGapMs: env.AI_MIN_GAP_SEC !== undefined && Number.isFinite(gap) && gap >= 0 ? Math.min(gap, 600) * 1000 : DEFAULT_AI_CAPS.minGapMs,
    // 가벼운 모델 무료 RPD 20회 → 기본 16회 (환경 값으로 낮추거나 올릴 수 있지만 최대 1,000)
    dailyTextRequests: pos(env.AI_TEXT_DAILY_REQUEST_CAP, DEFAULT_AI_CAPS.dailyTextRequests!, 1000),
    textMinGapMs: env.AI_TEXT_MIN_GAP_SEC !== undefined && Number.isFinite(textGap) && textGap >= 0 ? Math.min(textGap, 600) * 1000 : DEFAULT_AI_CAPS.textMinGapMs,
    textModel: (env.GEMINI_TEXT_MODEL ?? '').split(',')[0]?.trim() || 'gemini-4-hydrogen',
  };
}

// ── 요청 간격·토큰 관문 (RPM·TPM 보호) ──
// 사용량 표(usage)의 별도 키 행에 기록한다 — 표 구조는 그대로
/** 마지막 생성 요청: requests = 시각(ms), videoSec = 추정 토큰 */
const GATE_KEY = 'gate:last-create';
/** 그날 자동 준비 요청 수: requests = 횟수 */
const autoKey = (date: string) => `auto:${date}`;
/** 가벼운 텍스트 모델 몫: 그날 요청 수 · 마지막 요청 (영상 분석과 따로) */
const textKey = (date: string) => `text:${date}`;
const TEXT_GATE_KEY = 'gate:text-last-create';
/** 이보다 큰 요청(긴 영상 자막 등)은 앞뒤 60초를 비워 1분 토큰 한도(TPM 250K)를 넘지 않게 한다 */
export const BIG_REQUEST_TOKENS = 60_000;
const BIG_GAP_MS = 60_000;
/** 출력·생각 토큰 여유 */
const OUTPUT_MARGIN_TOKENS = 15_000;

/** 생성 요청 1건의 토큰 추정 — 영상은 실측(1초에 약 91토큰)보다 여유 있게 100, 텍스트는 3자에 1토큰 */
export function estimateRequestTokens(req: AiTaskRequest, videoSec: number): number {
  return (isVideoTask(req) ? videoSec * 100 : Math.ceil(JSON.stringify(req).length / 3)) + OUTPUT_MARGIN_TOKENS;
}

/** 지금 보내도 되는지 — 기다려야 하면 남은 ms */
export function gateWaitMs(last: { at: number; tokens: number } | null, estTokens: number, t: number, minGapMs: number): number {
  if (!last || !minGapMs) return 0;
  const gap = last.tokens > BIG_REQUEST_TOKENS || estTokens > BIG_REQUEST_TOKENS ? Math.max(BIG_GAP_MS, minGapMs) : minGapMs;
  return Math.max(0, last.at + gap - t);
}

/**
 * 요청 유형 — origin이 정확히 'user'이고 자동 표시와 어긋나지 않을 때만 사용자 작업.
 * 표시가 없거나(구버전 앱), 다른 값·다른 형식이거나, 서로 맞지 않으면 자동 작업으로 본다 (더 엄격한 하루 자동 몫 적용)
 */
export function requestOrigin(raw: unknown): 'user' | 'auto' {
  if (!raw || typeof raw !== 'object') return 'auto';
  const b = raw as { origin?: unknown; auto?: unknown };
  return b.origin === 'user' && (b.auto === undefined || b.auto === false) ? 'user' : 'auto';
}

/** Day 1~100 시리즈 범위 (앱의 src/services/days/daySeries.ts와 같은 기준) */
export const DAY_SERIES_RANGE = { min: 1, max: 100 } as const;
export const DAY_MANUAL_ONLY_MESSAGE = 'Day 1~100 영상은 자동으로 학습 자료를 만들지 않아요. 앱을 새로 고친 뒤 Day 영상 화면에서 핵심 문장을 넣고 ‘Day 자료 만들기’를 눌러 주세요.';

/** 자동 요청을 받지 않는 작업: Day 1~100 영상의 학습 자료(pack·daypack·content). 자막 추출(extract)은 영상 ID·길이만 와서 구분할 수 없다 */
export function isDayManualOnly(req: AiTaskRequest): boolean {
  if (req.task !== 'pack' && req.task !== 'daypack' && req.task !== 'content') return false;
  const n = req.dayNumber;
  return req.seriesKind === 'day' && typeof n === 'number' && Number.isInteger(n) && n >= DAY_SERIES_RANGE.min && n <= DAY_SERIES_RANGE.max;
}

/** Gemini 한도 초과 신호 (RESOURCE_EXHAUSTED · 429 · quota) — 작업 실패 상세나 거절 메시지에서 */
export function isQuotaSignal(text: string): boolean {
  return /RESOURCE_EXHAUSTED|\b429\b|quota|rate.?limit|exceeded your current/i.test(text);
}

/** Google 한도 초과가 확인되면: 그날 전체·자동 사용량을 상한까지 채워 모든 기기의 추가 요청을 막는다 (초기화 시각까지) */
function blockForToday(store: LedgerStore, caps: AiCaps, date: string, textLane = false) {
  if (textLane) {
    // 가벼운 모델 한도만 막는다 (영상 분석은 다른 모델이라 그대로)
    const t = store.getUsage(textKey(date));
    store.putUsage({ ...t, requests: Math.max(t.requests, caps.dailyTextRequests ?? 16) });
    return;
  }
  const u = store.getUsage(date);
  store.putUsage({ ...u, requests: Math.max(u.requests, caps.dailyRequests) });
  const a = store.getUsage(autoKey(date));
  store.putUsage({ ...a, requests: Math.max(a.requests, caps.dailyAutoRequests ?? caps.dailyRequests) });
}

export interface ExtractDeps {
  store: LedgerStore;
  gemini: GeminiClient;
  caps: AiCaps;
  now?: () => number;
}

export interface ExtractResult {
  status: number;
  body: AiExtractResponse;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const POLL_AFTER_SEC = 15;

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fail(requestId: string | null, code: AiFailureCode, message: string, consumed: boolean, status = 200, retryAt?: string): ExtractResult {
  return { status, body: { ok: false, state: 'failed', requestId, code, message, consumed, ...(retryAt ? { retryAt } : {}) } };
}

/** 실패 종류별 HTTP 상태 — 화면에 그대로 보여 준다 (본문의 code·consumed가 실제 판단 기준) */
const FAILURE_HTTP: Partial<Record<AiFailureCode, number>> = {
  daily_cap: 429,
  auto_cap: 429,
  day_manual_only: 409,
  gemini_quota: 429,
  too_long: 413,
  gemini_not_configured: 503,
  gemini_rejected: 502,
  gemini_failed: 502,
  unknown: 502,
  expired: 410,
};

/** 저장된 기록을 응답으로 */
function respond(row: LedgerRow): ExtractResult {
  if (row.state === 'succeeded') {
    if (row.resultText === null) return fail(row.key, 'expired', '결과 보관 기간이 지났어요.', true, FAILURE_HTTP.expired);
    return {
      status: 200,
      body: { ok: true, state: 'succeeded', requestId: row.key, interactionId: row.interactionId ?? '', model: row.model, resultText: row.resultText, usage: row.usageJson ? JSON.parse(row.usageJson) : null },
    };
  }
  if (row.state === 'failed') {
    const retryAt = row.failureCode === 'daily_cap' || row.failureCode === 'auto_cap' || row.failureCode === 'gemini_quota' ? nextPacificMidnight(row.updatedAt) : undefined;
    const code = (row.failureCode as AiFailureCode) ?? 'unknown';
    return fail(row.key, code, row.failureMessage ?? '', row.consumed, FAILURE_HTTP[code] ?? 500, retryAt);
  }
  return { status: 202, body: { ok: true, state: 'pending', requestId: row.key, interactionId: row.interactionId, retryAfterSec: POLL_AFTER_SEC } };
}

export function validateRequest(raw: unknown): AiExtractRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.videoId !== 'string' || !isValidVideoId(r.videoId)) return null;
  if (typeof r.durationSec !== 'number' || !Number.isInteger(r.durationSec) || r.durationSec < 1 || r.durationSec > 24 * 3600) return null;
  if (typeof r.promptVersion !== 'string' || r.promptVersion.length > 20) return null;
  return { videoId: r.videoId, durationSec: r.durationSec, promptVersion: r.promptVersion };
}

/** 작업 키: 요청 내용(작업 종류·입력·프롬프트 버전)의 해시 — 기기·식별자가 달라도 같은 작업이면 같은 키 */
export const workKeyOf = (bodyHash: string) => `w:${bodyHash}`;

function cachedResult(row: { key: string }, cached: { resultText: string; model: string | null; usageJson: string | null }, requestId: string): ExtractResult {
  void row;
  return { status: 200, body: { ok: true, state: 'succeeded', requestId, interactionId: '', model: cached.model, resultText: cached.resultText, usage: cached.usageJson ? JSON.parse(cached.usageJson) : null } };
}

/**
 * 요청 처리
 * - 식별자(Idempotency-Key)로 남은 예전 기록이 있으면 그 기록대로 (배포 전에 시작한 요청 이어가기)
 * - 아니면 작업 키로: 보관된 결과 → 돌려줌 / 진행 중 → 같은 작업을 기다림(조회만) / 없음 → 생성 1회
 * - 실패 기록: Gemini가 처리하지 않은 것이 확실한 실패(consumed=false)만 다시 생성한다.
 *   결과를 모르는 실패는 사용자가 '실패만 다시 시도'를 눌러 retryFailed=true로 보낼 때만 다시 생성한다.
 */
export async function handleAiExtract(input: { idempotencyKey: string | null; body: unknown }, deps: ExtractDeps): Promise<ExtractResult> {
  const out = await handleInner(input, deps);
  // 응답의 요청 식별자는 항상 앱이 보낸 식별자
  const key = input.idempotencyKey?.trim() ?? '';
  if (UUID.test(key) && out.body.requestId !== null) return { ...out, body: { ...out.body, requestId: key } };
  return out;
}

/** 실패한 작업을 다시 생성해도 되는지 (Gemini가 처리하지 않은 것이 확실하거나, 사용자가 '실패만 다시 시도'를 누름) */
function canRecreate(row: LedgerRow, t: number, retryFailed: boolean): boolean {
  if (row.state !== 'failed' || row.failureCode === 'too_long') return false;
  if (retryFailed) return true;
  if (row.consumed) return false;
  switch (row.failureCode) {
    case 'daily_cap': // 서버 상한 — 다시 확인할 때 상한을 다시 검사 (Gemini 호출 없음)
    case 'auto_cap': // 자동 준비 상한 — 다시 확인할 때 다시 검사 (사용자가 누른 요청이면 통과)
    case 'gemini_not_configured': // 키 문제 — 키를 고친 뒤 이어서
      return true;
    case 'gemini_quota': // Gemini 무료 한도 — 초기화 시각 이후에만
      return t >= Date.parse(nextPacificMidnight(row.updatedAt));
    default: // 거절(비공개 영상 등)은 사용자가 다시 시도할 때만
      return false;
  }
}

async function handleInner(input: { idempotencyKey: string | null; body: unknown }, deps: ExtractDeps): Promise<ExtractResult> {
  const now = deps.now ?? Date.now;
  const key = input.idempotencyKey?.trim() ?? '';
  if (!UUID.test(key)) return fail(null, 'bad_request', 'Idempotency-Key(요청 식별자, UUID v4)가 필요해요.', false, 400);
  const req = validateTaskRequest(input.body);
  if (!req) return fail(key, 'bad_request', '요청 형식이 올바르지 않아요.', false, 400);
  const retryFailed = (input.body as { retryFailed?: unknown }).retryFailed === true;
  // 요청 유형 (작업 키에는 넣지 않음 — 같은 작업이면 누가 보냈든 같은 키). 사용자 표시가 분명한 것만 사용자 작업
  const auto = requestOrigin(input.body) === 'auto';
  const bodyHash = await sha256(bodyHashSource(req));
  const workKey = workKeyOf(bodyHash);
  // 영상 주소를 보내는 작업(자막 추출·Day 번호 문장 찾기)만 영상 분량을 쓴다. 문장·Chunk·대화문은 텍스트만 보내므로 요청 수만 센다
  const videoTask = isVideoTask(req);
  const textLane = isTextLaneTask(req);
  const ledgerVideoId = req.task === 'dialogue' || req.task === 'phrases' || req.task === 'bmexamples' || req.task === 'sentcheck' || req.task === 'ask' || req.task === 'game' || req.task === 'gamecheck' || req.task === 'chat' || req.task === 'notesdlg' || req.task === 'situdlg' || req.task === 'situcheck' || req.task === 'drillset' || req.task === 'drillcheck' || req.task === 'chatdlg' || req.task === 'memoen' || req.task === 'kopractice' ? req.task : req.videoId;
  const videoSec = videoTask ? req.durationSec : 0;
  const { store, caps } = deps;

  // ── 한 덩어리 (await 없음): 조회·예약 ──
  const t = now();
  const legacy = store.get(key);
  if (legacy && legacy.bodyHash !== bodyHash) return fail(key, 'key_conflict', '같은 요청 식별자에 다른 내용이 왔어요.', false, 409);
  if (legacy) return continueRow(legacy, deps, t);

  const existing = store.get(workKey);
  if (existing && existing.state !== 'failed') return continueRow(existing, deps, t);
  // 보관된 결과가 있으면 Gemini를 부르지 않는다 (다른 기기가 먼저 만든 결과)
  const cached = store.getResult(workKey);
  if (cached) return cachedResult({ key: workKey }, cached, workKey);
  if (existing && !canRecreate(existing, t, retryFailed)) return continueRow(existing, deps, t);
  // Day 1~100 영상의 학습 자료는 사용자가 누른 요청만 — 자동(또는 표시 없는 예전 앱) 요청은 Gemini를 부르지 않고 거절.
  // 기록·사용량을 남기지 않는다 (같은 내용을 사용자가 누르면 그대로 진행)
  if (auto && isDayManualOnly(req)) return fail(key, 'day_manual_only', DAY_MANUAL_ONLY_MESSAGE, false, FAILURE_HTTP.day_manual_only);

  const date = pacificDate(t);
  const base: LedgerRow = {
    key: workKey, bodyHash, videoId: ledgerVideoId, durationSec: videoSec, state: 'creating', interactionId: null, leaseUntil: t + CREATE_LEASE_MS,
    pacificDate: date, counted: false, failureCode: null, failureMessage: null, consumed: false, resultText: null, model: null, usageJson: null, createdAt: existing?.createdAt ?? t, updatedAt: t,
  };
  if (videoTask && videoSec > caps.maxVideoSec) {
    const row = { ...base, state: 'failed' as const, leaseUntil: null, failureCode: 'too_long', failureMessage: `한 번에 처리할 수 있는 길이(${Math.round(caps.maxVideoSec / 60)}분)를 넘는 영상이에요.` };
    store.put(row);
    return respond(row);
  }
  if (textLane) {
    // 가벼운 텍스트 모델 몫 — 영상 분석 상한·자동 준비 몫과 따로 센다
    const tu = store.getUsage(textKey(date));
    const tcap = caps.dailyTextRequests ?? 16;
    if (tu.requests + 1 > tcap) {
      const row = { ...base, state: 'failed' as const, leaseUntil: null, failureCode: 'daily_cap', failureMessage: `오늘 복습 게임 AI 상한(${tcap}회)에 도달했어요. 태평양 시간 자정(한국 시간 오후 4~5시) 이후 다시 쓸 수 있어요. 그동안은 AI 없이 스스로 채점해요.` };
      store.put(row);
      return respond(row);
    }
    const tg = store.getUsage(TEXT_GATE_KEY);
    const est = estimateRequestTokens(req, 0);
    const wait = gateWaitMs(tg.requests ? { at: tg.requests, tokens: tg.videoSec } : null, est, t, caps.textMinGapMs ?? 0);
    if (wait > 0) return { status: 202, body: { ok: true, state: 'pending', requestId: key, interactionId: null, retryAfterSec: Math.ceil(wait / 1000) } };
    store.put({ ...base, counted: true });
    store.putUsage({ ...tu, requests: tu.requests + 1 });
    store.putUsage({ pacificDate: TEXT_GATE_KEY, videoSec: est, requests: t });
    return finishCreate(await deps.gemini.create(req), base, deps, false, true);
  }
  const usage = store.getUsage(date);
  if (usage.requests + 1 > caps.dailyRequests || usage.videoSec + videoSec > caps.dailyVideoSec) {
    const row = { ...base, state: 'failed' as const, leaseUntil: null, failureCode: 'daily_cap', failureMessage: `오늘 Gemini 요청 상한(${caps.dailyRequests}회)에 도달했어요. 태평양 시간 자정(한국 시간 오후 4~5시) 이후 이어서 해요.` };
    store.put(row);
    return respond(row);
  }
  const autoUsage = store.getUsage(autoKey(date));
  const autoCap = caps.dailyAutoRequests ?? caps.dailyRequests;
  if (auto && autoUsage.requests + 1 > autoCap) {
    const row = { ...base, state: 'failed' as const, leaseUntil: null, failureCode: 'auto_cap', failureMessage: `오늘 자동 준비 몫(${autoCap}회)을 다 썼어요. 나머지는 직접 누르는 작업에 남겨 두고, 태평양 시간 자정 이후 자동 준비를 이어서 해요.` };
    store.put(row);
    return respond(row);
  }
  // 요청 간격·토큰 관문 — 아직이면 Gemini를 부르지 않고 '잠시 뒤'로 응답 (기록을 만들지 않으므로 같은 식별자로 다시 물으면 다시 검사)
  const est = estimateRequestTokens(req, videoSec);
  const gate = store.getUsage(GATE_KEY);
  const waitMs = gateWaitMs(gate.requests ? { at: gate.requests, tokens: gate.videoSec } : null, est, t, caps.minGapMs ?? 0);
  if (waitMs > 0) return { status: 202, body: { ok: true, state: 'pending', requestId: key, interactionId: null, retryAfterSec: Math.ceil(waitMs / 1000) } };
  store.put({ ...base, counted: true });
  store.putUsage({ pacificDate: date, videoSec: usage.videoSec + videoSec, requests: usage.requests + 1 });
  if (auto) store.putUsage({ ...autoUsage, requests: autoUsage.requests + 1 });
  store.putUsage({ pacificDate: GATE_KEY, videoSec: est, requests: t });

  // ── Gemini 생성 요청 — 정확히 1회 ──
  return finishCreate(await deps.gemini.create(req), base, deps, auto, false);
}

/** 생성 요청 결과 기록 (한 덩어리) — textLane이면 가벼운 모델 몫으로 되돌리기·막기 */
function finishCreate(created: Awaited<ReturnType<GeminiClient['create']>>, base: LedgerRow, deps: ExtractDeps, auto: boolean, textLane: boolean): ExtractResult {
  const { store, caps } = deps;
  const now = deps.now ?? Date.now;
  const workKey = base.key;
  const t2 = now();
  const cur = store.get(workKey) ?? { ...base, counted: true };
  if (created.kind === 'completed') {
    const row: LedgerRow = { ...cur, state: 'succeeded', leaseUntil: null, resultText: created.text, model: created.model, usageJson: created.usage ? JSON.stringify(created.usage) : null, updatedAt: t2 };
    store.put(row);
    store.putResult({ workKey, resultText: created.text, model: created.model, usageJson: row.usageJson, createdAt: t2 });
    return respond(row);
  }
  if (created.kind === 'created') {
    const row: LedgerRow = { ...cur, state: 'running', interactionId: created.interactionId, leaseUntil: null, updatedAt: t2 };
    store.put(row);
    return respond(row);
  }
  if (created.kind === 'rejected') {
    // Gemini가 처리하지 않은 것이 확실함 → 사용량 되돌림
    if (textLane) {
      const tu = store.getUsage(textKey(cur.pacificDate));
      store.putUsage({ ...tu, requests: Math.max(0, tu.requests - 1) });
    } else {
      const u = store.getUsage(cur.pacificDate);
      store.putUsage({ pacificDate: cur.pacificDate, videoSec: Math.max(0, u.videoSec - cur.durationSec), requests: Math.max(0, u.requests - 1) });
    }
    if (auto) {
      const a = store.getUsage(autoKey(cur.pacificDate));
      store.putUsage({ ...a, requests: Math.max(0, a.requests - 1) });
    }
    const code: AiFailureCode = created.reason === 'quota' ? 'gemini_quota' : created.reason === 'not_configured' ? 'gemini_not_configured' : 'gemini_rejected';
    // Google 한도 초과 → 모든 기기에서 초기화 시각까지 더 보내지 않는다
    if (code === 'gemini_quota') blockForToday(store, caps, cur.pacificDate, textLane);
    const upstream = created.httpStatus ? ` (Gemini HTTP ${created.httpStatus})` : '';
    const row: LedgerRow = { ...cur, state: 'failed', counted: false, consumed: false, leaseUntil: null, failureCode: code, failureMessage: `${created.message}${upstream}`, updatedAt: t2 };
    store.put(row);
    return respond(row);
  }
  const row: LedgerRow = { ...cur, state: 'failed', consumed: true, leaseUntil: null, failureCode: 'unknown', failureMessage: `${created.message}${created.httpStatus ? ` (Gemini HTTP ${created.httpStatus})` : ''}`, updatedAt: t2 };
  store.put(row);
  return respond(row);
}

/** 이미 있는 기록 이어가기: 진행 중이면 조회만, 끝났으면 그 결과 */
function continueRow(row: LedgerRow, deps: ExtractDeps, t: number): Promise<ExtractResult> | ExtractResult {
  const { store } = deps;
  if (row.state === 'creating') {
    if ((row.leaseUntil ?? 0) >= t) return respond(row);
    const unknown: LedgerRow = { ...row, state: 'failed', failureCode: 'unknown', failureMessage: '생성 요청의 결과를 확인하지 못했어요(사용한 것으로 셉니다).', consumed: true, leaseUntil: null, updatedAt: t };
    store.put(unknown);
    return respond(unknown);
  }
  if (row.state === 'running') return poll(row, deps);
  if (row.state === 'succeeded' && row.resultText === null) {
    const cached = store.getResult(workKeyOf(row.bodyHash));
    if (cached) return cachedResult(row, cached, row.key);
  }
  return respond(row);
}

/** running 기록 — 같은 interaction id로 조회만 한다 */
async function poll(row: LedgerRow, deps: ExtractDeps): Promise<ExtractResult> {
  const now = deps.now ?? Date.now;
  const r = await deps.gemini.get(row.interactionId!);
  const cur = deps.store.get(row.key) ?? row;
  if (cur.state !== 'running') return respond(cur); // 그사이 다른 조회가 끝냄
  const t = now();
  if (r.kind === 'running' || r.kind === 'retry_later') return respond(cur);
  let next: LedgerRow;
  if (r.kind === 'completed') {
    next = { ...cur, state: 'succeeded', resultText: r.text, model: r.model, usageJson: r.usage ? JSON.stringify(r.usage) : null, updatedAt: t };
    // 다른 기기·나중 요청이 같은 작업을 다시 생성하지 않도록 결과를 보관
    deps.store.putResult({ workKey: workKeyOf(cur.bodyHash), resultText: r.text, model: r.model, usageJson: next.usageJson, createdAt: t });
  } else if (r.kind === 'gone') next = { ...cur, state: 'failed', consumed: true, failureCode: 'expired', failureMessage: 'Gemini 결과 보관 기간(무료 1일)이 지나 조회할 수 없어요.', updatedAt: t };
  else {
    // 원인 확인용 상세를 기존 실패 메시지 칸에 함께 남긴다 (표 구조 그대로) — 생성 후 경과는 running이 된 시각(updatedAt) 기준
    const failureMessage = describeGeminiFailure(r.message, r.detail, row.interactionId, Math.max(0, Math.round((t - cur.updatedAt) / 1000)));
    const quota = isQuotaSignal([r.message, ...(r.detail?.errors ?? []).flatMap((e) => [e.code, e.message])].join(' '));
    if (quota) {
      // 작업이 한도 초과로 끝남: 처리되지 않은 작업이므로 '보류'(consumed=false) — 초기화 뒤 1번 이어서 보낼 수 있게.
      // 그리고 모든 기기에서 오늘은 더 보내지 않는다
      blockForToday(deps.store, deps.caps, pacificDate(t), isTextLaneName(row.videoId));
      next = { ...cur, state: 'failed', consumed: false, failureCode: 'gemini_quota', failureMessage: `${failureMessage} — Gemini 하루 한도를 넘었어요. 태평양 시간 자정(한국 시간 오후 4~5시) 이후 이어서 해요.`.slice(0, 1000), usageJson: r.detail?.usage ? JSON.stringify(r.detail.usage) : cur.usageJson, updatedAt: t };
    } else next = { ...cur, state: 'failed', consumed: true, failureCode: 'gemini_failed', failureMessage, usageJson: r.detail?.usage ? JSON.stringify(r.detail.usage) : cur.usageJson, updatedAt: t };
    // 실시간 로그(wrangler tail)에서만 보이는 한 줄 — 키·지시문·결과 내용은 넣지 않는다
    console.warn(JSON.stringify({ event: next.failureCode, task: ['dialogue', 'phrases', 'bmexamples', 'sentcheck', 'ask', 'game', 'gamecheck', 'chat', 'notesdlg', 'situdlg', 'situcheck', 'drillset', 'drillcheck', 'chatdlg', 'memoen', 'kopractice'].includes(row.videoId) ? row.videoId : 'video', status: r.detail?.status ?? r.status, errors: r.detail?.errors?.map((e) => e.code) ?? [], elapsedSec: Math.round((t - cur.updatedAt) / 1000) }));
  }
  deps.store.put(next);
  return respond(next);
}

/** "[Gemini 상태 failed · 오류 INTERNAL/13 · 생성 후 12초 · 토큰 입력 900 · 출력 0 · 작업 …abc123] 원래 메시지 (추가 오류: …)" — 최대 1,000자 */
export function describeGeminiFailure(message: string, detail: GeminiFailureDetail | undefined, interactionId: string | null, elapsedSec: number): string {
  const tags = [`Gemini 상태 ${detail?.status || '알 수 없음'}`];
  const codes = (detail?.errors ?? []).map((e) => e.code).filter(Boolean);
  if (codes.length) tags.push(`오류 ${codes.join(', ')}`);
  tags.push(`생성 후 ${elapsedSec}초`);
  const u = detail?.usage;
  if (u && (u.inputTokens !== null || u.outputTokens !== null)) tags.push(`토큰 입력 ${u.inputTokens ?? '-'} · 출력 ${u.outputTokens ?? '-'}${u.thoughtTokens !== null ? ` · 생각 ${u.thoughtTokens}` : ''}`);
  if (interactionId) tags.push(`작업 …${interactionId.slice(-6)}`);
  const extra = (detail?.errors ?? []).slice(1).map((e) => e.message).filter(Boolean);
  return `[${tags.join(' · ')}] ${message}${extra.length ? ` (추가 오류: ${extra.join(' / ')})` : ''}`.slice(0, 1000);
}

/** 알람·정리: 만료된 creating → 결과 모름, 오래된 본문·기록 삭제 (여러 번 실행돼도 결과 같음) */
export function sweepLedger(store: LedgerStore, now: number, retention: { resultMs: number; rowMs: number }) {
  for (const r of store.expiredCreating(now)) {
    store.put({ ...r, state: 'failed', failureCode: 'unknown', failureMessage: '생성 요청의 결과를 확인하지 못했어요(사용한 것으로 셉니다).', consumed: true, leaseUntil: null, updatedAt: now });
  }
  store.cleanup(now - retention.resultMs, now - retention.rowMs);
}

/** 테스트·점검용: 요청 본문의 작업 키 */
export async function workKeyForBody(body: unknown): Promise<string | null> {
  const req = validateTaskRequest(body);
  return req ? workKeyOf(await sha256(bodyHashSource(req))) : null;
}

/** 읽기 전용 사용량 (오늘·태평양 시간) — Gemini를 부르지 않고 기록도 바꾸지 않는다 */
export function readUsage(store: LedgerStore, caps: AiCaps, now = Date.now()): AiUsageResponse {
  const date = pacificDate(now);
  const u = store.getUsage(date);
  return {
    ok: true, date, requests: u.requests, dailyRequests: caps.dailyRequests,
    auto: { used: store.getUsage(autoKey(date)).requests, cap: caps.dailyAutoRequests ?? caps.dailyRequests },
    resetAt: nextPacificMidnight(now),
    phrases: { used: store.countCounted('phrases', date) },
    coach: { used: store.countCounted('bmexamples', date) + store.countCounted('sentcheck', date) },
    ask: { used: store.countCounted('ask', date) },
    text: { used: store.getUsage(textKey(date)).requests, cap: caps.dailyTextRequests ?? 16, model: caps.textModel ?? 'gemini-4-hydrogen' },
  };
}
