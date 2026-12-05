import { parseDayNumber } from '@/db/upgradeV2toV3';
import type { DayAssignment, KeySentence, Transcript, Video } from '@/types/models';
import { normalizeExpressionKey } from '@/utils/text';
import { extractNumberedSentences } from './numberedSentences';

/**
 * Day 1~100 시리즈 판별 — 한 곳에서만 정한다 (저장하지 않고 매번 계산, DB 변경 없음)
 *
 * 1. Day 정리에서 확정(confirmed)한 번호가 있으면 그 번호 (제목과 달라도 확정 번호가 우선, 제안만 된 번호는 쓰지 않음)
 * 2. 없으면 제목의 [Day N]
 * 3. 1~100이면 Day 영상, 그 밖(0, 101 이상, 형식 불일치)은 일반 영상
 *
 * Day 영상은 자동 AI 자료 생성(자막 추출·AI 자막·대화문)을 하지 않는다. 대화문은 'Day 자료 만들기'를 눌렀을 때만 요청한다.
 * 예외: 번호 문장이 하나도 없는 Day 영상은 Gemini가 영상에서 번호 문장만 찾는다 (하루 자동 준비 몫 안에서 자동, 또는 사용자가 눌러서). 재료: 영상 원문 번호 문장(기본 포함 — 예전에 AI가 자막에서 찾아 저장한 번호 문장,
 * 그리고 저장된 자막의 "1. …" 번호 문장) + 사용자가 직접 입력하거나 자막에서 고른 문장 − 사용자가 뺀 문장, 같은 문장은 한 번만.
 * 주요 표현(AI가 뽑은 Chunk·짧은 표현)은 Day 핵심 문장이 아니다 — 재료·개수에 넣지 않는다.
 */

export const DAY_SERIES_MIN = 1;
export const DAY_SERIES_MAX = 100;
/** Day 자료 재료 문장 개수 (서버 한도와 같음) */
export const DAY_SENTENCE_MIN = 1;
export const DAY_SENTENCE_MAX = 20;
/** 문장 1개 최대 길이 (서버 한도) — 넘으면 자르지 않고 거절 (원문 보존) */
export const DAY_SENTENCE_CHARS = 500;

export interface DaySeries {
  isDay: boolean;
  dayNumber: number | null;
}

export function daySeriesOf(video: Pick<Video, 'title'>, day: Pick<DayAssignment, 'dayNumber' | 'status'> | undefined | null): DaySeries {
  const n = day && day.status === 'confirmed' ? day.dayNumber : parseDayNumber(video.title);
  return typeof n === 'number' && Number.isInteger(n) && n >= DAY_SERIES_MIN && n <= DAY_SERIES_MAX ? { isDay: true, dayNumber: n } : { isDay: false, dayNumber: null };
}

/** 사용자 문장: 직접 입력하거나 자막에서 고른 문장 (AI가 뽑은 문장은 제외), 사용자가 정한 순서대로 */
export function userSentencesOf(sentences: KeySentence[]): KeySentence[] {
  return sentences.filter((s) => s.origin !== 'ai_extracted').sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));
}

/**
 * Day 자료를 만들 수 있는지 (문장 개수·길이) — 안 되면 이유.
 * 문제가 있으면 문장 일부만 빼고 보내지 않는다: 요청 전체를 보내지 않고, 어느 문장(사용자 순서 번호)이 문제인지 알려 준다.
 * sentences는 userSentencesOf 순서(= 화면·요청의 번호 순서)로 넘긴다.
 */
export function daySentenceProblem(sentences: KeySentence[]): string | null {
  if (sentences.length < DAY_SENTENCE_MIN) return '핵심 문장을 1개 이상 입력해 주세요.';
  if (sentences.length > DAY_SENTENCE_MAX) return `핵심 문장은 ${DAY_SENTENCE_MAX}개까지 쓸 수 있어요 (지금 ${sentences.length}개). 문장을 줄인 뒤 다시 만들어 주세요.`;
  const preview = (t: string) => `“${t.trim().slice(0, 30)}${t.trim().length > 30 ? '…' : ''}”`;
  // 번호는 핵심 문장 카드에 보이는 번호(order)
  const empty = sentences.flatMap((s) => (s.english.trim() ? [] : [daySentenceLabel(s)]));
  if (empty.length) return `영어 문장이 비어 있는 핵심 문장이 있어요 (${empty.join(', ')}). 이 문장을 ‘Day 자료에서 빼기’ 하면 나머지 문장으로 만들 수 있어요.`;
  const long = sentences.flatMap((s) => (s.english.length > DAY_SENTENCE_CHARS ? [`${daySentenceLabel(s)} ${preview(s.english)} ${s.english.length}자`] : []));
  if (long.length)
    return `${DAY_SENTENCE_CHARS}자가 넘는 핵심 문장이 있어 Day 자료를 만들지 않았어요: ${long.join(' · ')}. 원문은 자르지 않아요 — 이 문장을 ‘Day 자료에서 빼기’ 하면 나머지 문장으로 만들 수 있어요 (문장·학습 기록은 그대로).`;
  return null;
}

// ─────────────────────────────────────────────
// Day 자료에서 뺀 문장 (appMeta 'dayExclusions' — 문장·학습 기록은 건드리지 않고 이 기록만 바꾼다)
// ─────────────────────────────────────────────

/** appMeta 키. 값: { [영상 id]: [뺀 문장 id, …] } — 없으면 뺀 문장 없음 */
export const DAY_EXCLUSIONS_META_KEY = 'dayExclusions';
export type DayExclusions = Record<string, string[]>;

/** 저장된 값을 읽기 (형식이 다르거나 없으면 빈 값 — 기존 데이터는 '뺀 문장 없음') */
export function parseDayExclusions(value: unknown): DayExclusions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: DayExclusions = {};
  for (const [videoId, ids] of Object.entries(value as Record<string, unknown>)) {
    if (Array.isArray(ids)) out[videoId] = [...new Set(ids.filter((x): x is string => typeof x === 'string'))];
  }
  return out;
}

export const excludedSetOf = (all: DayExclusions, videoId: string): Set<string> => new Set(all[videoId] ?? []);

/**
 * 영상 원문 후보: 예전에 AI가 자막에서 찾아 저장한 번호 문장 (origin ai_extracted + aiNumber), 영상 번호순.
 * 실제 영상 원문이라고 확정하지 않는다 — 화면에 '영상 원문 후보 (AI가 자막에서 찾음 · 확인 필요)'로 보여 주고 사용자가 뺄 수 있다.
 * 같은 문장(대소문자·공백 무시)은 한 번만. 없으면 빈 목록 (새로 만들지 않음)
 */
export function originalCandidatesOf(sentences: KeySentence[]): KeySentence[] {
  const seen = new Set<string>();
  return sentences
    .filter((s) => s.origin === 'ai_extracted' && typeof s.aiNumber === 'number')
    .sort((a, b) => a.aiNumber! - b.aiNumber! || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .filter((s) => {
      const k = normalizeExpressionKey(s.english);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

export const isOriginalCandidate = (s: KeySentence) => s.origin === 'ai_extracted' && typeof s.aiNumber === 'number';

/** Day 자료 재료 후보 전체 (빼기 전): 영상 원문 후보(번호순) → 사용자 문장(직접 입력·자막에서 고름, 사용자 순서) */
export function daySourceSentences(sentences: KeySentence[]): KeySentence[] {
  return [...originalCandidatesOf(sentences), ...userSentencesOf(sentences)];
}

/**
 * Day 자료에 실제로 쓰는 문장: 재료 후보 중 사용자가 빼지 않은 것, 같은 문장은 한 번만 (앞에 있는 것 — 원문 후보 우선).
 * 원문 후보를 뺐고 같은 문장을 사용자가 따로 넣었다면 사용자 문장이 쓰인다
 */
export function includedDaySentences(sentences: KeySentence[], excluded: ReadonlySet<string>): KeySentence[] {
  const seen = new Set<string>();
  return daySourceSentences(sentences).filter((s) => {
    if (excluded.has(s.id)) return false;
    // 확인 필요 자막 번호 문장은 사용자가 확인하고 넣기 전까지 재료가 아니다 (요청·개수에서 빠짐)
    if (s.numberReview) return false;
    const k = normalizeExpressionKey(s.english);
    if (k && seen.has(k)) return false;
    if (k) seen.add(k);
    return true;
  });
}

/** Day 자료에서 뺀 문장 (원문 후보 → 사용자 문장 순). 지워진 문장의 id는 무시 */
export function excludedDaySentences(sentences: KeySentence[], excluded: ReadonlySet<string>): KeySentence[] {
  return daySourceSentences(sentences).filter((s) => excluded.has(s.id));
}

/** 화면·안내용 이름: 원문 후보는 '원문 후보 n번'(영상 번호), 사용자 문장은 카드 번호 'n번' */
export const daySentenceLabel = (s: KeySentence) => (isOriginalCandidate(s) ? `원문 후보 ${s.aiNumber}번` : `${s.order}번`);

// ─────────────────────────────────────────────
// 자막 번호 문장 (AI 없이 저장된 자막에서 — numberedSentences.ts)
// ─────────────────────────────────────────────

/** 같은 영상·번호·문장이면 항상 같은 id (뺀 문장 기록이 저장 전후로 이어지게). 자막 글자가 바뀌면 다른 id */
export function numberedSentenceId(videoId: string, number: number, text: string): string {
  let h = 0x811c9dc5;
  for (const ch of normalizeExpressionKey(text)) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `ks-num-${videoId}-${number}-${h.toString(16).padStart(8, '0')}`;
}

export const isSubtitleNumbered = (s: Pick<KeySentence, 'numberSource'>) => s.numberSource === 'transcript';
/** Gemini가 영상에서 찾은 번호 문장 (자막이 없는 Day 영상) */
export const isVideoNumbered = (s: Pick<KeySentence, 'numberSource'>) => s.numberSource === 'video';

/** Gemini가 영상에서 찾은 번호 문장 id — 같은 영상·번호·문장이면 같은 id (두 번 저장되지 않게) */
export function videoNumberedSentenceId(videoId: string, number: number, text: string): string {
  return numberedSentenceId(videoId, number, text).replace(/^ks-num-/, 'ks-vnum-');
}

/**
 * 확인 필요 자막 번호 문장 중 사용자가 확인하고 Day 자료에 넣기로 한 문장 — appMeta 'dayReviewConfirmed' { [영상 id]: [문장 id, …] }
 * (뺀 문장 기록 'dayExclusions'와 따로. 형식이 같아 parseDayExclusions·excludedSetOf로 읽는다)
 */
export const DAY_REVIEW_CONFIRMED_META_KEY = 'dayReviewConfirmed';

/**
 * 자막 번호 문장 중 아직 저장되지 않은 것 → 화면·재료 계산용 문장 객체 (DB에 쓰지 않음).
 * 이미 저장된 영상 원문 문장(예전 AI 번호 문장 · 저장된 자막 번호 문장)과 번호나 문장이 같으면 저장된 쪽을 쓴다 (Day 11처럼 이미 있는 영상은 그대로).
 * 실제 저장은 'Day 자료 만들기' 결과를 저장할 때 그 자료에 쓰인 문장만 (materializeSubtitleCandidates)
 */
export function subtitleCandidatesOf(
  videoId: string,
  stored: KeySentence[],
  transcript: Pick<Transcript, 'segments' | 'rawText' | 'updatedAt'> | null | undefined,
  /** 확인 필요 문장 중 사용자가 확인하고 넣기로 한 문장 id — 이 문장은 확인 필요가 아닌 보통 번호 문장처럼 재료가 된다 */
  confirmed: ReadonlySet<string> = new Set(),
): KeySentence[] {
  if (!transcript) return [];
  const { sentences } = extractNumberedSentences(transcript);
  if (!sentences.length) return [];
  const have = originalCandidatesOf(stored);
  const numbers = new Set(have.map((s) => s.aiNumber));
  const keys = new Set(have.map((s) => normalizeExpressionKey(s.english)));
  const ids = new Set(stored.map((s) => s.id));
  const at = transcript.updatedAt ?? '';
  return sentences
    .filter((x) => !numbers.has(x.number) && !keys.has(normalizeExpressionKey(x.text)))
    .map((x) => {
      const id = numberedSentenceId(videoId, x.number, x.text);
      const review = x.needsReview ? (confirmed.has(id) ? { numberReviewConfirmed: true } : { numberReview: true }) : {};
      return {
        id, createdAt: at, updatedAt: at, videoId, order: 10_000 + x.number, english: x.text, korean: '', expressionIds: [],
        situation: '', timestampSec: x.startSec, status: 'not_started' as const, correctCount: 0, wrongCount: 0, origin: 'ai_extracted' as const, aiNumber: x.number,
        numberSource: 'transcript' as const, selected: false, ...review,
      };
    })
    .filter((s) => !ids.has(s.id));
}

/** 저장된 문장 + 아직 저장되지 않은 자막 번호 문장 (Day 영상의 화면·재료 계산용 — 저장된 문장은 그대로) */
export function withSubtitleCandidates(
  videoId: string,
  stored: KeySentence[],
  transcript: Pick<Transcript, 'segments' | 'rawText' | 'updatedAt'> | null | undefined,
  confirmed: ReadonlySet<string> = new Set(),
): KeySentence[] {
  const extra = subtitleCandidatesOf(videoId, stored, transcript, confirmed);
  return extra.length ? [...stored, ...extra] : stored;
}

/**
 * Day 자료 저장 때: 자료에 쓰인 자막 번호 문장 중 아직 DB에 없는 것을 새 핵심 문장 레코드로 (추가만, 기존 문장은 건드리지 않음).
 * order는 이 영상의 기존 문장과 겹치지 않게 뒤에 붙인다
 */
export function materializeSubtitleCandidates(used: KeySentence[], existing: KeySentence[], now: string): KeySentence[] {
  const ids = new Set(existing.map((s) => s.id));
  let order = Math.max(0, ...existing.map((s) => s.order));
  return used
    .filter((s) => isSubtitleNumbered(s) && !ids.has(s.id))
    .sort((a, b) => a.aiNumber! - b.aiNumber!)
    // 확인 필요 표시는 화면 계산용이라 저장하지 않는다
    .map(({ numberReview: _review, numberReviewConfirmed: _confirmed, ...s }) => ({ ...s, createdAt: now, updatedAt: now, order: ++order }));
}

/**
 * 같은 문장은 한 레코드로 (복습 기록 공유): 저장할 때 자료에 쓰인 자막 번호 문장(아직 저장 전)과 같은 문장
 * (대소문자·공백·끝 구두점 무시)이 이 영상에 이미 저장돼 있으면 새로 만들지 않고 그 문장에 연결한다.
 * map: 요청 번호 → 문장 id. 반환: 바꾼 map (저장된 문장은 그대로)
 */
export function reuseExistingSentences(map: Map<number, string>, current: KeySentence[], existing: KeySentence[]): Map<number, string> {
  const stored = new Set(existing.map((s) => s.id));
  const byId = new Map(current.map((s) => [s.id, s]));
  const byKey = new Map<string, string>();
  for (const s of existing) {
    const k = normalizeExpressionKey(s.english);
    if (k && !byKey.has(k)) byKey.set(k, s.id);
  }
  const taken = new Set([...map.values()].filter((id) => stored.has(id)));
  const out = new Map<number, string>();
  for (const [n, id] of map) {
    if (stored.has(id)) {
      out.set(n, id);
      continue;
    }
    const s = byId.get(id);
    const reuse = s ? byKey.get(normalizeExpressionKey(s.english)) : undefined;
    if (reuse && !taken.has(reuse)) {
      taken.add(reuse);
      out.set(n, reuse);
    } else out.set(n, id);
  }
  return out;
}
