/**
 * Gemini Interactions API 클라이언트 (Worker·Durable Object·개발 서버 공용, 프레임워크 독립)
 *
 * - 공식 SDK를 쓰지 않는다: SDK는 생성 요청을 기본 4번 자동 재시도해 같은 요청이 여러 번 나갈 수 있다.
 *   여기서는 fetch를 정확히 한 번만 부르고, 실패해도 다시 보내지 않는다.
 * - 생성: POST /v1beta/interactions (background: true, store: true) → 몇 초 안에 interaction id
 * - 조회: GET /v1beta/interactions/{id} (새로 생성하지 않음)
 * - 키는 x-goog-api-key 헤더로만 보낸다. 응답·오류 메시지에 키를 넣지 않는다.
 * - YouTube 공개 영상 주소만 넘긴다(Google 공식 기능). 자막 직접 추출·영상 다운로드는 하지 않는다.
 */

import type { AiTaskRequest } from '../../src/types/aiApi.ts';
import { buildMemoEnPrompt, MEMOEN_SCHEMA, buildKoPracticePrompt, KOPRACTICE_SCHEMA, buildDrillSetPrompt, DRILLSET_SCHEMA, buildDrillCheckPrompt, DRILLCHECK_SCHEMA, buildChatPrompt, CHAT_SCHEMA, buildNotesDialoguePrompt, NOTESDLG_SCHEMA, buildChatDialoguePrompt, buildSituDialoguePrompt, SITUDLG_SCHEMA, buildSituCheckPrompt, SITUCHECK_SCHEMA, buildGamePrompt, GAME_SCHEMA, buildGameCheckPrompt, GAMECHECK_SLOT_SCHEMA, GAMECHECK_BOSS_SCHEMA, isTextLaneTask, buildBmExamplesPrompt, BMEXAMPLES_SCHEMA, buildSentCheckPrompt, SENTCHECK_SCHEMA, buildAskPrompt, ASK_SCHEMA, buildDaySentencesPrompt, DAYSENTENCES_SCHEMA, buildPhrasesPrompt, PHRASES_SCHEMA, buildContentPrompt, buildDayPackPrompt, buildDialoguePrompt, buildPackPrompt, buildTextCreateBody, CONTENT_SCHEMA, DAYPACK_SCHEMA, DIALOGUE_SCHEMA, PACK_SCHEMA } from './tasks.ts';

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.6-flash';
/**
 * 복습 게임 등 짧은 글 작업용 가벼운 모델 (영상 분석 모델과 무료 한도가 따로).
 * 앞 모델이 없다고(404 · 모델 이름 오류) 거절될 때만 다음 모델로 — 한도 초과(429)일 때는 바꾸지 않는다.
 * GEMINI_TEXT_MODEL 환경 값(쉼표로 여러 개)으로 바꿀 수 있다.
 */
export const DEFAULT_TEXT_MODELS = ['gemini-4-hydrogen', 'gemini-3.8-flash'];
/** 가벼운 모델 바로 받기(동기) 시간 제한 */
export const GEMINI_SYNC_TIMEOUT_MS = 50_000;
/** 가벼운 텍스트 모델 한 번 기다리는 시간 — 붐빌 때 60초를 다 기다리지 않고 예비 모델로 넘어간다 (두 번 합쳐도 Worker 요청 안에 끝남) */
export const GEMINI_TEXT_ATTEMPT_MS = 25_000;
/** 생성·조회 요청 하나의 시간 제한 (백그라운드라 생성은 보통 몇 초) */
export const GEMINI_REQUEST_TIMEOUT_MS = 60_000;

export interface GeminiUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  videoTokens: number | null;
}

export type GeminiCreateResult =
  | { kind: 'created'; interactionId: string; status: string }
  /** 바로 받기(가벼운 텍스트 모델)로 결과까지 받음 */
  | { kind: 'completed'; text: string; model: string | null; usage: GeminiUsage | null }
  /** Gemini가 처리하지 않은 것이 확실한 거절 (4xx) */
  | { kind: 'rejected'; httpStatus: number; reason: 'quota' | 'not_configured' | 'invalid'; message: string }
  /** 결과를 알 수 없음 (네트워크·시간 초과·5xx) — 사용한 것으로 본다 */
  | { kind: 'unknown'; httpStatus: number | null; message: string };

export type GeminiGetResult =
  | { kind: 'running'; status: string }
  | { kind: 'completed'; text: string; model: string | null; usage: GeminiUsage | null }
  | { kind: 'failed'; status: string; message: string; detail?: GeminiFailureDetail }
  /** 보관 기간이 지나 없음 (404) */
  | { kind: 'gone' }
  /** 이번 조회만 실패 (네트워크·5xx·429) — 나중에 다시 조회 */
  | { kind: 'retry_later'; httpStatus: number | null };

/** 완료되지 않고 끝난 작업의 상세 (원인 확인용 — 키·지시문 내용은 담지 않음) */
export interface GeminiFailureDetail {
  /** Gemini 작업 상태 (failed · cancelled · incomplete · budget_exceeded …) */
  status: string;
  /** 오류 목록 (코드·메시지, 최대 3개) */
  errors: { code: string; message: string }[];
  usage: (GeminiUsage & { thoughtTokens: number | null }) | null;
}

export interface GeminiClient {
  create(input: AiTaskRequest): Promise<GeminiCreateResult>;
  get(interactionId: string): Promise<GeminiGetResult>;
}

const RUNNING = new Set(['queued', 'in_progress']);

/** 응답 JSON 스키마 — minItems·maxItems 외의 길이 제한은 강제되지 않으므로 앱이 따로 검사한다 */
export const EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    language: { type: 'string', enum: ['ko', 'en', 'mixed'] },
    dayNumber: { type: 'integer' },
    transcript: {
      type: 'array',
      items: {
        type: 'object',
        properties: { start: { type: 'number' }, end: { type: 'number' }, text: { type: 'string' } },
        required: ['start', 'end', 'text'],
      },
    },
    keyExpressions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          meaningKo: { type: 'string' },
          sourceSentence: { type: 'string' },
          timestampSec: { type: 'number' },
          onScreen: { type: 'boolean' },
          confidence: { type: 'number' },
        },
        required: ['text', 'meaningKo', 'sourceSentence', 'timestampSec', 'onScreen', 'confidence'],
      },
    },
    introChunks: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, meaningKo: { type: 'string' }, timestampSec: { type: 'number' } },
        required: ['text', 'meaningKo', 'timestampSec'],
      },
    },
    notes: { type: 'string' },
  },
  required: ['language', 'dayNumber', 'transcript', 'keyExpressions', 'introChunks', 'notes'],
} as const;

export function buildPrompt(durationSec: number): string {
  const mm = Math.floor(durationSec / 60);
  const ss = String(Math.round(durationSec % 60)).padStart(2, '0');
  return `이 영상은 한국어 설명으로 영어 표현을 가르치는 영어 학습 영상이며, 길이는 정확히 ${durationSec}초(${mm}분 ${ss}초)입니다.
다음을 JSON으로만 답하세요. 설명은 한국어로 씁니다.
1. transcript: 영상에서 들리는 말을 처음부터 끝까지 빠짐없이 그대로 받아 적습니다. 예문을 따라 말하는 연습·반복 구간도 들리는 대로 적습니다. 한국어는 한국어로, 영어는 영어로 적고 번역하지 않습니다. 한 구간은 한두 문장이며, start·end는 영상 시작부터의 초입니다. 모든 시각은 0 이상 ${durationSec} 이하여야 합니다.
2. keyExpressions: 이 영상이 가르치는 핵심 영어 표현만 적습니다(개수를 채우려고 만들지 마세요). text는 영상에서 쓴 형태, meaningKo는 뜻, sourceSentence는 transcript에 있는 문장을 그대로 복사, timestampSec는 그 표현이 처음 설명되는 시각, onScreen은 말로는 안 나오고 화면 글자로만 나오면 true, confidence는 0~1.
3. introChunks: 핵심 표현 설명 전에 영상이 소개한 짧은 영어 덩어리·단어(없으면 빈 배열).
4. dayNumber: 제목이나 화면의 Day 번호(없으면 0). language: ko, en, mixed 중 하나.
5. notes: 잘 안 들렸거나 확신하지 못한 부분. 없으면 빈 문자열.
확신이 없으면 지어내지 말고 confidence와 notes로 표시하세요.`;
}

export function buildCreateBody(model: string, videoId: string, durationSec: number, prompt = buildPrompt(durationSec), schema: unknown = EXTRACTION_SCHEMA) {
  return {
    model,
    background: true,
    store: true,
    input: [
      { type: 'video', uri: `https://www.youtube.com/watch?v=${videoId}` },
      { type: 'text', text: prompt },
    ],
    response_format: { type: 'text', mime_type: 'application/json', schema },
  };
}

/** 작업 종류별 생성 요청 본문 — 자막 추출·Day 번호 문장 찾기만 영상 주소를 보내고, 나머지는 텍스트만 보낸다 */
export function createBodyFor(model: string, input: AiTaskRequest) {
  if (input.task === 'content') return buildTextCreateBody(model, buildContentPrompt(input), CONTENT_SCHEMA);
  if (input.task === 'dialogue') return buildTextCreateBody(model, buildDialoguePrompt(input), DIALOGUE_SCHEMA);
  if (input.task === 'pack') return buildTextCreateBody(model, buildPackPrompt(input), PACK_SCHEMA);
  if (input.task === 'daypack') return buildTextCreateBody(model, buildDayPackPrompt(input), DAYPACK_SCHEMA);
  if (input.task === 'phrases') return buildTextCreateBody(model, buildPhrasesPrompt(input), PHRASES_SCHEMA);
  if (input.task === 'bmexamples') return buildTextCreateBody(model, buildBmExamplesPrompt(input), BMEXAMPLES_SCHEMA);
  if (input.task === 'sentcheck') return buildTextCreateBody(model, buildSentCheckPrompt(input), SENTCHECK_SCHEMA);
  if (input.task === 'ask') return buildTextCreateBody(model, buildAskPrompt(input), ASK_SCHEMA);
  if (input.task === 'game') return buildTextCreateBody(model, buildGamePrompt(input), GAME_SCHEMA, true);
  if (input.task === 'gamecheck') return buildTextCreateBody(model, buildGameCheckPrompt(input), input.mode === 'slot' ? GAMECHECK_SLOT_SCHEMA : GAMECHECK_BOSS_SCHEMA, true);
  if (input.task === 'chat') return buildTextCreateBody(model, buildChatPrompt(input), CHAT_SCHEMA, true);
  if (input.task === 'notesdlg') return buildTextCreateBody(model, buildNotesDialoguePrompt(input), NOTESDLG_SCHEMA, true);
  if (input.task === 'chatdlg') return buildTextCreateBody(model, buildChatDialoguePrompt(input), NOTESDLG_SCHEMA, true);
  if (input.task === 'memoen') return buildTextCreateBody(model, buildMemoEnPrompt(input), MEMOEN_SCHEMA, true);
  if (input.task === 'kopractice') return buildTextCreateBody(model, buildKoPracticePrompt(input), KOPRACTICE_SCHEMA, true);
  if (input.task === 'situdlg') return buildTextCreateBody(model, buildSituDialoguePrompt(input), SITUDLG_SCHEMA, true);
  if (input.task === 'situcheck') return buildTextCreateBody(model, buildSituCheckPrompt(input), SITUCHECK_SCHEMA, true);
  if (input.task === 'drillset') return buildTextCreateBody(model, buildDrillSetPrompt(input), DRILLSET_SCHEMA, true);
  if (input.task === 'drillcheck') return buildTextCreateBody(model, buildDrillCheckPrompt(input), DRILLCHECK_SCHEMA, true);
  if (input.task === 'daysentences') return buildCreateBody(model, input.videoId, input.durationSec, buildDaySentencesPrompt(input), DAYSENTENCES_SCHEMA);
  return buildCreateBody(model, input.videoId, input.durationSec);
}

type Json = Record<string, unknown>;

/** completed 응답에서 model_output 단계의 text 조각을 순서대로 이어 붙인다 (SDK output_text와 같은 규칙) */
export function extractOutputText(interaction: Json): string {
  const steps = Array.isArray(interaction.steps) ? (interaction.steps as Json[]) : [];
  let text = '';
  for (const s of steps) {
    if (s?.type !== 'model_output' || !Array.isArray(s.content)) continue;
    for (const c of s.content as Json[]) if (c?.type === 'text' && typeof c.text === 'string') text += c.text;
  }
  return text;
}

export function extractUsage(interaction: Json): GeminiUsage | null {
  const u = interaction.usage as Json | undefined;
  if (!u || typeof u !== 'object') return null;
  const byModality = Array.isArray(u.input_tokens_by_modality) ? (u.input_tokens_by_modality as Json[]) : [];
  const video = byModality.find((m) => m?.modality === 'video');
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  return { inputTokens: num(u.total_input_tokens), outputTokens: num(u.total_output_tokens), videoTokens: num(video?.tokens) };
}

/** 실패 응답의 오류 목록 — code는 숫자·문자열 어느 쪽이든 문자열로 (status 이름이 따로 오면 함께) */
export function extractFailureDetail(interaction: Json, status: string): GeminiFailureDetail {
  const errs = Array.isArray(interaction.errors) ? (interaction.errors as Json[]) : interaction.error && typeof interaction.error === 'object' ? [interaction.error as Json] : [];
  const errors = errs.slice(0, 3).map((e) => {
    const parts = [e?.status, e?.code, e?.reason].filter((x) => (typeof x === 'string' && x) || typeof x === 'number').map(String);
    return { code: [...new Set(parts)].join('/').slice(0, 60), message: typeof e?.message === 'string' ? e.message.slice(0, 300) : '' };
  });
  const usage = extractUsage(interaction);
  const thought = (interaction.usage as Json | undefined)?.total_thought_tokens;
  return { status, errors, usage: usage ? { ...usage, thoughtTokens: typeof thought === 'number' ? thought : null } : null };
}

function errorMessage(json: Json | null): string {
  const e = json?.error as Json | undefined;
  if (typeof e?.message === 'string' && e.message) return e.message.slice(0, 300);
  return [e?.status, errorReason(json)].filter((x) => typeof x === 'string' && x).join(' ').slice(0, 300);
}

/** Google 오류 상세의 reason (예: API_KEY_INVALID) */
function errorReason(json: Json | null): string {
  const details = (json?.error as Json | undefined)?.details;
  if (!Array.isArray(details)) return '';
  for (const d of details as Json[]) if (typeof d?.reason === 'string') return d.reason;
  return '';
}

/** 'a, b' → ['a','b'] (비면 기본 목록) */
export function parseTextModels(v: string | undefined): string[] {
  const list = (v ?? '').split(',').map((x) => x.trim()).filter((x) => /^[A-Za-z0-9._-]{1,80}$/.test(x));
  return list.length ? [...new Set(list)] : [...DEFAULT_TEXT_MODELS];
}

/** 모델이 없거나 이 API에서 못 쓰는 모델이라는 거절인지 (그때만 다음 모델로) */
export function isModelUnavailable(status: number, json: Record<string, unknown> | null): boolean {
  if (status === 404) return true;
  if (status !== 400) return false;
  const msg = String(((json?.error as Record<string, unknown> | undefined)?.message as string | undefined) ?? '');
  return /model/i.test(msg) && /(not found|not supported|unsupported|invalid|unknown|does not exist)/i.test(msg) && !/API_KEY/.test(msg);
}

/** generateContent(표준 호출) 요청 본문 — Interactions API를 못 쓰는 모델·방식일 때 같은 지시문·같은 JSON 형식으로 */
export function buildGenerateBody(input: AiTaskRequest) {
  const b = createBodyFor('x', input) as { input: { type: string; text?: string }[]; response_format: { schema: unknown } };
  const text = b.input.filter((x) => x.type === 'text').map((x) => x.text ?? '').join('\n');
  return { contents: [{ role: 'user', parts: [{ text }] }], generationConfig: { responseMimeType: 'application/json', responseJsonSchema: b.response_format.schema } };
}

/** generateContent 응답의 글 (생각 조각은 빼고) */
export function extractGenerateText(json: Json): string {
  const cand = Array.isArray(json.candidates) ? (json.candidates as Json[])[0] : undefined;
  const parts = Array.isArray((cand?.content as Json | undefined)?.parts) ? ((cand!.content as Json).parts as Json[]) : [];
  return parts.filter((p) => !p?.thought && typeof p?.text === 'string').map((p) => p.text as string).join('');
}

function extractGenerateUsage(json: Json): GeminiUsage | null {
  const u = json.usageMetadata as Json | undefined;
  if (!u || typeof u !== 'object') return null;
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  return { inputTokens: num(u.promptTokenCount), outputTokens: num(u.candidatesTokenCount), videoTokens: null };
}

/**
 * 모델 목록에서 원하는 모델의 실제 API 이름 찾기 (AI Studio 화면 이름과 API 이름이 다를 때 — 예: …-preview-날짜).
 * 목록 조회는 생성 요청이 아니라 무료 한도를 쓰지 않는다. generateContent를 지원하는 모델만, 원하는 순서대로 최대 2개.
 */
export function pickDiscoveredModels(names: { name: string; methods: string[] }[], wanted: string[], tried: string[]): string[] {
  const score = (n: string) => {
    for (let i = 0; i < wanted.length; i++) {
      const w = wanted[i].toLowerCase();
      if (n.startsWith(w)) return i * 10;
      const core = w.replace(/^gemini-/, '');
      if (core.length >= 3 && n.includes(core)) return i * 10 + 5;
    }
    return -1;
  };
  return names
    .map((m) => ({ n: m.name.replace(/^models\//, ''), ok: m.methods.includes('generateContent') }))
    .filter((m) => m.ok && !tried.includes(m.n) && score(m.n.toLowerCase()) >= 0 && !/(tts|image|embedding|live|audio)/i.test(m.n))
    .sort((a, b) => score(a.n.toLowerCase()) - score(b.n.toLowerCase()) || a.n.length - b.n.length)
    .map((m) => m.n)
    .slice(0, 2);
}

/** 가벼운 모델이 실제로 통한 조합 (같은 Worker 인스턴스 동안 기억 — 다음 요청은 바로 그 조합으로) */
const workingText: { model: string | null; via: 'interactions' | 'generate' | null } = { model: null, via: null };
export const resetWorkingTextModel = () => {
  workingText.model = null;
  workingText.via = null;
};

export function createGeminiClient(opts: { apiKey: string | null; model?: string; textModels?: string[]; fetch: typeof fetch; timeoutMs?: number; textAttemptMs?: number; log?: (msg: string) => void }): GeminiClient {
  const model = opts.model?.trim() || DEFAULT_GEMINI_MODEL;
  const textModels = opts.textModels?.length ? opts.textModels : DEFAULT_TEXT_MODELS;
  const timeoutMs = opts.timeoutMs ?? GEMINI_REQUEST_TIMEOUT_MS;
  const headers = () => ({ 'x-goog-api-key': opts.apiKey ?? '', 'Content-Type': 'application/json', Accept: 'application/json' });

  /** 4xx 중 '처리되지 않은 것이 확실하고 이 모델·방식만의 문제'가 아닌 것 → 바로 끝낸다 (다른 모델로 바꿔도 소용없음) */
  const terminal = (status: number, json: Json | null): GeminiCreateResult | null => {
    if (status === 429) {
      const detail = errorMessage(json);
      return { kind: 'rejected', httpStatus: 429, reason: 'quota', message: `Gemini 무료 사용 한도에 도달했어요.${detail ? ` (${detail})` : ''}` };
    }
    if (status === 401 || status === 403) return { kind: 'rejected', httpStatus: status, reason: 'not_configured', message: `Gemini 키가 거부됐어요.${errorMessage(json) ? ` (${errorMessage(json)})` : ''}` };
    // Google은 잘못된 키를 400(API_KEY_INVALID)으로 돌려준다 — 요청 문제가 아니라 키 설정 문제로 보여 준다
    if (status === 400 && /API_KEY/.test(errorReason(json))) return { kind: 'rejected', httpStatus: 400, reason: 'not_configured', message: `Gemini 키가 올바르지 않아요 (${errorReason(json)}).` };
    if (status >= 500) return { kind: 'unknown', httpStatus: status, message: `Gemini 서버 오류(${status})` };
    return null;
  };

  const post = async (url: string, body: unknown, ms: number): Promise<{ res: Response; json: Json | null } | null> => {
    try {
      const res = await opts.fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
      return { res, json: (await res.json().catch(() => null)) as Json | null };
    } catch {
      return null;
    }
  };

  /**
   * 가벼운 텍스트 모델 (복습 게임 등) — 바로 받기.
   * 모델마다: ① Interactions API(바로 받기) → 4xx로 거절되면(처리 안 됨·한도 안 씀) ② 표준 generateContent.
   * 설정한 모델이 모두 안 되면 모델 목록에서 실제 이름을 찾아 한 번 더. 한도 초과(429)·키 문제·서버 오류(5xx)·응답 없음은 그 자리에서 끝낸다.
   */
  const createText = async (input: AiTaskRequest): Promise<GeminiCreateResult> => {
    // 짧은 답(예문 3개·메모 번역)은 25초만 기다리고 예비 모델로 — 긴 답(대화문 등)은 그대로 한 번에 오래 기다린다
    const short = input.task === 'memoen' || input.task === 'kopractice';
    const ms = short ? (opts.textAttemptMs ?? GEMINI_TEXT_ATTEMPT_MS) : Math.max(timeoutMs, GEMINI_SYNC_TIMEOUT_MS);
    const lostResult: GeminiCreateResult = { kind: 'unknown', httpStatus: null, message: 'Gemini에 요청을 보낸 뒤 응답을 받지 못했어요.' };
    const notes: string[] = [];
    /** 일시적 서버 오류(5xx)·응답 없음(시간 초과)을 받은 상태 — 그 모델은 건너뛰고 예비 모델로 한 번 넘어간다 (응답 없음은 0) */
    const busy: number[] = [];
    const lost = 'lost' as const;
    const serverError = (m: string, via: string, res: Response, json: Json | null): 'busy' => {
      busy.push(res.status);
      notes.push(`${m} ${via} HTTP ${res.status}${errorMessage(json) ? `: ${errorMessage(json).slice(0, 120)}` : ''}`);
      return 'busy';
    };
    const viaInteractions = async (m: string): Promise<GeminiCreateResult | null | 'busy' | typeof lost> => {
      const r = await post(`${GEMINI_BASE}/interactions`, createBodyFor(m, input), ms);
      if (!r) return lost;
      const { res, json } = r;
      if (res.ok && json && String(json.status ?? '') === 'completed') {
        const text = extractOutputText(json);
        if (text.trim()) return { kind: 'completed', text, model: typeof json.model === 'string' ? json.model : m, usage: extractUsage(json) };
        notes.push(`${m} Interactions: 빈 응답`);
        return null;
      }
      if (res.ok && json && typeof json.id === 'string') return { kind: 'created', interactionId: json.id, status: String(json.status ?? '') };
      if (res.status >= 500) return serverError(m, 'Interactions', res, json);
      const t = terminal(res.status, json);
      if (t) return t;
      notes.push(`${m} Interactions HTTP ${res.status}${errorMessage(json) ? `: ${errorMessage(json).slice(0, 120)}` : ''}`);
      return null;
    };
    const viaGenerate = async (m: string): Promise<GeminiCreateResult | null | 'busy' | typeof lost> => {
      const r = await post(`${GEMINI_BASE}/models/${encodeURIComponent(m)}:generateContent`, buildGenerateBody(input), ms);
      if (!r) return lost;
      const { res, json } = r;
      if (res.ok && json) {
        const text = extractGenerateText(json);
        if (text.trim()) return { kind: 'completed', text, model: typeof json.modelVersion === 'string' ? json.modelVersion : m, usage: extractGenerateUsage(json) };
        const why = String(((json.candidates as Json[] | undefined)?.[0]?.finishReason as string | undefined) ?? (json.promptFeedback as Json | undefined)?.blockReason ?? '');
        return { kind: 'unknown', httpStatus: res.status, message: `Gemini가 빈 답을 돌려줬어요${why ? ` (${why})` : ''}.` };
      }
      if (res.status >= 500) return serverError(m, 'generateContent', res, json);
      const t = terminal(res.status, json);
      if (t) return t;
      notes.push(`${m} generateContent HTTP ${res.status}${errorMessage(json) ? `: ${errorMessage(json).slice(0, 120)}` : ''}`);
      return null;
    };
    /** 응답 없음(시간 초과·연결 끊김) — 붐빌 때 흔하다. 예비 모델로 넘어간다 */
    const noAnswer = (m: string, via: string): 'busy' => {
      busy.push(0);
      notes.push(`${m} ${via}: ${Math.round(ms / 1000)}초 안에 응답 없음`);
      return 'busy';
    };
    const tryModel = async (m: string, only?: 'interactions' | 'generate'): Promise<GeminiCreateResult | null> => {
      if (only !== 'generate') {
        const a0 = await viaInteractions(m);
        const a = a0 === lost ? (short ? noAnswer(m, 'Interactions') : lostResult) : a0;
        // 일시적 서버 오류(503 과부하 등) → 같은 모델로 다른 방식은 시도하지 않고 다음(예비) 모델로
        if (a === 'busy') return null;
        if (a) {
          if (a.kind === 'completed' || a.kind === 'created') Object.assign(workingText, { model: m, via: 'interactions' });
          return a;
        }
      }
      const b0 = await viaGenerate(m);
      const b = b0 === lost ? (short ? noAnswer(m, 'generateContent') : lostResult) : b0;
      if (b === 'busy') return null;
      if (b?.kind === 'completed') Object.assign(workingText, { model: m, via: 'generate' });
      return b;
    };
    /** 서버 오류만 받고 끝났을 때 — 503(과부하)만이면 처리되지 않은 것이 확실 → 거절(오늘 횟수 되돌림), 그 밖 5xx는 사용한 것으로 */
    const busyResult = (): GeminiCreateResult => {
      const message = `Gemini 서버가 지금 붐벼요 — 잠시 뒤 다시 시도해 주세요. (${notes.join(' / ')})`.slice(0, 600);
      // 503(과부하)·응답 없음만이면 결과를 하나도 못 받음 → 거절(오늘 횟수 되돌림). 그 밖 5xx는 사용한 것으로
      if (busy.every((x) => x === 503 || x === 0)) return { kind: 'rejected', httpStatus: busy.includes(503) ? 503 : 504, reason: 'invalid', message };
      return { kind: 'unknown', httpStatus: busy.filter((x) => x).pop() ?? null, message };
    };

    const tried: string[] = [];
    // 지난번에 통한 조합부터 (설정 목록에 있거나 목록에서 찾은 모델)
    if (workingText.model) {
      const r = await tryModel(workingText.model, workingText.via === 'generate' ? 'generate' : undefined);
      if (r) return r;
      tried.push(workingText.model);
      resetWorkingTextModel();
    }
    for (const m of textModels) {
      if (tried.includes(m)) continue;
      tried.push(m);
      const r = await tryModel(m);
      if (r) return r;
    }
    // 서버 오류(5xx)를 받았으면 이름 문제가 아니므로 모델 목록 찾기는 하지 않는다
    if (busy.length) return busyResult();
    // 설정한 이름이 모두 안 되면 → 모델 목록에서 실제 API 이름을 찾아 본다 (목록 조회는 무료 한도를 쓰지 않음)
    let found: string[] = [];
    try {
      const res = await opts.fetch(`${GEMINI_BASE}/models?pageSize=1000`, { method: 'GET', headers: headers(), signal: AbortSignal.timeout(timeoutMs) });
      const json = (await res.json().catch(() => null)) as Json | null;
      const list = Array.isArray(json?.models) ? (json!.models as Json[]) : [];
      found = pickDiscoveredModels(
        list.map((x) => ({ name: String(x?.name ?? ''), methods: Array.isArray(x?.supportedGenerationMethods) ? (x.supportedGenerationMethods as unknown[]).map(String) : [] })),
        textModels,
        tried,
      );
      if (!res.ok) notes.push(`모델 목록 HTTP ${res.status}`);
      else if (!found.length) notes.push('모델 목록에 맞는 모델 없음');
    } catch {
      notes.push('모델 목록을 받지 못함');
    }
    for (const m of found) {
      tried.push(m);
      const r = await tryModel(m);
      if (r) return r;
    }
    const message = `가벼운 AI 모델을 쓸 수 없어요 — ${notes.join(' / ')}`.slice(0, 600);
    opts.log?.(`[text-lane] ${message}`);
    return { kind: 'rejected', httpStatus: 400, reason: 'invalid', message };
  };

  return {
    async create(input) {
      if (!opts.apiKey) return { kind: 'rejected', httpStatus: 0, reason: 'not_configured', message: '서버에 Gemini 키가 설정되지 않았어요.' };
      if (isTextLaneTask(input)) {
        const r = await createText(input);
        if (r.kind === 'rejected' || r.kind === 'unknown') opts.log?.(`[text-lane] ${r.kind} ${r.httpStatus ?? ''} ${r.message}`);
        return r;
      }
      let res: Response;
      try {
        // 정확히 한 번만 보낸다 (재시도 없음)
        res = await opts.fetch(`${GEMINI_BASE}/interactions`, {
          method: 'POST',
          headers: headers(),
          body: JSON.stringify(createBodyFor(model, input)),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        return { kind: 'unknown', httpStatus: null, message: 'Gemini에 요청을 보낸 뒤 응답을 받지 못했어요.' };
      }
      const json = (await res.json().catch(() => null)) as Json | null;
      if (res.ok && json && typeof json.id === 'string') return { kind: 'created', interactionId: json.id, status: String(json.status ?? '') };
      const t = terminal(res.status, json);
      if (t) return res.status === 401 || res.status === 403 ? { kind: 'rejected', httpStatus: res.status, reason: 'not_configured', message: 'Gemini 키가 거부됐어요.' } : t;
      if (res.status >= 400 && res.status < 500) return { kind: 'rejected', httpStatus: res.status, reason: 'invalid', message: errorMessage(json) || 'Gemini가 요청을 거부했어요.' };
      return { kind: 'unknown', httpStatus: res.status, message: `Gemini 서버 오류(${res.status})` };
    },

    async get(interactionId) {
      let res: Response;
      try {
        res = await opts.fetch(`${GEMINI_BASE}/interactions/${encodeURIComponent(interactionId)}`, { method: 'GET', headers: headers(), signal: AbortSignal.timeout(timeoutMs) });
      } catch {
        return { kind: 'retry_later', httpStatus: null };
      }
      if (res.status === 404) return { kind: 'gone' };
      const json = (await res.json().catch(() => null)) as Json | null;
      if (!res.ok || !json) return { kind: 'retry_later', httpStatus: res.status };
      const status = String(json.status ?? '');
      if (RUNNING.has(status)) return { kind: 'running', status };
      if (status === 'completed') {
        return { kind: 'completed', text: extractOutputText(json), model: typeof json.model === 'string' ? json.model : null, usage: extractUsage(json) };
      }
      const errs = Array.isArray(json.errors) ? (json.errors as Json[]) : [];
      const msg = typeof errs[0]?.message === 'string' ? String(errs[0].message).slice(0, 300) : '';
      return { kind: 'failed', status, message: msg || `Gemini 작업이 '${status}' 상태로 끝났어요.`, detail: extractFailureDetail(json, status) };
    },
  };
}
