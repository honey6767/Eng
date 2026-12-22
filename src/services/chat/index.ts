import { chatStore, contentStore, repos, reviewItemStore } from '@/repositories';
import { buildNotesDialogue } from '@/services/notesDialogue/notesDialogue';
import type { Topic } from './topics';
import type { ChatMessage, ChatSession } from '@/repositories/chatStore';
import { qaDeps } from '@/services/qa';
import { runAiTask, type TaskDeps } from '@/services/ai/taskRunner';
import { syncReviewItems } from '@/services/reviewItems';
import { createId } from '@/utils/id';
import { toDateKey } from '@/utils/date';
import { normKey } from '@/repositories/mistakeStore';
import type { Dialogue } from '@/types/models';
import { appendTurn, buildChatDialogueRequest, buildChatRequest, CHAT_MAX_TURNS, localReply, openerFor, parseChatReply, todayChunks, usedIn, type TodayChunk } from './chat';
import { hashKey } from '@/services/reviewGame/game';

export * from './chat';
export * from './topics';

/** AI 작업 기록은 AI 부가 기록 DB(qa)에 */
export const chatDeps: TaskDeps = { store: qaDeps.store, client: qaDeps.client };

/** 오늘의 표현 + 오늘 수다 기록 (AI 호출 없음) */
export async function loadChat(now = new Date()): Promise<{ chunks: TodayChunk[]; sessions: ChatSession[] }> {
  await syncReviewItems().catch(() => undefined);
  const today = toDateKey(now);
  const [items, logs, sessions] = await Promise.all([reviewItemStore.list(), repos.studyLogs.listSince(today), chatStore.list()]);
  const todays = logs.filter((l) => l.date === today);
  const dIds = [...new Set(todays.filter((l) => l.activity === 'dialogue_step').map((l) => l.itemId))];
  const dialogues = (await Promise.all(dIds.map((id) => repos.dialogues.get(id)))).filter((d): d is Dialogue => !!d);
  return { chunks: todayChunks({ items, logs: todays, dialogues }, now), sessions };
}

/** 새 수다 시작 — 첫 인사는 앱 기본 대사 (AI 요청 없음) */
export async function startChat(chunks: string[], now = new Date()): Promise<ChatSession> {
  const at = now.toISOString();
  const id = createId();
  const o = openerFor(`${toDateKey(now)}|${id}`);
  const s: ChatSession = { id, date: toDateKey(now), chunks, messages: [{ id: createId(), role: 'friend', text: o.en, ko: o.ko, local: true, at }], used: [], maxTurns: CHAT_MAX_TURNS, finishedAt: null, createdAt: at, updatedAt: at };
  await chatStore.put(s);
  return s;
}

export type SendOutcome = { session: ChatSession; error: { code: string; message: string } | null };

/**
 * 내 말 보내기 → AI 친구 대답 (요청 1회). AI를 쓸 수 없으면(상한·한도·오류) 앱 기본 대답으로 이어 가고,
 * 표현을 썼는지는 앱이 확인한다. skipAi면 처음부터 AI 없이.
 */
export async function sendChat(s: ChatSession, text: string, opts: { skipAi?: boolean; onWait?: (note: string) => void; deps?: TaskDeps; now?: () => Date } = {}): Promise<SendOutcome> {
  const now = opts.now ?? (() => new Date());
  const message = text.trim();
  const req = buildChatRequest(s, message);
  let reply = null as ReturnType<typeof parseChatReply>;
  let error: SendOutcome['error'] = null;
  if (!opts.skipAi) {
    const key = `chat:${req.promptVersion}:${s.date}:${s.id}:${req.turn}:${hashKey([normKey(message)])}`;
    const deps = opts.deps ?? chatDeps;
    const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
    const out = await runAiTask(key, () => req, deps, (p) => p.phase === 'processing' && p.note && opts.onWait?.(p.note), undefined, { origin: 'user', retryFailed });
    if (out.ok) {
      reply = parseChatReply(out.text, s.chunks, message);
      if (!reply) error = { code: 'invalid_result', message: 'AI 대답을 읽지 못했어요.' };
    } else error = { code: out.code, message: out.message };
  }
  const at = now().toISOString();
  const usedLocal = usedIn(message, s.chunks);
  const mine: ChatMessage = { id: createId(), role: 'me', text: message, at, feedback: reply?.feedback ?? { used: usedLocal, natural: null, corrected: '', tipKo: '', ai: false } };
  let friend: ChatMessage;
  if (reply) friend = { id: createId(), role: 'friend', text: reply.en, ko: reply.ko, at };
  else {
    const unused = s.chunks.filter((c) => !s.used.includes(c) && !usedLocal.includes(c));
    const l = localReply(req.turn, s.maxTurns, unused);
    friend = { id: createId(), role: 'friend', text: l.en, ko: l.ko, local: true, at };
    if (l.tip) mine.feedback = { ...mine.feedback!, tipKo: l.tip };
  }
  const next = appendTurn(s, mine, friend, at);
  await chatStore.put(next);
  return { session: next, error };
}

/** 주제 대화 시작 — 친구의 첫 질문은 주제에 딸린 앱 기본 대사 (AI 요청 없음) */
export async function startTopicChat(topic: Topic, now = new Date()): Promise<ChatSession> {
  const at = now.toISOString();
  const s: ChatSession = {
    id: createId(), date: toDateKey(now), chunks: [], used: [], maxTurns: CHAT_MAX_TURNS,
    topic: { id: topic.id, ko: topic.ko, en: topic.en },
    messages: [{ id: createId(), role: 'friend', text: topic.en, ko: topic.enKo, local: true, at }],
    polished: null, savedDialogueId: null, finishedAt: null, createdAt: at, updatedAt: at,
  };
  await chatStore.put(s);
  return s;
}

/**
 * 끝난 수다 → 원어민 대화문 (AI 요청 1회). 결과는 수다 기록에 담아 두고, 외우기 저장은 사용자가 누를 때.
 * AI를 쓸 수 없으면 대화문을 지어내지 않고 이유만 돌려준다.
 */
export async function polishChat(s: ChatSession, opts: { deps?: TaskDeps; onWait?: (note: string) => void; now?: () => Date } = {}): Promise<{ session: ChatSession; error: { code: string; message: string } | null }> {
  const req = buildChatDialogueRequest(s);
  if (!req.messages.some((m) => m.role === 'me')) return { session: s, error: { code: 'invalid_input', message: '내가 한 말이 없어요.' } };
  const deps = opts.deps ?? chatDeps;
  const key = `chatdlg:${req.promptVersion}:${s.id}:${hashKey(req.messages.map((m) => m.text))}`;
  const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
  const out = await runAiTask(key, () => req, deps, (p) => p.phase === 'processing' && p.note && opts.onWait?.(p.note), undefined, { origin: 'user', retryFailed });
  if (!out.ok) return { session: s, error: { code: out.code, message: out.message } };
  const at = (opts.now?.() ?? new Date()).toISOString();
  const built = buildNotesDialogue(out.text, { notes: '' }, out.requestId, at, { chatId: s.id });
  if (!built.ok) return { session: s, error: { code: 'invalid_result', message: built.error } };
  const next: ChatSession = { ...s, polished: built.dialogue, updatedAt: at };
  await chatStore.put(next);
  return { session: next, error: null };
}

/** ➕ 이 대화문으로 5단계 암기하기 — 외우기(수다 대화문)에 저장 (이미 저장했으면 그 대화문) */
export async function saveChatDialogue(s: ChatSession, now = new Date()): Promise<{ session: ChatSession; dialogueId: string }> {
  if (!s.polished) throw new Error('다듬은 대화문이 없어요.');
  if (s.savedDialogueId && (await repos.dialogues.get(s.savedDialogueId))) return { session: s, dialogueId: s.savedDialogueId };
  if (!(await repos.dialogues.get(s.polished.id))) await contentStore.addDialogue(s.polished);
  const next: ChatSession = { ...s, savedDialogueId: s.polished.id, updatedAt: now.toISOString() };
  await chatStore.put(next);
  return { session: next, dialogueId: s.polished.id };
}
