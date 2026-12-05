import { AI_DAYSENTENCES_PROMPT_VERSION, CONTENT_LIMITS, type AiDaySentencesRequest } from '@/types/aiApi';
import type { DayAssignment, KeySentence, Video } from '@/types/models';
import { normalizeExpressionKey } from '@/utils/text';
import { DAY_SENTENCE_CHARS, DAY_SENTENCE_MAX, daySeriesOf, originalCandidatesOf, userSentencesOf, videoNumberedSentenceId } from './daySeries';

/**
 * 자막이 없는 Day 1~100 영상: Gemini가 영상을 보고 번호와 함께 가르친 영어 문장을 찾는다 (문장만 — 대화문은 'Day 자료 만들기'로).
 * - 대상: 번호 문장·직접 넣은 문장이 하나도 없고 Day 자료도 없는 Day 영상 (영상 길이를 알아야 함)
 * - 찾은 문장은 영상 원문 후보(origin ai_extracted + aiNumber, numberSource 'video')로 추가만 한다.
 *   화면에는 'Gemini가 영상에서 찾음 · 확인 필요'로 보이고, 기본으로 Day 자료에 포함되며 틀린 문장은 뺄 수 있다
 * - 그 사이 문장이 생겼으면(직접 입력·다른 기기) 저장하지 않는다
 */

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const LATIN = /[A-Za-z]{2,}/;

export function buildDaySentencesRequest(video: Video, day: DayAssignment | undefined, variant = 1): AiDaySentencesRequest {
  return {
    task: 'daysentences',
    videoId: video.youtubeVideoId!,
    durationSec: Math.max(1, Math.round(video.durationSec ?? 0)),
    title: video.title.slice(0, CONTENT_LIMITS.titleChars),
    dayNumber: daySeriesOf(video, day).dayNumber,
    promptVersion: AI_DAYSENTENCES_PROMPT_VERSION,
    ...(variant >= 2 ? { variant: Math.min(99, variant) } : {}),
  };
}

/** 이 Day 영상에 Day 재료로 쓸 문장이 하나라도 있는지 (원문 후보·직접 넣은 문장) */
export const hasDaySentences = (stored: KeySentence[]) => originalCandidatesOf(stored).length > 0 || userSentencesOf(stored).length > 0;

export interface FoundDaySentence {
  number: number;
  text: string;
  meaningKo: string;
  startSec: number | null;
}

export type DaySentencesCheck = { ok: true; sentences: FoundDaySentence[]; dropped: number; notes: string } | { ok: false; error: string };

/**
 * Gemini 결과 검사 — 영어 문장만, 번호·문장 중복은 한 번만, 번호순, 최대 20개.
 * 문장은 고치지 않는다 (공백만 정리). 쓸 수 있는 문장이 없으면 sentences가 빈 배열
 */
export function validateDaySentences(text: string, durationSec: number | null): DaySentencesCheck {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'JSON 형식이 아니에요.' };
  }
  const list = (raw as { sentences?: unknown } | null)?.sentences;
  if (!Array.isArray(list)) return { ok: false, error: 'sentences 목록이 없어요.' };
  const notes = typeof (raw as { notes?: unknown }).notes === 'string' ? ((raw as { notes: string }).notes).slice(0, 500) : '';
  const numbers = new Set<number>();
  const keys = new Set<string>();
  const out: FoundDaySentence[] = [];
  let dropped = 0;
  for (const x of list as Record<string, unknown>[]) {
    const number = x?.number;
    const t = typeof x?.text === 'string' ? x.text.replace(/\s+/g, ' ').trim() : '';
    const key = normalizeExpressionKey(t);
    if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > 999 || !t || t.length > DAY_SENTENCE_CHARS || HANGUL.test(t) || !LATIN.test(t) || numbers.has(number) || !key || keys.has(key)) {
      dropped++;
      continue;
    }
    numbers.add(number);
    keys.add(key);
    const sec = typeof x.timestampSec === 'number' && Number.isFinite(x.timestampSec) && x.timestampSec >= 0 && (durationSec == null || x.timestampSec <= durationSec) ? Math.round(x.timestampSec) : null;
    out.push({ number, text: t, meaningKo: typeof x.meaningKo === 'string' ? x.meaningKo.trim().slice(0, DAY_SENTENCE_CHARS) : '', startSec: sec });
  }
  out.sort((a, b) => a.number - b.number);
  if (out.length > DAY_SENTENCE_MAX) {
    dropped += out.length - DAY_SENTENCE_MAX;
    out.length = DAY_SENTENCE_MAX;
  }
  return { ok: true, sentences: out, dropped, notes };
}

/** 저장할 핵심 문장 레코드 (영상 원문 후보 · Gemini가 영상에서 찾음) */
export function videoSentenceRecords(videoId: string, found: FoundDaySentence[], requestId: string, now: string): KeySentence[] {
  return found.map((x) => ({
    id: videoNumberedSentenceId(videoId, x.number, x.text),
    createdAt: now,
    updatedAt: now,
    videoId,
    order: x.number,
    english: x.text,
    korean: x.meaningKo,
    expressionIds: [],
    situation: '',
    timestampSec: x.startSec,
    status: 'not_started' as const,
    correctCount: 0,
    wrongCount: 0,
    origin: 'ai_extracted' as const,
    aiNumber: x.number,
    numberSource: 'video' as const,
    selected: false,
    contentRequestId: requestId,
  }));
}
