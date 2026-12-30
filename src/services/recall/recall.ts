import type { MyChunk } from '@/repositories/poolStore';
import { isSpeakDue, type SpeakStat } from '@/services/speak/speak';
import { toDateKey } from '@/utils/date';
import { splitSentences } from '@/services/notebook/notebook';

/**
 * 🗣 한글 보고 영어로 뱉기 — 내가 만들고 저장한 '내 문장'(내 청크 리스트) 누적 복습 (순수 함수 · AI 없음)
 * - 저장한 다음 날부터 나온다. 간격은 바로 말하기와 같은 1·3·7·14·30일 (기록은 speakStats에 'rv|' 키로)
 * - 한 판 = 5문장. 바로 나왔어요 → 다음 간격 · 좀 헷갈렸어요 → 내일 다시
 */

export const RECALL_ROUND = 5;
export const RECALL_PREFIX = 'rv|';
export const recallKey = (chunkId: string) => `${RECALL_PREFIX}${chunkId}`;
export const isRecallKey = (key: string) => key.startsWith(RECALL_PREFIX);

export type RecallGrade = 'fast' | 'slow';
export const RECALL_GRADE_LABEL: Record<RecallGrade, string> = { fast: '바로 나왔어요', slow: '좀 헷갈렸어요' };

export interface RecallCard {
  key: string;
  chunkId: string;
  en: string;
  ko: string;
  /** 0 = 처음 · 5 = 30일 간격 */
  level: number;
  isNew: boolean;
}

const ofChunk = (c: Pick<MyChunk, 'id' | 'en' | 'ko'>, stat: SpeakStat | undefined): RecallCard => ({ key: recallKey(c.id), chunkId: c.id, en: c.en, ko: c.ko, level: stat?.level ?? 0, isNew: !stat });

/** 오늘 꺼낼 내 문장 — 기한이 된 것(오래 밀린 순) → 아직 한 번도 안 한 것(어제까지 저장한 것, 먼저 저장한 순) */
export function dueRecall(chunks: Pick<MyChunk, 'id' | 'en' | 'ko' | 'removedAt' | 'createdAt'>[], stats: Record<string, SpeakStat>, now = new Date()): RecallCard[] {
  const today = toDateKey(now);
  const live = chunks.filter((c) => !c.removedAt && c.ko.trim() && c.en.trim());
  const due = live
    .filter((c) => stats[recallKey(c.id)] && isSpeakDue(stats[recallKey(c.id)], now))
    .sort((a, b) => stats[recallKey(a.id)].nextAt.localeCompare(stats[recallKey(b.id)].nextAt));
  const fresh = live.filter((c) => !stats[recallKey(c.id)] && toDateKey(new Date(c.createdAt)) < today).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return [...due, ...fresh].map((c) => ofChunk(c, stats[recallKey(c.id)]));
}

/** 다음에 돌아올 날 (오늘 할 것이 없을 때 안내용) — 오늘 저장한 것은 내일 */
export function nextRecallDate(chunks: Pick<MyChunk, 'id' | 'en' | 'ko' | 'removedAt' | 'createdAt'>[], stats: Record<string, SpeakStat>, now = new Date()): string | null {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const dates = chunks
    .filter((c) => !c.removedAt && c.ko.trim())
    .map((c) => {
      const s = stats[recallKey(c.id)];
      return s ? toDateKey(new Date(s.nextAt)) : toDateKey(tomorrow);
    })
    .filter((d) => d > toDateKey(now))
    .sort();
  return dates[0] ?? null;
}

/** 연속 공부 일수 — 오늘(없으면 어제)부터 거꾸로, 공부한 날이 끊기지 않은 날 수 */
export function studyStreak(dates: Iterable<string>, now = new Date()): number {
  const set = new Set(dates);
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!set.has(toDateKey(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (set.has(toDateKey(d))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

/**
 * 대화문 한 줄 → 담을 수 있는 문장들 (1카드 = 1문장)
 * 영어를 . ? ! 기준으로 나누고, 한국어 문장 수가 같으면 순서대로 짝짓는다.
 * 한 문장짜리 줄은 줄 해석 그대로. 짝을 알 수 없으면 ko = null (직접 뜻을 다듬어 저장).
 */
export function lineSentences(en: string, ko: string): { en: string; ko: string | null }[] {
  const ens = splitSentences(en);
  const k = ko.replace(/\s+/g, ' ').trim();
  if (ens.length <= 1) return ens.map((e) => ({ en: e, ko: k || null }));
  const kos = splitSentences(k);
  return ens.map((e, i) => ({ en: e, ko: kos.length === ens.length ? kos[i] : null }));
}
