import { AI_CHAT_PROMPT_VERSION, AI_CHATDLG_PROMPT_VERSION, CHAT_LIMITS, CHATDLG_LIMITS, type AiChatDialogueRequest, type AiChatRequest } from '@/types/aiApi';
import type { ReviewItem } from '@/repositories/reviewItemStore';
import type { ChatFeedback, ChatMessage, ChatNatural, ChatSession } from '@/repositories/chatStore';
import type { Dialogue, StudyLog } from '@/types/models';
import { normKey } from '@/repositories/mistakeStore';
import { chunkOf, guessChunk, hashKey, usesChunk } from '@/services/reviewGame/game';
import { endOfDay } from '@/utils/date';

/**
 * 오늘의 수다 (순수 함수) — 오늘 표현을 상단 배지로 띄우고, AI 친구와 영어로 3턴 수다.
 * 내 말에 배지 표현이 들어가면 ✓ + ⭐ (모두 쓰면 🏆). 친구 한마디마다 가벼운 모델 요청 1회.
 * 첫 인사는 앱 기본 대사(요청 아끼기). AI를 쓸 수 없으면 앱 기본 대답으로 이어 가고 표현 사용만 앱이 확인한다.
 */

export const CHAT_MAX_TURNS = 3;
export const CHAT_MAX_CHUNKS = 5;

export type ChunkSource = 'today_review' | 'today_dialogue' | 'due' | 'recent';
export const SOURCE_LABEL: Record<ChunkSource, string> = { today_review: '오늘 복습', today_dialogue: '오늘 외운 대화문', due: '복습할 차례', recent: '최근 저장' };
export interface TodayChunk {
  text: string;
  source: ChunkSource;
}

/**
 * 오늘의 표현 — ① 오늘 복습한 문장의 핵심 표현 ② 오늘 외운 대화문의 핵심 표현 ③ 오늘 복습할 차례인 문장 ④ 최근 저장한 문장 순으로 최대 5개 (같은 표현은 한 번)
 */
export function todayChunks(input: { items: ReviewItem[]; logs: StudyLog[]; dialogues: Dialogue[] }, now = new Date(), max = CHAT_MAX_CHUNKS): TodayChunk[] {
  const out: TodayChunk[] = [];
  const seen = new Set<string>();
  const add = (text: string, source: ChunkSource) => {
    const t = text.replace(/\s+/g, ' ').trim();
    const k = normKey(t.replace(/~/g, ' '));
    if (!t || !k || seen.has(k) || t.length > CHAT_LIMITS.chunkChars || out.length >= max) return;
    seen.add(k);
    out.push({ text: t, source });
  };
  const live = input.items.filter((x) => !x.removedAt);
  const byId = new Map(live.map((x) => [x.id, x]));
  const chunkOrGuess = (x: ReviewItem) => chunkOf(x) || guessChunk(x.sentence);
  const logs = [...input.logs].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  for (const l of logs) if (l.activity === 'sentence_review' && byId.has(l.itemId)) add(chunkOrGuess(byId.get(l.itemId)!), 'today_review');
  const dIds = [...new Set(logs.filter((l) => l.activity === 'dialogue_step' && l.itemType === 'dialogue').map((l) => l.itemId))];
  for (const id of dIds) {
    const d = input.dialogues.find((x) => x.id === id);
    for (const u of d?.chunkUsages ?? []) if ((u.kind ?? 'core') === 'core') add(u.text, 'today_dialogue');
  }
  const cut = endOfDay(now).getTime();
  for (const x of live.filter((x) => (Date.parse(x.nextReviewDate) || 0) <= cut).sort((a, b) => b.wrongCount - a.wrongCount)) add(chunkOrGuess(x), 'due');
  for (const x of [...live].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) add(chunkOrGuess(x), 'recent');
  return out;
}

/** 첫 인사 (앱 기본 대사 — AI 요청을 아끼고, 어떤 표현이든 대답에 넣기 쉬운 열린 질문) */
export const CHAT_OPENERS: { en: string; ko: string }[] = [
  { en: "Hey! How's your day going so far?", ko: '안녕! 오늘 하루 어떻게 보내고 있어?' },
  { en: 'Hi there! What are you up to today?', ko: '안녕! 오늘 뭐 해?' },
  { en: "Hey, it's me! Anything interesting happen today?", ko: '나야! 오늘 재미있는 일 있었어?' },
  { en: 'Good to see you! How have you been lately?', ko: '반가워! 요즘 어떻게 지냈어?' },
];
export const openerFor = (seed: string) => CHAT_OPENERS[parseInt(hashKey([seed]).split('-')[0].slice(-4), 36) % CHAT_OPENERS.length];

/** AI 없이 이어 갈 때 친구 대답 (앱 기본 대사) — 아직 안 쓴 표현을 한국어로 살짝 권한다 */
export function localReply(turn: number, maxTurns: number, unused: string[]): { en: string; ko: string; tip: string } {
  if (turn >= maxTurns) return { en: 'That sounds great! Thanks for chatting with me. Talk to you tomorrow!', ko: '좋다! 얘기해 줘서 고마워. 내일 또 얘기하자!', tip: '' };
  const lines = [
    { en: 'Oh, really? Tell me more about that!', ko: '오, 진짜? 더 얘기해 줘!' },
    { en: 'Nice! And what are you going to do later?', ko: '좋네! 이따가는 뭐 할 거야?' },
    { en: 'Haha, I see. How did that make you feel?', ko: '하하, 그렇구나. 그래서 기분이 어땠어?' },
  ];
  const l = lines[(turn - 1) % lines.length];
  return { ...l, tip: unused.length ? `다음 말에는 "${unused[0]}"을(를) 넣어 볼까요?` : '' };
}

/** 앱이 바로 확인하는 표현 사용 (AI 판정과 별개 — 쓴 순간 배지 ✓) */
export const usedIn = (text: string, chunks: string[]) => chunks.filter((c) => usesChunk(text, c));

export function buildChatRequest(s: Pick<ChatSession, 'chunks' | 'messages' | 'maxTurns' | 'topic'>, message: string): AiChatRequest {
  const L = CHAT_LIMITS;
  const turn = s.messages.filter((m) => m.role === 'me').length + 1;
  return {
    task: 'chat',
    chunks: s.chunks.slice(0, L.maxChunks).map((c) => c.slice(0, L.chunkChars)),
    ...(s.topic ? { topic: { ko: s.topic.ko.slice(0, L.topicChars), en: s.topic.en.slice(0, L.topicChars) } } : {}),
    history: s.messages.slice(-L.maxHistory).map((m) => ({ role: m.role, text: m.text.slice(0, L.textChars) })),
    message: message.trim().slice(0, L.textChars),
    turn,
    maxTurns: Math.min(s.maxTurns, L.maxTurns),
    promptVersion: AI_CHAT_PROMPT_VERSION,
  };
}

export interface ChatReply {
  en: string;
  ko: string;
  feedback: ChatFeedback;
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const NATURAL = new Set<ChatNatural>(['great', 'ok', 'awkward']);

/** AI 대답 검사 — 쓴 표현은 배지 목록에 있는 것만 + 앱이 확인한 것과 합친다. 영어 대답이 없으면 null */
export function parseChatReply(text: string, chunks: string[], message: string): ChatReply | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  const en = clean(raw.reply_en, 400);
  if (!/[A-Za-z]{2,}/.test(en)) return null;
  const said = new Set((Array.isArray(raw.used_chunks) ? raw.used_chunks : []).map((x) => normKey(String(x).replace(/~/g, ' '))));
  const used = chunks.filter((c) => said.has(normKey(c.replace(/~/g, ' '))) || usesChunk(message, c));
  const natural = NATURAL.has(raw.natural as ChatNatural) ? (raw.natural as ChatNatural) : null;
  const corrected = clean(raw.corrected, 400);
  return { en, ko: clean(raw.reply_ko, 400), feedback: { used, natural, corrected: normKey(corrected) === normKey(message) ? '' : corrected, tipKo: clean(raw.tip_ko, 300), ai: true } };
}

export const NATURAL_TEXT: Record<ChatNatural, string> = { great: '👍 아주 자연스러워요', ok: '🙂 뜻은 잘 통해요', awkward: '🤔 조금 어색해요' };

/** 보상 — 쓴 표현 하나에 ⭐ 하나, 모두 쓰면 🏆 */
export function rewardOf(s: Pick<ChatSession, 'chunks' | 'used'>): { stars: number; total: number; trophy: boolean } {
  const stars = s.chunks.filter((c) => s.used.includes(c)).length;
  return { stars, total: s.chunks.length, trophy: s.chunks.length > 0 && stars === s.chunks.length };
}

export const myTurns = (s: Pick<ChatSession, 'messages'>) => s.messages.filter((m) => m.role === 'me').length;
export const isFinished = (s: Pick<ChatSession, 'messages' | 'maxTurns' | 'finishedAt'>) => !!s.finishedAt || myTurns(s) >= s.maxTurns;

/** 내 말 + 친구 대답을 세션에 덧붙인다 (배지 ✓ 갱신, 마지막 차례면 끝) */
export function appendTurn(s: ChatSession, mine: ChatMessage, friend: ChatMessage, at: string): ChatSession {
  const used = [...s.used];
  for (const c of mine.feedback?.used ?? []) if (!used.includes(c)) used.push(c);
  const messages = [...s.messages, mine, friend];
  const done = messages.filter((m) => m.role === 'me').length >= s.maxTurns;
  return { ...s, messages, used, finishedAt: done ? at : s.finishedAt, updatedAt: at };
}

/** 누적 기록 — 수다 횟수 · 모은 별 · 트로피 */
export function totals(sessions: ChatSession[]): { chats: number; stars: number; trophies: number } {
  let stars = 0;
  let trophies = 0;
  let chats = 0;
  for (const s of sessions) {
    if (!myTurns(s)) continue;
    chats++;
    const r = rewardOf(s);
    stars += r.stars;
    if (r.trophy && isFinished(s)) trophies++;
  }
  return { chats, stars, trophies };
}

/** 주제 없는 예전 수다를 다듬을 때 쓰는 주제 */
export const DEFAULT_TOPIC = { ko: '오늘 하루 이야기', en: "How's your day going?" };

/** 끝난 주제 대화 → 원어민 대화문 요청 (대화 전체를 한 번에) */
export function buildChatDialogueRequest(s: Pick<ChatSession, 'messages' | 'topic'>): AiChatDialogueRequest {
  const L = CHATDLG_LIMITS;
  const topic = s.topic ?? DEFAULT_TOPIC;
  return {
    task: 'chatdlg',
    topic: { ko: topic.ko.slice(0, CHAT_LIMITS.topicChars), en: topic.en.slice(0, CHAT_LIMITS.topicChars) },
    messages: s.messages
      .filter((m) => m.text.trim())
      .slice(-L.maxMessages)
      .map((m) => ({ role: m.role, text: m.text.trim().slice(0, L.textChars) })),
    lineCount: L.lineCount,
    promptVersion: AI_CHATDLG_PROMPT_VERSION,
  };
}
