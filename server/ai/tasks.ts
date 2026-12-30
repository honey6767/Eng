import {
  MEMOEN_LIMITS,
  KOPRACTICE_LIMITS,
  type AiMemoEnRequest,
  type AiKoPracticeRequest,
  CHATDLG_LIMITS,
  type AiChatDialogueRequest,
  type ChatTopic,
  CONTENT_LIMITS,
  DAYPACK_LIMITS,
  DIALOGUE_LIMITS,
  type AiContentRequest,
  type AiDayPackRequest,
  type AiDialogueRequest,
  type AiExtractRequest,
  type AiPackRequest,
  type AiTaskRequest,
  PHRASES_LIMITS,
  type AiPhrasesRequest,
  type AiDaySentencesRequest,
  BMEXAMPLES_LIMITS,
  SENTCHECK_LIMITS,
  ASK_LIMITS,
  type AiAskRequest,
  type AiBmExamplesRequest,
  type AiSentCheckRequest,
  GAME_LIMITS,
  GAMECHECK_LIMITS,
  type AiGameRequest,
  type AiGameCheckRequest,
  CHAT_LIMITS,
  type AiChatRequest,
  NOTESDLG_LIMITS,
  SITU_LIMITS,
  type AiNotesDialogueRequest,
  type AiSituDialogueRequest,
  type AiSituCheckRequest,
  DRILL_LIMITS,
  DRILL_TENSES,
  DRILL_FORMS,
  DRILL_STRUCTURES,
  DRILL_CONNECTORS,
  DRILL_TENSE_LABEL,
  DRILL_FORM_LABEL,
  DRILL_STRUCTURE_LABEL,
  type AiDrillSetRequest,
  type AiDrillCheckRequest,
  type DrillTurnSpec,
} from '../../src/types/aiApi.ts';
import { isValidVideoId } from '../../src/utils/youtubeUrl.ts';

/**
 * AI 작업 종류별 요청 검사·프롬프트·응답 형식 (서버 공용)
 *
 * - extract : 영상 주소 → 자막 (기존)
 * - content : 저장된 자막 텍스트 → 원문 문장 + 문장 속 Chunk (영상은 다시 보내지 않음)
 * - dialogue: 사용자가 고른 여러 Day의 Chunk → 통합 실전 대화문
 * - daysentences: Day 1~100 영상 주소 → 영상이 번호와 함께 가르친 영어 문장 (문장만, 대화문은 만들지 않음)
 * - bmexamples: 북마크 문장 → 그 문장이 잘 쓰이는 상황 예문 2개씩 (여러 문장을 한 번에)
 * - sentcheck: 배운 표현으로 쓴 내 문장 → 자연스러운지 짧은 피드백
 * - ask: 대화문 한 줄에 대한 사용자 질문 → 한국어 답 + 내가 생각한 문장 판정 + 다른 표현
 * - game: 오늘의 복습 게임 세션 재료 (한국어 상황 · 갈아끼우기 미션 3개 · 돌발 첫마디) — 가벼운 텍스트 모델
 * - gamecheck: 게임 답 채점 (미션 3개 한 번에 / 보스전 답) — 가벼운 텍스트 모델
 * - chat: 오늘의 수다 — 오늘 표현을 써 보는 짧은 영어 채팅의 친구 한마디 + 짧은 피드백 — 가벼운 텍스트 모델
 * - notesdlg: 붙여 넣은 표현 모음 → 핵심 표현 + A/B 대화문 1개 — 가벼운 텍스트 모델
 * - situdlg: 저장한 Chunk → 다른 상황의 짧은 A/B 대화 (그 Chunk 줄은 빈칸) — 가벼운 텍스트 모델
 * - situcheck: 빈칸 줄에 쓴 답 → 빨간 펜 첨삭 — 가벼운 텍스트 모델
 * - drillset: 학습 마무리 — 오늘 Chunk로 시제·문장 형태·연결고리 미션 대화 세트(3~4턴) 한 번에 — 가벼운 텍스트 모델
 * - drillcheck: 학습 마무리 — 턴별 답을 한 번에 채점·교정 — 가벼운 텍스트 모델
 *
 * 프롬프트는 서버만 가진다(앱은 재료만 보낸다). 키·비밀정보는 여기 없다.
 */

export type TaskKind = 'extract' | 'content' | 'dialogue' | 'pack' | 'daypack' | 'phrases' | 'daysentences' | 'bmexamples' | 'sentcheck' | 'ask' | 'game' | 'gamecheck' | 'chat' | 'notesdlg' | 'situdlg' | 'situcheck' | 'drillset' | 'drillcheck' | 'chatdlg' | 'memoen' | 'kopractice';
/** 가벼운 텍스트 모델로 보내는 작업 (영상 분석과 따로 하루 상한·요청 간격) */
export const TEXT_LANE_TASKS = ['game', 'gamecheck', 'chat', 'notesdlg', 'situdlg', 'situcheck', 'drillset', 'drillcheck', 'chatdlg', 'memoen', 'kopractice'] as const;
export const isTextLaneTask = (r: AiTaskRequest): r is AiGameRequest | AiGameCheckRequest | AiChatRequest | AiNotesDialogueRequest | AiSituDialogueRequest | AiSituCheckRequest | AiDrillSetRequest | AiDrillCheckRequest | AiChatDialogueRequest | AiMemoEnRequest | AiKoPracticeRequest => (TEXT_LANE_TASKS as readonly string[]).includes(taskOf(r));
/** 장부 기록의 작업 이름(videoId 칸)으로 가벼운 모델 몫인지 */
export const isTextLaneName = (name: string) => (TEXT_LANE_TASKS as readonly string[]).includes(name);
/** 영상 주소를 보내는 작업 (영상 분량·길이 상한을 센다) */
export const isVideoTask = (r: AiTaskRequest): r is AiExtractRequest | AiDaySentencesRequest => taskOf(r) === 'extract' || taskOf(r) === 'daysentences';
export const taskOf = (r: AiTaskRequest): TaskKind => r.task ?? 'extract';

const str = (v: unknown, max: number, min = 1): v is string => typeof v === 'string' && v.trim().length >= min && v.length <= max;
const REF = /^[A-Za-z0-9_:.-]{1,160}$/;

/** 주제 { ko, en } 검사 — 잘못됐으면 null */
function chatTopic(v: unknown): ChatTopic | null {
  const t = v as Record<string, unknown> | null;
  if (!t || typeof t !== 'object' || !str(t.ko, CHAT_LIMITS.topicChars) || !str(t.en, CHAT_LIMITS.topicChars, 0)) return null;
  return { ko: t.ko, en: t.en };
}

export function validateTaskRequest(raw: unknown): AiTaskRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.promptVersion !== 'string' || r.promptVersion.length > 20) return null;
  if (r.task === undefined || r.task === 'extract') {
    if (typeof r.videoId !== 'string' || !isValidVideoId(r.videoId)) return null;
    if (typeof r.durationSec !== 'number' || !Number.isInteger(r.durationSec) || r.durationSec < 1 || r.durationSec > 24 * 3600) return null;
    if (r.variant !== undefined && !(typeof r.variant === 'number' && Number.isInteger(r.variant) && r.variant >= 2 && r.variant <= 99)) return null;
    return { videoId: r.videoId, durationSec: r.durationSec, promptVersion: r.promptVersion, ...(r.variant ? { variant: r.variant as number } : {}) } satisfies AiExtractRequest;
  }
  if (r.task === 'daysentences') {
    if (typeof r.videoId !== 'string' || !isValidVideoId(r.videoId)) return null;
    if (typeof r.durationSec !== 'number' || !Number.isInteger(r.durationSec) || r.durationSec < 1 || r.durationSec > 24 * 3600) return null;
    if (!str(r.title, CONTENT_LIMITS.titleChars, 0)) return null;
    if (r.dayNumber !== null && !(typeof r.dayNumber === 'number' && Number.isInteger(r.dayNumber) && r.dayNumber > 0 && r.dayNumber < 10_000)) return null;
    if (r.variant !== undefined && !(typeof r.variant === 'number' && Number.isInteger(r.variant) && r.variant >= 2 && r.variant <= 99)) return null;
    return {
      task: 'daysentences', videoId: r.videoId, durationSec: r.durationSec, title: r.title, dayNumber: r.dayNumber as number | null, promptVersion: r.promptVersion,
      ...(typeof r.variant === 'number' ? { variant: r.variant } : {}),
    } satisfies AiDaySentencesRequest;
  }
  if (r.task === 'content') {
    if (typeof r.videoId !== 'string' || !isValidVideoId(r.videoId)) return null;
    if (!str(r.title, CONTENT_LIMITS.titleChars, 0)) return null;
    if (r.seriesKind !== 'day' && r.seriesKind !== 'general') return null;
    if (r.dayNumber !== null && !(typeof r.dayNumber === 'number' && Number.isInteger(r.dayNumber) && r.dayNumber > 0 && r.dayNumber < 10_000)) return null;
    if (!str(r.transcript, CONTENT_LIMITS.transcriptChars, 20)) return null;
    return { task: 'content', videoId: r.videoId, title: r.title, seriesKind: r.seriesKind, dayNumber: r.dayNumber as number | null, transcript: r.transcript, promptVersion: r.promptVersion } satisfies AiContentRequest;
  }
  if (r.task === 'pack') {
    if (typeof r.videoId !== 'string' || !isValidVideoId(r.videoId)) return null;
    if (!str(r.title, CONTENT_LIMITS.titleChars, 0)) return null;
    if (r.seriesKind !== 'day' && r.seriesKind !== 'general') return null;
    if (r.dayNumber !== null && !(typeof r.dayNumber === 'number' && Number.isInteger(r.dayNumber) && r.dayNumber > 0 && r.dayNumber < 10_000)) return null;
    if (!str(r.transcript, CONTENT_LIMITS.transcriptChars, 20)) return null;
    return { task: 'pack', videoId: r.videoId, title: r.title, seriesKind: r.seriesKind, dayNumber: r.dayNumber as number | null, transcript: r.transcript, promptVersion: r.promptVersion } satisfies AiPackRequest;
  }
  if (r.task === 'phrases') {
    const L = PHRASES_LIMITS;
    if (typeof r.dialogueId !== 'string' || !REF.test(r.dialogueId)) return null;
    if (!Array.isArray(r.lines) || r.lines.length < L.minLines || r.lines.length > L.maxLines) return null;
    const lines = r.lines as Record<string, unknown>[];
    if (!lines.every((x) => x && (x.speaker === 'A' || x.speaker === 'B') && str(x.en, L.lineChars))) return null;
    if (!Array.isArray(r.exclude) || r.exclude.length > L.maxExclude || !r.exclude.every((x) => str(x, L.excludeChars))) return null;
    return { task: 'phrases', dialogueId: r.dialogueId, lines: lines.map((x) => ({ speaker: x.speaker as 'A' | 'B', en: x.en as string })), exclude: r.exclude as string[], promptVersion: r.promptVersion as string } satisfies AiPhrasesRequest;
  }
  if (r.task === 'bmexamples') {
    const L = BMEXAMPLES_LIMITS;
    if (!Array.isArray(r.items) || r.items.length < 1 || r.items.length > L.maxItems) return null;
    const items = [];
    const refs = new Set<string>();
    for (const x of r.items as Record<string, unknown>[]) {
      if (!x || typeof x !== 'object') return null;
      if (typeof x.ref !== 'string' || x.ref.length < 1 || x.ref.length > L.refChars || refs.has(x.ref)) return null;
      if (!str(x.text, L.textChars) || !str(x.contextEn, L.contextChars, 0) || !str(x.contextKo, L.contextChars, 0)) return null;
      if (x.hints !== undefined && !(Array.isArray(x.hints) && x.hints.length <= L.maxHints && x.hints.every((h) => str(h, L.hintChars)))) return null;
      refs.add(x.ref);
      items.push({ ref: x.ref, text: x.text, contextEn: x.contextEn, contextKo: x.contextKo, ...(Array.isArray(x.hints) && x.hints.length ? { hints: x.hints as string[] } : {}) });
    }
    return { task: 'bmexamples', items, promptVersion: r.promptVersion } satisfies AiBmExamplesRequest;
  }
  if (r.task === 'sentcheck') {
    const L = SENTCHECK_LIMITS;
    if (!str(r.expression, L.expressionChars) || !str(r.meaningKo, L.meaningChars, 0) || !str(r.sentence, L.sentenceChars, 2)) return null;
    return { task: 'sentcheck', expression: r.expression, meaningKo: r.meaningKo, sentence: r.sentence, promptVersion: r.promptVersion } satisfies AiSentCheckRequest;
  }
  if (r.task === 'game') {
    const L = GAME_LIMITS;
    if (!Array.isArray(r.items) || r.items.length < L.minItems || r.items.length > L.maxItems) return null;
    const items = [];
    for (const it of r.items as Record<string, unknown>[]) {
      if (!it || typeof it.ref !== 'string' || it.ref.length < 1 || it.ref.length > L.refChars) return null;
      if (!str(it.en, L.sentenceChars, 2) || !str(it.ko, L.meaningChars, 0) || !str(it.chunk, L.chunkChars, 0)) return null;
      items.push({ ref: it.ref, en: it.en, ko: it.ko, chunk: it.chunk });
    }
    const refs = new Set(items.map((x) => x.ref));
    if (refs.size !== items.length) return null;
    if (typeof r.focusRef !== 'string' || !refs.has(r.focusRef)) return null;
    if (!Array.isArray(r.bossRefs) || r.bossRefs.length < L.minBoss || r.bossRefs.length > L.maxBoss || !r.bossRefs.every((x) => typeof x === 'string' && refs.has(x))) return null;
    if (new Set(r.bossRefs).size !== r.bossRefs.length) return null;
    return { task: 'game', items, focusRef: r.focusRef, bossRefs: r.bossRefs as string[], promptVersion: r.promptVersion } satisfies AiGameRequest;
  }
  if (r.task === 'gamecheck') {
    const L = GAMECHECK_LIMITS;
    if (r.mode === 'slot') {
      if (!str(r.chunk, L.chunkChars) || !Array.isArray(r.answers) || r.answers.length < 1 || r.answers.length > L.maxAnswers) return null;
      const answers = [];
      for (const a of r.answers as Record<string, unknown>[]) {
        if (!a || !str(a.ko, L.koChars) || !str(a.answer, L.answerChars, 0)) return null;
        answers.push({ ko: a.ko, answer: a.answer });
      }
      return { task: 'gamecheck', mode: 'slot', chunk: r.chunk, answers, promptVersion: r.promptVersion } satisfies AiGameCheckRequest;
    }
    if (r.mode === 'boss') {
      if (!str(r.opener, L.openerChars) || !str(r.openerKo, L.openerChars, 0) || !str(r.answer, L.answerChars, 2)) return null;
      if (!Array.isArray(r.chunks) || r.chunks.length < 1 || r.chunks.length > L.maxChunks || !r.chunks.every((c) => str(c, L.chunkChars))) return null;
      return { task: 'gamecheck', mode: 'boss', opener: r.opener, openerKo: r.openerKo, chunks: r.chunks as string[], answer: r.answer, promptVersion: r.promptVersion } satisfies AiGameCheckRequest;
    }
    return null;
  }
  if (r.task === 'chat') {
    const L = CHAT_LIMITS;
    if (!Array.isArray(r.chunks) || r.chunks.length < L.minChunks || r.chunks.length > L.maxChunks || !r.chunks.every((c) => str(c, L.chunkChars))) return null;
    const topic = r.topic === undefined ? undefined : chatTopic(r.topic);
    if (topic === null || (!r.chunks.length && !topic)) return null;
    if (!Array.isArray(r.history) || r.history.length > L.maxHistory) return null;
    const history: AiChatRequest['history'] = [];
    for (const h of r.history as Record<string, unknown>[]) {
      if (!h || (h.role !== 'friend' && h.role !== 'me') || !str(h.text, L.textChars)) return null;
      history.push({ role: h.role, text: h.text });
    }
    if (!str(r.message, L.textChars, 2)) return null;
    if (!Number.isInteger(r.maxTurns) || (r.maxTurns as number) < 1 || (r.maxTurns as number) > L.maxTurns) return null;
    if (!Number.isInteger(r.turn) || (r.turn as number) < 1 || (r.turn as number) > (r.maxTurns as number)) return null;
    return { task: 'chat', chunks: r.chunks as string[], ...(topic ? { topic } : {}), history, message: r.message, turn: r.turn as number, maxTurns: r.maxTurns as number, promptVersion: r.promptVersion } satisfies AiChatRequest;
  }
  if (r.task === 'chatdlg') {
    const L = CHATDLG_LIMITS;
    const topic = chatTopic(r.topic);
    if (!topic || !Array.isArray(r.messages) || r.messages.length < L.minMessages || r.messages.length > L.maxMessages) return null;
    const messages: AiChatDialogueRequest['messages'] = [];
    for (const m of r.messages as Record<string, unknown>[]) {
      if (!m || (m.role !== 'friend' && m.role !== 'me') || !str(m.text, L.textChars)) return null;
      messages.push({ role: m.role, text: m.text });
    }
    if (!messages.some((m) => m.role === 'me')) return null;
    if (!Number.isInteger(r.lineCount) || (r.lineCount as number) < L.minLines || (r.lineCount as number) > L.maxLines) return null;
    return { task: 'chatdlg', topic, messages, lineCount: r.lineCount as number, promptVersion: r.promptVersion } satisfies AiChatDialogueRequest;
  }
  if (r.task === 'memoen') {
    const L = MEMOEN_LIMITS;
    if (!Array.isArray(r.memos) || r.memos.length < L.minMemos || r.memos.length > L.maxMemos || !r.memos.every((m) => str(m, L.koChars))) return null;
    return { task: 'memoen', memos: r.memos as string[], promptVersion: r.promptVersion } satisfies AiMemoEnRequest;
  }
  if (r.task === 'kopractice') {
    const L = KOPRACTICE_LIMITS;
    if (!Array.isArray(r.chunks) || r.chunks.length > L.maxChunks) return null;
    const chunks: AiKoPracticeRequest['chunks'] = [];
    for (const c of r.chunks as Record<string, unknown>[]) {
      if (!c || !str(c.en, L.chunkChars) || !str(c.ko, L.meaningChars, 0)) return null;
      chunks.push({ en: c.en, ko: c.ko });
    }
    if (!str(r.context, L.contextChars, 0) || r.count !== L.count) return null;
    if (!Number.isInteger(r.round) || (r.round as number) < 1 || (r.round as number) > L.maxRound) return null;
    return { task: 'kopractice', chunks, context: r.context, count: L.count, round: r.round as number, promptVersion: r.promptVersion } satisfies AiKoPracticeRequest;
  }
  if (r.task === 'notesdlg') {
    const L = NOTESDLG_LIMITS;
    if (!str(r.notes, L.maxChars, L.minChars) || !str(r.situationHint, 200, 0)) return null;
    if (!Number.isInteger(r.lineCount) || (r.lineCount as number) < L.minLines || (r.lineCount as number) > L.maxLines) return null;
    return { task: 'notesdlg', notes: r.notes, lineCount: r.lineCount as number, situationHint: r.situationHint, promptVersion: r.promptVersion } satisfies AiNotesDialogueRequest;
  }
  if (r.task === 'situdlg') {
    const L = SITU_LIMITS;
    if (!str(r.chunk, L.chunkChars) || !str(r.meaningKo, L.meaningChars, 0) || !str(r.sentence, L.sentenceChars, 0)) return null;
    if (!Array.isArray(r.avoid) || r.avoid.length > L.maxAvoid || !r.avoid.every((x) => str(x, L.avoidChars))) return null;
    return { task: 'situdlg', chunk: r.chunk, meaningKo: r.meaningKo, sentence: r.sentence, avoid: r.avoid as string[], promptVersion: r.promptVersion } satisfies AiSituDialogueRequest;
  }
  if (r.task === 'situcheck') {
    const L = SITU_LIMITS;
    if (!str(r.chunk, L.chunkChars) || !str(r.situationKo, L.meaningChars, 0) || !str(r.hintKo, L.meaningChars, 0) || !str(r.modelAnswer, L.lineChars) || !str(r.answer, L.answerChars, 2)) return null;
    if (!Array.isArray(r.lines) || r.lines.length < 2 || r.lines.length > L.maxLines) return null;
    const lines: AiSituCheckRequest['lines'] = [];
    for (const l of r.lines as Record<string, unknown>[]) {
      if (!l || (l.speaker !== 'A' && l.speaker !== 'B') || !str(l.en, L.lineChars)) return null;
      lines.push({ speaker: l.speaker, en: l.en });
    }
    return { task: 'situcheck', chunk: r.chunk, situationKo: r.situationKo, lines, hintKo: r.hintKo, modelAnswer: r.modelAnswer, answer: r.answer, promptVersion: r.promptVersion } satisfies AiSituCheckRequest;
  }
  if (r.task === 'drillset' || r.task === 'drillcheck') {
    const L = DRILL_LIMITS;
    if (!Array.isArray(r.turns) || r.turns.length < L.minTurns || r.turns.length > L.maxTurns) return null;
    const turns: (DrillTurnSpec & { friendEn?: string; hintKo?: string; answer?: string })[] = [];
    for (const t of r.turns as Record<string, unknown>[]) {
      const spec = drillSpec(t);
      if (!spec) return null;
      if (r.task === 'drillcheck') {
        if (!str(t.friendEn, L.textChars, 0) || !str(t.hintKo, L.textChars, 0) || !str(t.answer, L.answerChars, 0)) return null;
        turns.push({ ...spec, friendEn: t.friendEn, hintKo: t.hintKo, answer: t.answer });
      } else turns.push(spec);
    }
    if (r.task === 'drillcheck') {
      if (!Array.isArray(r.chunks) || r.chunks.length < L.minChunks || r.chunks.length > L.maxChunks || !r.chunks.every((c) => str(c, L.chunkChars))) return null;
      if (!turns.some((t) => (t.answer ?? '').trim().length >= 2)) return null;
      return { task: 'drillcheck', chunks: r.chunks as string[], turns: turns as AiDrillCheckRequest['turns'], promptVersion: r.promptVersion } satisfies AiDrillCheckRequest;
    }
    if (!Array.isArray(r.chunks) || r.chunks.length < L.minChunks || r.chunks.length > L.maxChunks) return null;
    const chunks = [];
    for (const c of r.chunks as Record<string, unknown>[]) {
      if (!c || !str(c.text, L.chunkChars) || !str(c.meaningKo, L.meaningChars, 0)) return null;
      chunks.push({ text: c.text, meaningKo: c.meaningKo });
    }
    if (!Array.isArray(r.context) || r.context.length > L.maxContext || !r.context.every((x) => str(x, L.contextChars))) return null;
    return { task: 'drillset', chunks, context: r.context as string[], turns, promptVersion: r.promptVersion } satisfies AiDrillSetRequest;
  }
  if (r.task === 'ask') {
    const L = ASK_LIMITS;
    if (!str(r.sentenceEn, L.sentenceChars) || !str(r.sentenceKo, L.koChars, 0) || !str(r.contextEn, L.contextChars, 0) || !str(r.question, L.questionChars, 2)) return null;
    return { task: 'ask', sentenceEn: r.sentenceEn, sentenceKo: r.sentenceKo, contextEn: r.contextEn, question: r.question, promptVersion: r.promptVersion } satisfies AiAskRequest;
  }
  if (r.task === 'daypack') {
    const L = DAYPACK_LIMITS;
    if (typeof r.videoId !== 'string' || !isValidVideoId(r.videoId)) return null;
    if (!str(r.title, CONTENT_LIMITS.titleChars, 0)) return null;
    if (r.seriesKind !== 'day' && r.seriesKind !== 'general') return null;
    if (r.dayNumber !== null && !(typeof r.dayNumber === 'number' && Number.isInteger(r.dayNumber) && r.dayNumber > 0 && r.dayNumber < 10_000)) return null;
    if (!Array.isArray(r.sentences) || r.sentences.length < L.minSentences || r.sentences.length > L.maxSentences) return null;
    const sentences = [];
    for (const x of r.sentences as Record<string, unknown>[]) {
      if (!x || typeof x !== 'object') return null;
      if (typeof x.number !== 'number' || !Number.isInteger(x.number) || x.number < 1 || x.number > 999) return null;
      if (!str(x.text, L.sentenceChars) || !str(x.meaningKo, L.sentenceChars, 0)) return null;
      if (!Array.isArray(x.chunks) || x.chunks.length > L.maxChunksPerSentence || !x.chunks.every((c) => str(c, L.chunkChars))) return null;
      sentences.push({ number: x.number, text: x.text, meaningKo: x.meaningKo, chunks: x.chunks as string[] });
    }
    if (r.transcript !== undefined && !str(r.transcript, CONTENT_LIMITS.transcriptChars, 0)) return null;
    if (r.taughtHints !== undefined && !(Array.isArray(r.taughtHints) && r.taughtHints.length <= 10 && r.taughtHints.every((h) => str(h, L.chunkChars)))) return null;
    if (r.variant !== undefined && !(typeof r.variant === 'number' && Number.isInteger(r.variant) && r.variant >= 2 && r.variant <= 99)) return null;
    return {
      task: 'daypack', videoId: r.videoId, title: r.title, seriesKind: r.seriesKind, dayNumber: r.dayNumber as number | null, sentences,
      ...(typeof r.transcript === 'string' && r.transcript.trim() ? { transcript: r.transcript } : {}),
      ...(Array.isArray(r.taughtHints) && r.taughtHints.length ? { taughtHints: r.taughtHints as string[] } : {}),
      promptVersion: r.promptVersion,
      // variant가 없는 예전 요청은 작업 키(본문 해시)가 그대로
      ...(typeof r.variant === 'number' ? { variant: r.variant } : {}),
    } satisfies AiDayPackRequest;
  }
  if (r.task === 'dialogue') {
    const L = DIALOGUE_LIMITS;
    if (!Array.isArray(r.chunks) || r.chunks.length < L.minChunks || r.chunks.length > L.maxChunks) return null;
    const chunks = [];
    const refs = new Set<string>();
    for (const c of r.chunks as Record<string, unknown>[]) {
      if (!c || typeof c !== 'object') return null;
      if (typeof c.ref !== 'string' || !REF.test(c.ref) || refs.has(c.ref)) return null;
      if (!str(c.text, L.textChars) || !str(c.meaningKo, L.meaningChars, 0) || !str(c.source, L.sourceChars, 0)) return null;
      if (c.day !== null && !(typeof c.day === 'number' && Number.isInteger(c.day) && c.day > 0 && c.day < 10_000)) return null;
      refs.add(c.ref);
      chunks.push({ ref: c.ref, text: c.text, meaningKo: c.meaningKo, day: c.day as number | null, source: c.source });
    }
    if (typeof r.lineCount !== 'number' || !Number.isInteger(r.lineCount) || r.lineCount < L.minLines || r.lineCount > L.maxLines) return null;
    return { task: 'dialogue', chunks, lineCount: r.lineCount, promptVersion: r.promptVersion } satisfies AiDialogueRequest;
  }
  return null;
}

/** 같은 식별자에 같은 내용이 왔는지 비교할 문자열 (기존 자막 추출은 예전 형식 그대로 유지) */
export function bodyHashSource(r: AiTaskRequest): string {
  if (r.task) return JSON.stringify(r);
  return `${r.videoId}|${r.durationSec}|${r.promptVersion}${r.variant ? `|v${r.variant}` : ''}`;
}

// ─────────────────────────────────────────────
// content — 원문 문장 + Chunk
// ─────────────────────────────────────────────

const CHUNK_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string' },
    meaningKo: { type: 'string' },
    meaningInSentence: { type: 'string' },
    nuance: { type: 'string' },
    usage: { type: 'string' },
    comparison: { type: 'string' },
    examples: {
      type: 'array',
      items: { type: 'object', properties: { en: { type: 'string' }, ko: { type: 'string' } }, required: ['en', 'ko'] },
    },
  },
  required: ['text', 'meaningKo', 'meaningInSentence', 'nuance', 'usage', 'comparison', 'examples'],
} as const;

export const CONTENT_SCHEMA = {
  type: 'object',
  properties: {
    sentences: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          number: { type: 'integer' },
          text: { type: 'string' },
          meaningKo: { type: 'string' },
          timestampSec: { type: 'number' },
          chunks: { type: 'array', items: CHUNK_SCHEMA },
        },
        required: ['number', 'text', 'meaningKo', 'timestampSec', 'chunks'],
      },
    },
    notes: { type: 'string' },
  },
  required: ['sentences', 'notes'],
} as const;

const CHUNK_RULES = `각 문장의 chunks: 그 문장 안에서 통째로 익혀 두면 다른 상황에도 응용할 수 있는 표현 단위(구동사, 연어, 관용 표현, 자연스러운 연결 표현, 자주 쓰는 덩어리)를 1~4개 고릅니다.
- text는 그 문장에 실제로 있는 형태 그대로 적습니다(문장에 없는 말을 만들지 않음). 너무 평범한 단어 하나, 고유명사, 학습 가치가 낮은 부분은 제외합니다.
- 문장 전체를 그대로 chunk로 쓰지 않습니다. 문장과 chunk는 따로 학습하는 별개 항목입니다.
- meaningKo: 한국어 뜻 / meaningInSentence: 이 문장에서의 뜻 / nuance: 원어민이 쓸 때의 뉘앙스·말투(격식, 부드러움 등) / usage: 어떤 상황에서 쓰는지 / comparison: 비슷한 표현과의 차이(예: "need와 비교하면 …") / examples: 짧은 응용 예문 2개(en, ko).`;

export function buildContentPrompt(r: AiContentRequest): string {
  const head =
    r.seriesKind === 'day'
      ? `아래는 영어 학습 시리즈 영상${r.dayNumber ? ` "Day ${r.dayNumber}"` : ''}(제목: ${r.title})의 전체 자막입니다. 이 시리즈는 영상마다 번호를 붙인 오늘의 영어 문장들을 가르칩니다.

1. sentences: 영상에서 번호를 붙여 제시한 영어 문장을 영상에 나온 번호와 순서 그대로, 원문 그대로 적습니다(고치거나 바꾸지 않음).
- 개수는 영상에 실제로 나온 만큼만 적습니다(4개든 6개든). 개수를 채우려고 만들지 않습니다.
- number는 영상에 나온 번호입니다. 번호가 명확하지 않으면 영상에서 가르친 순서대로 1부터 매기고 notes에 적습니다.
- 인사, 구독 안내, 한국어 설명 문장은 넣지 않습니다.`
      : `아래는 일반 영어 영상(제목: ${r.title})의 전체 자막입니다. Day 시리즈가 아니므로 번호가 붙은 문장이라고 무조건 고르지 않습니다. 전체 맥락을 보고 고릅니다.

1. sentences: 원어민이 일상회화에서 자주 쓰는, 통째로 익혀 다른 상황에 응용할 수 있는 자연스러운 표현이 들어 있는 문장을 자막에서 원문 그대로 3~10개 고릅니다.
- 문맥에 따라 의미나 뉘앙스가 달라지는 표현, 구동사, 관용 표현, 자연스러운 연결 표현이 들어 있는 문장을 우선합니다.
- 단순한 문장 발췌, 너무 평범한 문장, 고유명사 위주 문장, 학습 가치가 낮은 문장은 제외합니다.
- number는 영상에 나온 순서대로 1부터 매깁니다.`;
  return `${head}
- text는 자막에 있는 영어 문장을 그대로 복사합니다. 자막에 없는 문장을 지어내지 않습니다.
- meaningKo는 자연스러운 한국어 뜻, timestampSec는 그 문장이 자막에 처음 나오는 시각(초, 모르면 -1)입니다.

2. ${CHUNK_RULES}

3. notes: 확신하지 못한 부분(번호가 불분명함, 자막이 잘못 들린 것 같음 등). 없으면 빈 문자열.
설명은 모두 한국어로 씁니다. JSON으로만 답하세요.

[자막]
${r.transcript}`;
}

// ─────────────────────────────────────────────
// dialogue — 여러 Day의 Chunk로 통합 대화문
// ─────────────────────────────────────────────

/** ✨ 유용한 회화 표현 — 대화문 안에서 통째로 외워 다른 상황에도 쓸 수 있는 표현 (핵심 Chunk와 별도) */
export const USEFUL_RULES = `usefulPhrases(✨ 유용한 회화 표현): 대화문 안에서, 학습자가 통째로 외워 두면 실제 회화의 다른 상황에도 자연스럽게 쓸 수 있는 표현만 고릅니다.
- 대상: 구동사(take someone up on something, figure out, run into), 관용·회화 덩어리(that rings a bell, I'm all for it), 공감·반응 표현(I can imagine, I know what you mean), 자주 쓰는 문장 패턴(I'm so ready for ~).
- 제외: 핵심 Chunk와 그 활용형, 어려운 단어 하나, 문법 포인트, 너무 평범한 말. 강사가 가르친 것처럼 쓰지 않습니다.
- 학습 가치가 높은 순서로 최대 6개, 한 줄에 1개까지. 많이 표시하지 않습니다. 확신이 없으면 넣지 않습니다.
- base: 기본형 (구동사는 someone/something 자리를 넣은 형태, 예: take someone up on something)
- usedAs: 대화문에 실제로 쓰인 형태 그대로 (en에 그대로 있는 부분, 여러 번 나오면 모두)
- category: phrasal(구동사) / idiom(관용·회화 덩어리) / reaction(공감·반응) / pattern(문장 패턴) / chunk(그 밖의 덩어리)
- meaningKo(한국어 뜻), nuance(이 대화 문맥의 뉘앙스), usage(어떤 상황에서 쓰는지)
- pattern·slotNote·swapExamples: 단어를 바꿔 쓸 수 있을 때만 (자리 이름은 명사, 불가산명사, 형용사, 동사원형, 동사-ing, 사람, 장소 중 하나, 예: "I'm so ready for + 명사"), 활용 예시 0~3개(en, ko, note). 없으면 "", "", []`;

export const USEFUL_PHRASE_SCHEMA = {
  type: 'object',
  properties: {
    base: { type: 'string' },
    usedAs: { type: 'array', items: { type: 'string' } },
    category: { type: 'string', enum: ['phrasal', 'idiom', 'reaction', 'pattern', 'chunk'] },
    meaningKo: { type: 'string' },
    nuance: { type: 'string' },
    usage: { type: 'string' },
    pattern: { type: 'string' },
    slotNote: { type: 'string' },
    swapExamples: {
      type: 'array',
      items: { type: 'object', properties: { en: { type: 'string' }, ko: { type: 'string' }, note: { type: 'string' } }, required: ['en', 'ko', 'note'] },
    },
  },
  required: ['base', 'usedAs', 'category', 'meaningKo', 'nuance', 'usage', 'pattern', 'slotNote', 'swapExamples'],
} as const;

export const PHRASES_SCHEMA = {
  type: 'object',
  properties: { usefulPhrases: { type: 'array', items: USEFUL_PHRASE_SCHEMA } },
  required: ['usefulPhrases'],
} as const;

export function buildPhrasesPrompt(r: AiPhrasesRequest): string {
  const lines = r.lines.map((l, i) => `${i + 1}. ${l.speaker}: ${l.en}`).join('\n');
  const exclude = r.exclude.length ? r.exclude.map((x) => `- ${x}`).join('\n') : '- (없음)';
  return `당신은 한국인 학습자를 돕는 영어 회화 튜터입니다. 아래 대화문에서 ✨ 유용한 회화 표현을 골라 주세요. 한국어로 설명합니다.

[대화문]
${lines}

[제외할 핵심 Chunk — 강사가 가르친 표현, 이것과 그 활용형은 고르지 않음]
${exclude}

${USEFUL_RULES}`;
}

export const DIALOGUE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    situation: { type: 'string' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          speaker: { type: 'string', enum: ['A', 'B'] },
          en: { type: 'string' },
          ko: { type: 'string' },
          chunkRefs: { type: 'array', items: { type: 'string' } },
        },
        required: ['speaker', 'en', 'ko', 'chunkRefs'],
      },
    },
    chunkNotes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ref: { type: 'string' },
          usedAs: { type: 'string' },
          meaningInContext: { type: 'string' },
          nuance: { type: 'string' },
          whyUsed: { type: 'string' },
          example: { type: 'object', properties: { en: { type: 'string' }, ko: { type: 'string' } }, required: ['en', 'ko'] },
        },
        required: ['ref', 'usedAs', 'meaningInContext', 'nuance', 'whyUsed', 'example'],
      },
    },
    unusedRefs: { type: 'array', items: { type: 'string' } },
    usefulPhrases: { type: 'array', items: USEFUL_PHRASE_SCHEMA },
    notes: { type: 'string' },
  },
  required: ['title', 'situation', 'lines', 'chunkNotes', 'unusedRefs', 'usefulPhrases', 'notes'],
} as const;

export function buildDialoguePrompt(r: AiDialogueRequest): string {
  const list = r.chunks.map((c) => `- ref=${c.ref} | ${c.text} | 뜻: ${c.meaningKo || '-'} | 출처: ${c.source}`).join('\n');
  return `아래는 사용자가 이미 학습한(또는 직접 고른) 영어 Chunk 목록입니다. 여러 Day에서 배운 표현이 섞여 있습니다.
이 Chunk들을 활용해 원어민이 실제로 주고받을 법한 자연스러운 일상 대화문 1개를 만드세요.

원칙
- 대화의 흐름과 상황이 우선입니다. 서로 다른 Day의 표현이 한 상황 안에서 자연스럽게 이어지게 하고, 표현을 나열하거나 억지로 끼워 넣지 않습니다.
- 자연스럽게 넣기 어려운 Chunk는 쓰지 말고 unusedRefs에 적습니다. 가능하면 서로 다른 출처의 Chunk를 고루 씁니다.
- 같은 Chunk를 반복해서 넣지 않습니다(각 Chunk는 한 번, 꼭 필요할 때만 두 번).
- 목록에 없는 표현을 배운 표현으로 표시하지 않습니다. chunkRefs에는 그 줄에 실제로 쓴 목록의 ref만 적습니다.
- Chunk는 목록의 형태 그대로 쓰되, 문법상 필요한 시제·인칭·수 변화만 허용합니다.
- 화자 A와 B가 번갈아 말하며 ${r.lineCount}줄 안팎으로 만듭니다. 문법적으로 정확하고 자연스러운 구어체로 씁니다.

출력
- title: 짧은 한국어 제목
- situation: 대화 상황과 맥락(한국어 2~3문장, 누가 어디서 무슨 이야기를 하는지)
- lines: speaker(A/B), en(영어 대사), ko(자연스러운 한국어 번역), chunkRefs
- chunkNotes: 실제로 쓴 Chunk마다 하나. usedAs(대화 속 실제 형태, en 문장에 그대로 있는 부분), meaningInContext(이 상황에서의 의미), nuance(뉘앙스), whyUsed(대화 속에서 이 표현을 쓴 이유), example(다른 상황에 응용한 짧은 예문 en·ko)
- unusedRefs: 쓰지 않은 ref

${USEFUL_RULES}
- notes: 참고할 점(없으면 빈 문자열)
설명은 모두 한국어로 씁니다. JSON으로만 답하세요.

[Chunk 목록]
${list}`;
}

// ─────────────────────────────────────────────
// bmexamples / sentcheck — 북마크 문장 아웃풋 연습 (텍스트만)
// ─────────────────────────────────────────────

export const BMEXAMPLES_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ref: { type: 'string' },
          chunks: {
            type: 'array',
            items: { type: 'object', properties: { text: { type: 'string' }, meaningKo: { type: 'string' }, tip: { type: 'string' } }, required: ['text', 'meaningKo', 'tip'] },
          },
          examples: {
            type: 'array',
            items: { type: 'object', properties: { situationKo: { type: 'string' }, en: { type: 'string' }, ko: { type: 'string' } }, required: ['situationKo', 'en', 'ko'] },
          },
        },
        required: ['ref', 'chunks', 'examples'],
      },
    },
  },
  required: ['items'],
} as const;

export function buildBmExamplesPrompt(r: AiBmExamplesRequest): string {
  const list = r.items
    .map((x, i) => `${i + 1}. ref: ${x.ref}\n   고른 표현: ${x.text}\n   원래 문장: ${x.contextEn || x.text}\n   원래 뜻: ${x.contextKo || '(없음)'}${x.hints?.length ? `\n   대화문에서 배운 Chunk(참고): ${x.hints.join(', ')}` : ''}`)
    .join('\n');
  if (r.promptVersion === 'bx1') {
    return `당신은 한국인 학습자를 돕는 영어 회화 튜터입니다. 학습자가 대화문에서 외우려고 고른 영어 표현마다, 그 표현이 실제로 잘 쓰이는 **다른 상황**의 예문을 정확히 2개씩 만들어 주세요.

[고른 표현]
${list}

규칙:
- 각 ref마다 examples 2개, chunks는 빈 배열. ref는 그대로 돌려줍니다.
- 두 예문은 서로 다른 일상 상황이어야 하고, 원래 문장과 같은 상황은 피합니다. 고른 표현을 그대로 또는 자연스러운 활용형으로 꼭 넣습니다.
- en: 짧고 자연스러운 회화체 한 문장 (20단어 이하) / ko: 자연스러운 한국어 뜻 / situationKo: 어떤 상황인지 짧게`;
  }
  return `당신은 한국인 학습자를 돕는 영어 회화 튜터입니다. 학습자가 대화문에서 외우려고 고른 영어 문장(또는 부분)마다 학습 노트를 만들어 주세요. 설명은 한국어로 씁니다.

[고른 표현]
${list}

각 ref마다 (ref는 그대로 돌려줍니다):
1. chunks: 고른 표현 안에서 통째로 익혀 두면 다른 상황에도 쓸 수 있는 덩어리 표현(구동사, 연어, 관용 표현, 자주 쓰는 문장 패턴) 1~3개.
   - text: 고른 표현에 실제로 있는 형태 그대로 (없는 말을 만들지 않음). '대화문에서 배운 Chunk'가 고른 표현 안에 있으면 그것을 먼저 넣습니다.
   - 너무 평범한 단어 하나, 고유명사, 문장 전체는 넣지 않습니다. 고른 표현이 짧은 덩어리 하나면 그것 하나만.
   - meaningKo: 뜻 (짧게) / tip: 언제·어떤 느낌으로 쓰는지 한 줄 (예: "피곤하거나 뭔가 간절할 때 가볍게")
2. examples: 그 Chunk(또는 고른 표현)가 실제로 잘 쓰이는 **다른 상황**의 예문 2~3개.
   - 서로 다른 일상 상황(회사, 친구, 가게, 여행, 집 등). 원래 문장과 같은 상황은 피합니다.
   - 각 예문에 chunks 중 하나 이상을 그대로 또는 자연스러운 활용형(시제·인칭 변화)으로 꼭 넣습니다.
   - en: 원어민이 실제로 말하는 짧고 자연스러운 회화체 한 문장 (20단어 이하) / ko: 자연스러운 한국어 뜻 / situationKo: 어떤 상황인지 짧게 (예: "회의가 길어져 지친 동료에게")`;
}

export const SENTCHECK_SCHEMA = {
  type: 'object',
  properties: {
    natural: { type: 'boolean' },
    usesExpression: { type: 'boolean' },
    corrected: { type: 'string' },
    feedbackKo: { type: 'string' },
  },
  required: ['natural', 'usesExpression', 'corrected', 'feedbackKo'],
} as const;

export function buildSentCheckPrompt(r: AiSentCheckRequest): string {
  return `당신은 한국인 학습자를 돕는 친절한 영어 회화 튜터입니다. 학습자가 배운 표현을 넣어 자기 이야기를 영어 한 문장으로 썼습니다. 짧게 봐 주세요.

[배운 표현] ${r.expression}
[표현이 나온 문장의 뜻] ${r.meaningKo || '(없음)'}
[학습자 문장] ${r.sentence}

규칙:
- natural: 문법과 표현이 원어민에게 자연스러우면 true (사소한 문장부호·대소문자는 무시)
- usesExpression: 배운 표현(또는 자연스러운 활용형)을 알맞은 뜻으로 썼으면 true
- corrected: 고친 문장 한 개. 학습자의 뜻과 단어를 최대한 살리고 꼭 필요한 곳만 고칩니다. 고칠 곳이 없으면 학습자 문장 그대로
- feedbackKo: 한국어 1~2문장. 무엇을 왜 고쳤는지, 또는 잘한 점. 어려운 문법 용어는 피합니다.`;
}

export const ASK_SCHEMA = {
  type: 'object',
  properties: {
    answerKo: { type: 'string' },
    mine: {
      type: 'object',
      properties: { en: { type: 'string' }, verdict: { type: 'string' }, noteKo: { type: 'string' } },
      required: ['en', 'verdict', 'noteKo'],
    },
    alternatives: { type: 'array', items: { type: 'object', properties: { en: { type: 'string' }, ko: { type: 'string' }, noteKo: { type: 'string' } }, required: ['en', 'ko', 'noteKo'] } },
  },
  required: ['answerKo', 'mine', 'alternatives'],
} as const;

export function buildAskPrompt(r: AiAskRequest): string {
  return `당신은 한국인 학습자를 돕는 친절한 영어 회화 튜터입니다. 학습자가 외우고 있는 대화문의 한 줄에 대해 질문했습니다. 원어민 감각으로 솔직하게, 짧고 쉽게 답해 주세요.

[대화문 줄] ${r.sentenceEn}
[뜻] ${r.sentenceKo || '(없음)'}
[앞뒤 대화] ${r.contextEn || '(없음)'}
[학습자 질문] ${r.question}

규칙:
- answerKo: 질문에 대한 한국어 답 2~5문장. 표현은 정답이 하나가 아니라는 점을 기억하고, 원어민이 실제로 얼마나 자주·어떤 느낌으로 쓰는지 알려 줍니다. 어려운 문법 용어는 피합니다.
- mine: 학습자가 질문에서 "이렇게 말해도 되나" 하고 직접 떠올린 영어 문장(또는 표현)이 있으면 그 판정. 없으면 en을 빈 문자열, verdict는 ok, noteKo는 빈 문자열로.
  - en: 학습자가 쓴 영어 그대로 (고치지 않음)
  - verdict: common = 원어민이 이 상황에서 아주 흔히 씀 / ok = 말은 되지만 덜 흔하거나 느낌이 조금 다름 / awkward = 어색하거나 틀림
  - noteKo: 원래 문장과 무엇이 다른지(느낌·격식·상황) 한 줄. awkward면 어떻게 고치면 되는지도.
- alternatives: 이 상황에서 원어민이 자주 쓰는 다른 표현 0~3개 (원래 문장·학습자 문장과 다른 것만). en: 짧은 회화체 / ko: 뜻 / noteKo: 느낌 한 줄
- 질문이 영어와 관계없으면 answerKo에 정중히 짧게 답하고 alternatives는 빈 배열로.`;
}

// ─────────────────────────────────────────────
// 오늘의 복습 게임 (가벼운 텍스트 모델)
// ─────────────────────────────────────────────

export const GAME_SCHEMA = {
  type: 'object',
  properties: {
    items: { type: 'array', items: { type: 'object', properties: { ref: { type: 'string' }, chunk: { type: 'string' }, situation_kr: { type: 'string' } }, required: ['ref', 'chunk', 'situation_kr'] } },
    slot_missions: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        chunk: { type: 'string' },
        missions: { type: 'array', items: { type: 'object', properties: { ko: { type: 'string' }, answer_en: { type: 'string' } }, required: ['ko', 'answer_en'] } },
      },
      required: ['ref', 'chunk', 'missions'],
    },
    ai_opener: {
      type: 'object',
      properties: { en: { type: 'string' }, ko: { type: 'string' }, target_chunks: { type: 'array', items: { type: 'string' } } },
      required: ['en', 'ko', 'target_chunks'],
    },
  },
  required: ['items', 'slot_missions', 'ai_opener'],
} as const;

export function buildGamePrompt(r: AiGameRequest): string {
  const list = r.items.map((x) => `- ref: ${x.ref}\n  영어: ${x.en}\n  뜻: ${x.ko || '(없음)'}\n  핵심 표현: ${x.chunk || '(없음 — 문장에서 가장 쓸모 있는 덩어리 표현 하나를 고르세요)'}`).join('\n');
  const boss = r.items.filter((x) => r.bossRefs.includes(x.ref));
  return `당신은 한국인 학습자의 영어 회화 복습 게임을 만드는 튜터입니다. 아래는 오늘 복습할 문장들입니다. 세 가지 재료를 JSON으로만 만들어 주세요.

[오늘 복습할 문장]
${list}

1. items: 문장마다 하나씩 (보낸 ref 그대로, 순서도 그대로)
   - chunk: 핵심 표현. 보낸 핵심 표현이 있으면 그대로 복사하고, 없으면 그 문장 속 덩어리 표현 하나를 문장에 나온 그대로 고릅니다.
   - situation_kr: 이 영어 문장이 입에서 바로 튀어나와야 하는 구체적인 한국어 상황·속마음 한 문장. 누구에게, 어떤 기분으로 말하는지 뉘앙스까지 담습니다.
     예: "친구한테 오늘 밤 새로 생긴 식당 가볼래? 하고 가볍게 찔러볼 때"
     영어 단어·철자·첫 글자 힌트는 절대 넣지 않고, 문장 뜻을 그대로 번역해 주지도 않습니다(상황만).
2. slot_missions: ref ${r.focusRef} 문장의 핵심 표현을 집중 연습하는 미션 3개
   - ref: ${r.focusRef} / chunk: 그 문장의 핵심 표현(1번과 같은 값)
   - missions: 핵심 표현은 그대로 두고 단어(대상·장소·시간·행동)만 바꿔 말하게 하는 한국어 미션 3개. 셋은 서로 다른 일상 상황.
     ko: 학습자가 영어로 말할 한국어 문장 (예: "오늘 저녁에 볼링 치러 갈래?") / answer_en: 핵심 표현을 그대로 넣은 짧고 자연스러운 모범 답 (15단어 이하)
3. ai_opener: 원어민 친구가 먼저 건네는 자연스러운 첫마디 (영어 1~2문장, 30단어 이하)
   - 학습자가 아래 표현 ${boss.length}개를 써서 대답할 수밖에 없는 상황이어야 합니다: ${boss.map((x) => x.chunk || x.en).join(' / ')}
   - 첫마디 안에 그 표현들을 미리 쓰지 않습니다(정답을 보여 주지 않음).
   - ko: 첫마디의 자연스러운 한국어 뜻 / target_chunks: 학습자가 써야 할 표현 (1번 items의 chunk 값 그대로)`;
}

export const GAMECHECK_SLOT_SCHEMA = {
  type: 'object',
  properties: { results: { type: 'array', items: { type: 'object', properties: { ok: { type: 'boolean' }, corrected: { type: 'string' }, noteKo: { type: 'string' } }, required: ['ok', 'corrected', 'noteKo'] } } },
  required: ['results'],
} as const;

export const GAMECHECK_BOSS_SCHEMA = {
  type: 'object',
  properties: {
    pass: { type: 'boolean' },
    used_chunks: { type: 'array', items: { type: 'string' } },
    natural: { type: 'string' },
    corrected: { type: 'string' },
    feedbackKo: { type: 'string' },
    reply_en: { type: 'string' },
  },
  required: ['pass', 'used_chunks', 'natural', 'corrected', 'feedbackKo', 'reply_en'],
} as const;

export function buildGameCheckPrompt(r: AiGameCheckRequest): string {
  if (r.mode === 'slot') {
    const list = r.answers.map((a, i) => `${i + 1}. 미션: ${a.ko}\n   학습자 답: ${a.answer.trim() || '(비워 둠)'}`).join('\n');
    return `당신은 한국인 학습자를 돕는 친절한 영어 회화 튜터입니다. 학습자가 핵심 표현을 고정하고 단어만 바꿔 영작했습니다. 짧게 채점해 주세요.

[고정할 핵심 표현] ${r.chunk}
${list}

규칙: results는 미션 순서대로 ${r.answers.length}개
- ok: 핵심 표현(또는 자연스러운 활용형)을 쓰고 미션의 뜻을 자연스럽게 전했으면 true. 사소한 문장부호·대소문자는 무시. 비워 둔 답은 false
- corrected: 학습자 답을 최소한으로 고친 문장. 비워 뒀으면 모범 답. 고칠 곳이 없으면 그대로
- noteKo: 한국어 한 문장 (무엇을 왜 고쳤는지, 또는 잘한 점). 어려운 문법 용어는 피합니다.`;
  }
  return `당신은 한국인 학습자와 영어로 수다를 떠는 원어민 친구이자 튜터입니다. 친구가 먼저 말을 걸었고, 학습자가 오늘 복습한 표현을 써서 대답했습니다.

[친구의 첫마디] ${r.opener}
[뜻] ${r.openerKo || '(없음)'}
[꼭 쓸 표현] ${r.chunks.join(' / ')}
[학습자 대답] ${r.answer}

규칙:
- used_chunks: 꼭 쓸 표현 중 학습자가 실제로(또는 자연스러운 활용형으로) 쓴 것 (위 목록의 글자 그대로)
- natural: great = 원어민이 듣기에 아주 자연스러움 / ok = 뜻은 통하지만 조금 어색 / awkward = 어색하거나 틀림
- pass: 꼭 쓸 표현을 하나 이상 알맞게 쓰고 natural이 great 또는 ok이며 첫마디에 맞는 대답이면 true
- corrected: 학습자 뜻을 살려 최소한으로 고친 대답 (고칠 곳이 없으면 그대로)
- feedbackKo: 한국어 1~2문장. 잘한 점과 고칠 점
- reply_en: 친구로서 학습자 대답에 자연스럽게 이어 주는 짧은 한마디 (영어 1문장)`;
}

/** sync=true: 가벼운 텍스트 모델 — 백그라운드 없이 바로 결과를 받는다 (게임 대기 시간 줄이기) */
// ─────────────────────────────────────────────
// chat — 오늘의 수다 (친구 한마디 + 짧은 피드백)
// ─────────────────────────────────────────────

export const CHAT_SCHEMA = {
  type: 'object',
  properties: {
    reply_en: { type: 'string' },
    reply_ko: { type: 'string' },
    used_chunks: { type: 'array', items: { type: 'string' } },
    natural: { type: 'string', enum: ['great', 'ok', 'awkward'] },
    corrected: { type: 'string' },
    tip_ko: { type: 'string' },
  },
  required: ['reply_en', 'reply_ko', 'used_chunks', 'natural', 'corrected', 'tip_ko'],
} as const;

export function buildChatPrompt(r: AiChatRequest): string {
  const log = r.history.map((h) => `${h.role === 'friend' ? '친구' : '학습자'}: ${h.text}`).join('\n');
  const last = r.turn >= r.maxTurns;
  if (!r.chunks.length && r.topic) return buildTopicChatPrompt(r, log, last);
  return `당신은 한국인 영어 학습자와 가볍게 수다를 떠는 원어민 친구이자, 짧게 도와주는 튜터입니다.
학습자는 오늘 배운 표현을 일상 대화에 써 보려고 합니다.

[오늘의 표현] ${r.chunks.join(' / ')}
[지금까지 대화]
${log || '(없음)'}
[학습자가 방금 한 말] ${r.message}
(학습자의 ${r.turn}번째 말 / 전체 ${r.maxTurns}번)

규칙:
- reply_en: 친구로서 자연스럽고 따뜻한 짧은 대답 (영어 1~2문장, 30단어 이하, 쉬운 일상 표현).
  ${last ? '이번이 마지막이므로 질문하지 말고 대화를 기분 좋게 마무리합니다 (예: 좋은 하루 보내라는 인사).' : '대답 끝에 학습자가 아직 쓰지 않은 오늘의 표현을 자연스럽게 쓸 수밖에 없는 질문을 하나 덧붙입니다. 그 표현을 친구가 먼저 쓰지는 않습니다(정답을 보여 주지 않음).'}
- reply_ko: reply_en의 자연스러운 한국어 뜻
- used_chunks: 오늘의 표현 중 학습자가 "방금 한 말"에서 실제로(또는 자연스러운 활용형으로) 쓴 것 (위 목록의 글자 그대로). 없으면 빈 배열
- natural: 학습자가 방금 한 말이 great = 원어민처럼 자연스러움 / ok = 뜻은 통하지만 조금 어색 / awkward = 어색하거나 틀림
- corrected: 학습자가 방금 한 말을 최소한으로 고친 문장 (고칠 곳이 없으면 빈 문자열)
- tip_ko: 한국어 한 문장 — 잘한 점 또는 고칠 점 (어려운 문법 용어는 피함)
- 학습자가 한국어로 말했으면 그 뜻을 영어로 어떻게 말하는지 corrected에 보여 주고 tip_ko에서 영어로 말해 보라고 격려합니다.`;
}

/** 주제 대화 — 규칙·미션 없이 주제로 가볍게 수다 (대답만, 첨삭 칸은 비워 둠) */
function buildTopicChatPrompt(r: AiChatRequest, log: string, last: boolean): string {
  return `당신은 한국인 영어 학습자와 가볍게 수다를 떠는 다정한 원어민 친구입니다. 학습자가 부담 없이 영어로 대화하도록 쉽고 짧게 말합니다.

[오늘의 주제] ${r.topic!.ko}
[지금까지 대화]
${log || '(없음)'}
[학습자가 방금 한 말] ${r.message}
(학습자의 ${r.turn}번째 말 / 전체 ${r.maxTurns}번)

규칙:
- reply_en: 친구로서 자연스럽고 따뜻한 짧은 대답 (영어 1~2문장, 30단어 이하, 쉬운 일상 표현). 학습자의 영어를 고치거나 가르치지 않습니다.
  ${last ? '이번이 마지막이므로 질문하지 말고 대화를 기분 좋게 마무리합니다.' : '대답 끝에 주제와 관련해 학습자가 쉽게 이어 말할 수 있는 질문을 하나 덧붙입니다.'}
- 학습자가 한국어를 섞어 말해도 뜻을 이해하고 영어로 자연스럽게 대답합니다.
- reply_ko: reply_en의 자연스러운 한국어 뜻
- used_chunks: 빈 배열 / natural: ok / corrected: 빈 문자열 / tip_ko: 빈 문자열`;
}

// ─────────────────────────────────────────────
// chatdlg — 끝난 주제 대화 → 원어민 A/B 대화문 (notesdlg와 같은 결과 형식)
// ─────────────────────────────────────────────

export function buildChatDialoguePrompt(r: AiChatDialogueRequest): string {
  const log = r.messages.map((m) => `${m.role === 'friend' ? '친구(A)' : '학습자(B)'}: ${m.text}`).join('\n');
  return `당신은 한국인 학습자를 위한 영어 회화 교재 작가입니다. 아래는 학습자(B)가 AI 친구(A)와 영어로 나눈 짧은 수다입니다. 학습자의 말에는 틀리거나 어색한 영어, 한국어가 섞여 있을 수 있습니다.

[주제] ${r.topic.ko}
[수다 기록]
${log}

할 일: 이 수다를 원어민 친구끼리 평소에 실제로 주고받는 가장 자연스러운 A/B 대화문으로 다시 씁니다. 학습자가 이 대화문을 통째로 외웁니다.
1) lines: 약 ${r.lineCount}줄. A(친구)와 B(학습자)가 번갈아 말합니다.
   - B의 줄에는 학습자가 말하려던 내용·사실·감정을 그대로 살립니다(새 사실을 지어내지 않음). 틀린 문법·어색한 표현·한국어는 원어민이 쓰는 표현으로 바꿉니다.
   - 대화가 자연스럽게 이어지도록 짧은 맞장구·되묻기 줄을 더해도 됩니다. 한 줄은 1~2문장, 쉬운 일상 표현.
   - ko: 그 줄의 자연스러운 한국어 번역
   - chunks: 그 줄에 들어간 핵심 Chunk. text는 아래 chunks의 text 그대로, usedAs는 대사에 실제로 나온 글자 그대로(시제·인칭이 바뀐 형태 포함)
2) chunks: 이 대화문에서 외워 두면 다른 대화에도 바로 쓸 수 있는 원어민 덩어리 표현 3~6개 (대사에 실제로 들어간 것만).
   - text는 기본형(예: end up ~ing, I was planning to ~, call it a day). 한 단어짜리 흔한 단어는 뺍니다.
   - meaningKo: 짧은 한국어 뜻 / nuance: 언제·어떤 느낌으로 쓰는지 한국어 1문장 / example: 대화문과 다른 상황의 짧은 예문(en, ko)
3) title: 한국어 짧은 제목(20자 이내) / situation: 한국어 상황 설명 1문장 / notes: 한국어 한 문장 — 학습자가 한 말에서 가장 크게 바꾼 점`;
}

// ─────────────────────────────────────────────
// memoen — 한국어 메모 → 원어민 영어 한 문장씩
// ─────────────────────────────────────────────

export const MEMOEN_SCHEMA = {
  type: 'object',
  properties: { items: { type: 'array', items: { type: 'object', properties: { ko: { type: 'string' }, en: { type: 'string' }, noteKo: { type: 'string' } }, required: ['ko', 'en', 'noteKo'] } } },
  required: ['items'],
} as const;

export function buildMemoEnPrompt(r: AiMemoEnRequest): string {
  const list = r.memos.map((m, i) => `${i + 1}. ${m}`).join('\n');
  return `당신은 한국인 학습자를 돕는 친절한 영어 회화 튜터입니다. 학습자가 하루 동안 "영어로 뭐라 하지?" 싶었던 한국어 말을 모아 왔습니다.

[모아 둔 말]
${list}

할 일: 각 말을 원어민 친구끼리 실제로 가장 자연스럽게 하는 영어 한 문장으로 바꿉니다.
- items: 위 말과 같은 순서·같은 개수 (${r.memos.length}개). 한 항목 = 한 말.
  - ko: 그 한국어 말 그대로 (번호 없이)
  - en: 짧은 회화체 영어 딱 한 문장 (마침표·물음표·느낌표는 끝에 하나만). 직역보다 원어민이 실제로 쓰는 덩어리 표현을 우선합니다.
  - noteKo: 핵심 표현과 느낌을 한국어 한 줄로. 어려운 문법 용어는 피합니다.
- 말이 영어와 관계없거나 이해할 수 없으면 en은 빈 문자열, noteKo에 짧은 이유.`;
}

// ─────────────────────────────────────────────
// kopractice — 오늘 배운 Chunk → 한국어 상황 문장 + 영어 정답
// ─────────────────────────────────────────────

export const KOPRACTICE_SCHEMA = {
  type: 'object',
  properties: { items: { type: 'array', items: { type: 'object', properties: { ko: { type: 'string' }, en: { type: 'string' }, chunk: { type: 'string' } }, required: ['ko', 'en', 'chunk'] } } },
  required: ['items'],
} as const;

export function buildKoPracticePrompt(r: AiKoPracticeRequest): string {
  const chunks = r.chunks.length ? r.chunks.map((c) => `- ${c.en}${c.ko ? ` (${c.ko})` : ''}`).join('\n') : '(없음 — 일상 회화에서 자주 쓰는 유용한 덩어리 표현을 골라 씁니다)';
  return `당신은 한국인 학습자를 위한 영어 회화 코치입니다. 학습자가 오늘 배운 표현으로 "한국어를 보고 영어로 말해 보는" 연습을 합니다.

[오늘 배운 표현]
${chunks}
[오늘 대화문] ${r.context || '(없음)'}
[몇 번째 뽑기] ${r.round} (2 이상이면 앞 번과 다른 상황으로)

할 일: 학습자가 실제 생활에서 바로 쓸 만한 짧은 문장 ${r.count}개를 만듭니다.
- items: ${r.count}개. 오늘 대화문과는 다른, 직장·친구·가족·취미 등 일상 상황으로 골고루.
  - ko: 학습자가 실제로 하고 싶을 법한 자연스러운 한국어 말 한 문장 (번역투 금지)
  - en: 그 말을 원어민이 하는 영어 딱 한 문장. 배운 표현이 있으면 꼭 넣습니다(시제·인칭은 바꿔도 됨). 짧은 회화체.
  - chunk: en에 들어간 배운 표현의 기본형 (배운 표현이 없으면 en의 핵심 덩어리 표현)`;
}

// ─────────────────────────────────────────────
// notesdlg — 표현 모음 → 핵심 표현 + A/B 대화문
// ─────────────────────────────────────────────

export const NOTESDLG_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    situation: { type: 'string' },
    chunks: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, meaningKo: { type: 'string' }, nuance: { type: 'string' }, example: { type: 'object', properties: { en: { type: 'string' }, ko: { type: 'string' } }, required: ['en', 'ko'] } },
        required: ['text', 'meaningKo', 'nuance', 'example'],
      },
    },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: { speaker: { type: 'string', enum: ['A', 'B'] }, en: { type: 'string' }, ko: { type: 'string' }, chunks: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, usedAs: { type: 'string' } }, required: ['text', 'usedAs'] } } },
        required: ['speaker', 'en', 'ko', 'chunks'],
      },
    },
    notes: { type: 'string' },
  },
  required: ['title', 'situation', 'chunks', 'lines', 'notes'],
} as const;

export function buildNotesDialoguePrompt(r: AiNotesDialogueRequest): string {
  return `당신은 한국인 학습자를 위한 영어 회화 교재 작가입니다. 아래는 학습자가 AI와 공부하면서 모은 영어 표현 메모입니다(대화 기록·표현 목록·예문이 섞여 있을 수 있음).

[학습자 메모]
"""
${r.notes}
"""

할 일:
1) chunks: 메모에서 실제 회화에 바로 쓸 만한 핵심 표현(Chunk)을 3~8개 고릅니다.
   - 메모에 있는 표현만 고릅니다. 새 표현을 지어내지 않습니다.
   - text는 기본형(예: end up ~ing, I was planning to ~, a change of scenery). 한 단어짜리 흔한 단어는 빼고, 덩어리 표현을 우선합니다.
   - meaningKo: 짧은 한국어 뜻 / nuance: 언제·어떤 느낌으로 쓰는지 한국어 1문장 / example: 대화문과 다른 상황의 짧은 예문(en, ko)
2) lines: 고른 Chunk를 최대한 많이(가능하면 전부) 자연스럽게 녹인 A/B 대화문 1개, 약 ${r.lineCount}줄.
   - ${r.situationHint.trim() ? `상황: ${r.situationHint.trim()}` : '메모의 내용과 어울리는 하나의 구체적인 일상 상황을 고릅니다.'}
   - A와 B가 번갈아 말합니다. 한 줄은 1~2문장, 원어민 친구끼리 실제로 하는 말투. 어려운 단어는 피합니다.
   - ko: 그 줄의 자연스러운 한국어 번역
   - chunks: 그 줄에 들어간 Chunk. text는 위 chunks의 text 그대로, usedAs는 대사에 실제로 나온 글자 그대로(시제·인칭이 바뀐 형태 포함, 예: ended up going)
3) title: 한국어 짧은 제목(20자 이내) / situation: 한국어 상황 설명 1~2문장 / notes: 한국어 한 문장 메모(어떤 표현을 어떻게 녹였는지)`;
}

// ─────────────────────────────────────────────
// situdlg / situcheck — 다른 상황 대화문 완성 (빈칸 줄 영작 + 빨간 펜 첨삭)
// ─────────────────────────────────────────────

export const SITUDLG_SCHEMA = {
  type: 'object',
  properties: {
    situationKo: { type: 'string' },
    lines: { type: 'array', items: { type: 'object', properties: { speaker: { type: 'string', enum: ['A', 'B'] }, en: { type: 'string' }, ko: { type: 'string' } }, required: ['speaker', 'en', 'ko'] } },
    blankIndex: { type: 'integer' },
    hintKo: { type: 'string' },
  },
  required: ['situationKo', 'lines', 'blankIndex', 'hintKo'],
} as const;

export function buildSituDialoguePrompt(r: AiSituDialogueRequest): string {
  return `당신은 한국인 학습자를 위한 영어 회화 튜터입니다. 학습자가 저장한 표현을 "전혀 다른 상황"에서도 꺼내 쓸 수 있게 짧은 연습 대화를 만듭니다.

[연습할 표현] ${r.chunk}
[뜻] ${r.meaningKo || '(없음)'}
[처음 배운 문장] ${r.sentence || '(없음)'}
${r.avoid.length ? `[전에 연습한 상황 — 다시 쓰지 말 것] ${r.avoid.join(' / ')}
` : ''}
규칙:
- 처음 배운 문장과 주제·장소·관계가 전혀 다른 일상 상황 하나를 고릅니다 (예: 직장 동료, 가족, 여행, 쇼핑, 이사, 병원, 취미 모임 등).
- lines: A/B가 번갈아 말하는 4~6줄. 한 줄은 1~2문장, 쉬운 일상 영어. ko는 자연스러운 한국어 번역.
- 그중 딱 한 줄(blankIndex, 0부터 셈)에만 연습할 표현(또는 자연스러운 활용형)이 들어갑니다. 그 줄은 첫 줄이 아니어야 하고, 앞 줄을 보면 무슨 말을 해야 할지 알 수 있어야 합니다.
- 다른 줄에는 연습할 표현을 쓰지 않습니다(정답을 미리 보여 주지 않음).
- situationKo: 한국어 상황 설명 1문장
- hintKo: 빈칸 줄에서 학습자가 할 말을 한국어로 (그 줄의 ko와 같은 뜻, 영어 단어는 넣지 않음)`;
}

export const SITUCHECK_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['great', 'ok', 'wrong'] },
    usedChunk: { type: 'boolean' },
    corrected: { type: 'string' },
    fixes: { type: 'array', items: { type: 'object', properties: { wrong: { type: 'string' }, right: { type: 'string' }, whyKo: { type: 'string' } }, required: ['wrong', 'right', 'whyKo'] } },
    better: { type: 'string' },
    commentKo: { type: 'string' },
  },
  required: ['verdict', 'usedChunk', 'corrected', 'fixes', 'better', 'commentKo'],
} as const;

export function buildSituCheckPrompt(r: AiSituCheckRequest): string {
  const log = r.lines.map((l) => `${l.speaker}: ${l.en}`).join('\n');
  return `당신은 한국인 학습자의 영작을 빨간 펜으로 첨삭하는 친절한 영어 튜터입니다.

[상황] ${r.situationKo || '(없음)'}
[대화 — ____ 자리에 학습자가 말할 차례]
${log}
[그 자리에서 할 말 (한국어)] ${r.hintKo || '(없음)'}
[꼭 쓸 표현] ${r.chunk}
[참고 모범 답] ${r.modelAnswer}
[학습자 답] ${r.answer}

규칙:
- verdict: great = 꼭 쓸 표현을 알맞게 쓰고 원어민이 듣기에 자연스러움 / ok = 뜻은 통하지만 조금 어색하거나 표현을 빠뜨림 / wrong = 문법·뜻이 크게 틀림
- usedChunk: 꼭 쓸 표현(또는 자연스러운 활용형)을 썼으면 true
- corrected: 학습자 답을 "최소한으로" 고친 문장 (학습자의 단어와 뜻을 최대한 살림, 고칠 곳이 없으면 그대로)
- fixes: 고친 곳마다 하나씩 — wrong은 학습자 답에 실제로 있는 글자 그대로(빠뜨린 것은 빈 문자열), right는 고친 글자, whyKo는 한국어 한 문장(어려운 문법 용어는 피함). 고칠 곳이 없으면 빈 배열
- better: 같은 뜻을 원어민이 더 자연스럽게 말하는 문장 하나 (꼭 쓸 표현 포함)
- commentKo: 한국어 1~2문장 — 잘한 점 먼저, 그다음 기억할 점`;
}

// ─────────────────────────────────────────────
// drillset / drillcheck — 학습 마무리: 청크 변형 & 연결고리 대화 훈련
// ─────────────────────────────────────────────

const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** 턴 미션 검사 — answer는 평서문·부정문, ask는 의문문, connect는 문장 조합 + 연결고리 */
function drillSpec(t: Record<string, unknown>): DrillTurnSpec | null {
  if (!t || !str(t.chunk, DRILL_LIMITS.chunkChars)) return null;
  if (t.role === 'answer' || t.role === 'ask') {
    if (!oneOf(t.tense, DRILL_TENSES) || !oneOf(t.form, DRILL_FORMS)) return null;
    const question = t.form === 'yesno' || t.form === 'wh';
    if ((t.role === 'ask') !== question) return null;
    return { role: t.role, chunk: t.chunk, tense: t.tense, form: t.form };
  }
  if (t.role === 'connect') {
    if (!oneOf(t.structure, DRILL_STRUCTURES) || !oneOf(t.connector, DRILL_CONNECTORS)) return null;
    return { role: 'connect', chunk: t.chunk, structure: t.structure, connector: t.connector };
  }
  return null;
}

const connectorText = (c: string) => c.split('/').map((x) => `"${x}"`).join(' or ');

/** 턴 미션을 지시문용 한 줄로 */
export function drillMissionLine(t: DrillTurnSpec): string {
  if (t.role === 'connect') return `CONNECT — the learner answers in ONE sentence: ${DRILL_STRUCTURE_LABEL[t.structure!].en}, joined with ${connectorText(t.connector!)}, using "${t.chunk}"`;
  const what = `${DRILL_TENSE_LABEL[t.tense!].en}, ${DRILL_FORM_LABEL[t.form!].en}, using "${t.chunk}"`;
  return t.role === 'ask' ? `ASK — the learner asks the friend a question: ${what}` : `ANSWER — the learner answers the friend: ${what}`;
}

export const DRILLSET_SCHEMA = {
  type: 'object',
  properties: {
    topicKo: { type: 'string' },
    turns: {
      type: 'array',
      items: { type: 'object', properties: { friendEn: { type: 'string' }, friendKo: { type: 'string' }, hintKo: { type: 'string' }, modelEn: { type: 'string' } }, required: ['friendEn', 'friendKo', 'hintKo', 'modelEn'] },
    },
  },
  required: ['topicKo', 'turns'],
} as const;

export function buildDrillSetPrompt(r: AiDrillSetRequest): string {
  const chunks = r.chunks.map((c) => `- ${c.text}${c.meaningKo ? ` (${c.meaningKo})` : ''}`).join('\n');
  const missions = r.turns.map((t, i) => `${i + 1}. ${drillMissionLine(t)}`).join('\n');
  return `당신은 한국인 영어 학습자와 짧게 수다를 떠는 원어민 친구이자 튜터입니다. 학습자가 오늘 외운 핵심 표현(Chunk)을 시제·문장 형태를 바꾸고 문장을 길게 이어 가며 써 보는 마무리 훈련 대화를 만듭니다.

[오늘의 핵심 표현]
${chunks}
[오늘 외운 대화문 속 문장]
${r.context.length ? r.context.join('\n') : '(없음)'}

[턴별 미션 — 순서와 개수를 그대로 지킵니다]
${missions}

규칙 (turns는 위 미션과 같은 순서로 정확히 ${r.turns.length}개):
- 전체가 하나의 자연스러운 일상 대화로 이어집니다 (오늘 대화문과 비슷한 주제지만 똑같은 문장은 피함). topicKo: 대화 주제 한국어 한 줄.
- friendEn: 그 턴에서 친구가 먼저 하는 말 (영어 1~2문장, 쉬운 일상 표현). 핵심 표현을 친구가 먼저 쓰지 않습니다(정답을 보여 주지 않음).
  · ANSWER 턴: 학습자가 미션의 시제·형태로 자연스럽게 대답할 수밖에 없는 질문 (예: 과거 부정문 미션이면 "Did you go to the gym yesterday?")
  · ASK 턴: 학습자가 친구에게 질문하고 싶어지도록 친구가 자기 이야기를 짧게 꺼냄 (예: "I'm thinking of trying a new class next week.")
  · CONNECT 턴: 학습자가 두 문장을 이어 한 문장으로 답하기 좋은 질문
- friendKo: friendEn의 자연스러운 한국어 뜻
- hintKo: 학습자가 할 말을 한국어로 (미션의 시제·형태·연결고리가 드러나게, 영어 단어는 넣지 않음. 예: "오늘 필라테스 가려고 해, 왜냐하면 주말에는 운동을 안 하거든")
- modelEn: hintKo를 미션 조건대로 영어로 말한 모범 답 (그 턴의 핵심 표현 포함, CONNECT는 연결고리 포함 한 문장)`;
}

export const DRILLCHECK_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          usedChunk: { type: 'boolean' },
          missionOk: { type: 'boolean' },
          natural: { type: 'string', enum: ['great', 'ok', 'awkward'] },
          corrected: { type: 'string' },
          native: { type: 'string' },
          noteKo: { type: 'string' },
        },
        required: ['usedChunk', 'missionOk', 'natural', 'corrected', 'native', 'noteKo'],
      },
    },
    summaryKo: { type: 'string' },
  },
  required: ['results', 'summaryKo'],
} as const;

export function buildDrillCheckPrompt(r: AiDrillCheckRequest): string {
  const list = r.turns
    .map((t, i) => `${i + 1}. 미션: ${drillMissionLine(t)}\n   친구: ${t.friendEn || '(없음)'}\n   한국어 힌트: ${t.hintKo || '(없음)'}\n   학습자 답: ${t.answer.trim() || '(비워 둠)'}`)
    .join('\n');
  return `당신은 한국인 학습자의 영작을 짧고 친절하게 채점·교정하는 영어 튜터입니다. 학습자가 오늘 외운 핵심 표현으로 시제·문장 형태를 바꾸고 연결고리로 문장을 이어 대답했습니다.

[오늘의 핵심 표현] ${r.chunks.join(' / ')}
${list}

규칙: results는 턴 순서대로 정확히 ${r.turns.length}개
- usedChunk: 그 턴의 핵심 표현(또는 시제·인칭에 맞게 바꾼 형태)을 썼으면 true. 비워 둔 답은 false
- missionOk: 미션 조건(시제·문장 형태, CONNECT는 문장 조합 구조와 연결고리)을 지켰으면 true. 사소한 문장부호·대소문자는 무시
- natural: great = 원어민처럼 자연스러움 / ok = 뜻은 통하지만 조금 어색 / awkward = 어색하거나 틀림 (비워 둔 답은 awkward)
- corrected: 학습자 답을 최소한으로 고친 문장 (뜻과 단어를 최대한 살림, 고칠 곳이 없으면 그대로, 비워 뒀으면 모범 답)
- native: 같은 뜻을 원어민이 실제로 말할 법한 자연스러운 문장 (미션 조건과 핵심 표현 포함)
- noteKo: 한국어 한 문장 — 잘한 점 또는 고칠 점 (어려운 문법 용어는 피함)
- summaryKo: 오늘 훈련 전체에 대한 한국어 1~2문장 격려와 기억할 점`;
}

export function buildTextCreateBody(model: string, prompt: string, schema: unknown, sync = false) {
  return {
    model,
    background: !sync,
    store: true,
    input: [{ type: 'text', text: prompt }],
    response_format: { type: 'text', mime_type: 'application/json', schema },
  };
}

// ─────────────────────────────────────────────
// pack / daypack — 공통 핵심 Chunk + Day 통합 대화문
// ─────────────────────────────────────────────

const EXAMPLES = { type: 'array', items: { type: 'object', properties: { en: { type: 'string' }, ko: { type: 'string' } }, required: ['en', 'ko'] } } as const;

/** 문장별 Chunk — parts: 문장에서 순서대로 나오는 구성 단어 (사이에 낀 부사 등은 빼고) */
const PACK_CHUNK_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string' },
    parts: { type: 'array', items: { type: 'string' } },
    surface: { type: 'string' },
    pattern: { type: 'string' },
    slotNote: { type: 'string' },
    swapExamples: {
      type: 'array',
      items: { type: 'object', properties: { en: { type: 'string' }, ko: { type: 'string' }, note: { type: 'string' } }, required: ['en', 'ko', 'note'] },
    },
    meaningKo: { type: 'string' },
    meaningInSentence: { type: 'string' },
    nuance: { type: 'string' },
    usage: { type: 'string' },
    comparison: { type: 'string' },
    examples: EXAMPLES,
  },
  required: ['text', 'parts', 'surface', 'pattern', 'slotNote', 'swapExamples', 'meaningKo', 'meaningInSentence', 'nuance', 'usage', 'comparison', 'examples'],
} as const;

const CORE_CHUNK_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string' },
    parts: { type: 'array', items: { type: 'string' } },
    meaningKo: { type: 'string' },
    nuance: { type: 'string' },
    usage: { type: 'string' },
    comparison: { type: 'string' },
    examples: EXAMPLES,
    sentenceNumbers: { type: 'array', items: { type: 'integer' } },
    taughtEvidence: { type: 'string' },
  },
  required: ['text', 'parts', 'meaningKo', 'nuance', 'usage', 'comparison', 'examples', 'sentenceNumbers', 'taughtEvidence'],
} as const;

const DAY_DIALOGUE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    situation: { type: 'string' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          speaker: { type: 'string', enum: ['A', 'B'] },
          en: { type: 'string' },
          ko: { type: 'string' },
          sourceSentenceNumber: { type: 'integer' },
          chunkTexts: { type: 'array', items: { type: 'string' } },
        },
        required: ['speaker', 'en', 'ko', 'sourceSentenceNumber', 'chunkTexts'],
      },
    },
    chunkNotes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          kind: { type: 'string', enum: ['core', 'extra'] },
          usedAs: { type: 'array', items: { type: 'string' } },
          meaningInContext: { type: 'string' },
          nuance: { type: 'string' },
          whyUsed: { type: 'string' },
          example: { type: 'object', properties: { en: { type: 'string' }, ko: { type: 'string' } }, required: ['en', 'ko'] },
        },
        required: ['text', 'kind', 'usedAs', 'meaningInContext', 'nuance', 'whyUsed', 'example'],
      },
    },
    usefulPhrases: { type: 'array', items: USEFUL_PHRASE_SCHEMA },
  },
  required: ['title', 'situation', 'lines', 'chunkNotes', 'usefulPhrases'],
} as const;

export const PACK_SCHEMA = {
  type: 'object',
  properties: {
    sentences: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          number: { type: 'integer' },
          text: { type: 'string' },
          meaningKo: { type: 'string' },
          timestampSec: { type: 'number' },
          chunks: { type: 'array', items: PACK_CHUNK_SCHEMA },
        },
        required: ['number', 'text', 'meaningKo', 'timestampSec', 'chunks'],
      },
    },
    coreChunks: { type: 'array', items: CORE_CHUNK_SCHEMA },
    dialogue: DAY_DIALOGUE_SCHEMA,
    notes: { type: 'string' },
  },
  required: ['sentences', 'coreChunks', 'dialogue', 'notes'],
} as const;

const EXTRA_CHUNK_SCHEMA = {
  type: 'object',
  properties: { sentenceNumber: { type: 'integer' }, ...PACK_CHUNK_SCHEMA.properties },
  required: ['sentenceNumber', ...PACK_CHUNK_SCHEMA.required],
} as const;

export const DAYPACK_SCHEMA = {
  type: 'object',
  properties: { coreChunks: { type: 'array', items: CORE_CHUNK_SCHEMA }, extraChunks: { type: 'array', items: EXTRA_CHUNK_SCHEMA }, dialogue: DAY_DIALOGUE_SCHEMA, notes: { type: 'string' } },
  required: ['coreChunks', 'extraChunks', 'dialogue', 'notes'],
} as const;

const PARTS_RULE = `- parts: 그 표현을 이루는 단어를 문장에 나오는 순서대로 적습니다. 사이에 부사 등이 끼어 있으면 낀 단어는 빼고 적습니다.
  예) "I could seriously use a cup of coffee." → text "could use", parts ["could", "use"]`;

const CORE_RULES = `핵심 Chunk(coreChunks): 강사가 영상에서 직접 소개하고 설명한(가르친) 표현만 고릅니다.
- 자막의 강의 부분(예: "오늘 배울 표현은 …", "…는 이런 뜻이에요", 한국어 설명)을 근거로 판단합니다. 강사가 가르친 것이 아니면 핵심 Chunk에 넣지 않습니다.
- 강사가 설명한 핵심 범위만 적습니다. 예) 강사가 could use를 가르쳤다면 핵심 Chunk는 "could use" 하나뿐입니다.
  could use some rest, could use some help, could seriously use 같은 활용형은 별도 항목으로 만들지 않습니다(같은 Chunk의 활용 사례로 연결됩니다).
- 보통 1~2개. 강의 설명을 찾을 수 없으면 원문 문장에 반복되는 표현 하나를 고르고 taughtEvidence는 빈 문자열로 둡니다.
- taughtEvidence: 강사가 그 표현을 설명한 부분을 자막에서 짧게 그대로 인용(없으면 빈 문자열)
- meaningKo·nuance는 강의에서 강사가 설명한 의미와 뉘앙스를 먼저 반영하고, 부족한 부분만 보충합니다.
- usage(쓰는 상황), comparison(비슷한 표현과의 차이, 강사가 비교했다면 그 내용), examples(짧은 응용 예문 2개)
- sentenceNumbers: 그 표현(사이에 부사가 낀 변형 포함)이 실제로 나오는 원문 문장 번호만. 모든 문장에 있다고 가정하지 않습니다.
- 중간에 부사가 끼어도(could seriously use, could really use) 같은 Chunk입니다. text는 기본형, parts는 구성 단어.`;

const EXTRA_RULES = `추가 덩어리 표현: 강사가 가르치지는 않았지만 원문 문장에서 발견되는, 통째로 익히면 유용한 자연스러운 회화 덩어리(구동사·연어·관용 표현 등, 예: get much sleep).
- 핵심 Chunk와 그 활용형(could use some rest, could seriously use 등)은 넣지 않습니다. 너무 평범한 단어, 고유명사는 제외합니다.
- 문장마다 0~2개. 없으면 넣지 않습니다. 강사가 가르친 것처럼 쓰지 않습니다.
- 실제 원어민이 일상 회화에서 반복해서 쓰는 자연스러운 덩어리만 고릅니다.
- 기본형 규칙: 문장에 정도만 강조하는 말(super, really, so, very, pretty, totally 등)이 끼어 있고 빼도 핵심 뜻이 그대로면, 뺀 형태를 학습용 기본 Chunk로 적습니다.
  예) look super tired → look tired, look really happy → look happy, look so familiar → look familiar
- 무조건 짧게 줄이지 않습니다. 빼면 뜻이나 자연스러움이 달라지는 말(not, never, too, only, almost 등, 예: too tired ≠ tired)이나 덩어리의 일부인 말(get much sleep의 much 등)은 그대로 둡니다.
- text: 학습용 기본 Chunk — 실제 회화에서 그대로 쓰는 완성된 표현. 억지로 줄이지 않습니다 (which car to buy는 그대로).
- parts: text를 원문에서 찾을 수 있게 나눈 조각. 원문에서 사이에 뺀 말이 있으면 그 앞뒤로 나눕니다 (look tired ← look super tired: ["look", "tired"]). 붙어 있으면 [text]
- surface: 원문 문장에 실제로 쓰인 형태 그대로 (예: look super tired)
- 교체 패턴은 기본 Chunk와 다른 정보입니다. 기본 Chunk의 일부 단어를 바꿔 새 표현을 만들 수 있을 때만 적습니다.
- pattern: "고정 부분 + 자리 + 고정 부분" 형식. 자리 이름은 명사, 불가산명사, 형용사, 동사원형, 동사-ing, 사람, 장소 중 하나만 씁니다. 고정 부분은 text에 있는 단어 그대로·같은 순서입니다.
  예) which car to buy → "which + 명사 + to buy", didn't get much sleep → "didn't get much + 불가산명사", look tired → "look + 형용사", a cup of coffee → "a cup of + 명사"
  자연스러운 교체 자리를 확신할 수 없거나 고정된 관용 표현이면 ""
- slotNote: 자리에 무엇이 들어가는지 짧게 (예: "명사 자리: 사려는 물건", "명사 자리: 음료"). pattern이 ""이면 ""
- swapExamples: pattern의 자리만 바꾼, 원어민이 실제로 자주 쓰는 활용 예시 0~3개. 문법상 pattern과 정확히 맞아야 합니다. text와 같은 것은 넣지 않습니다. pattern이 ""이면 []
  · en: 활용 예시 (예: which phone to buy) · ko: 자연스러운 한국어 뜻 (예: 어떤 폰을 살지)
  · note: text와 뜻이 달라지면 그 차이 (예: rest는 잠보다 넓게 쉬는 것 전반). 차이가 없으면 ""
- meaningKo(뜻), meaningInSentence(이 문장 문맥에서의 의미), nuance, usage, comparison, examples(짧은 응용 예문 2개)`;

/** sentenceRule·lineRule을 주면 원문 문장 사용·줄 수 규칙만 바꾼다 (Day 1~100 Day 자료: 넣은 문장 모두 원문 그대로 포함) */
const DIALOGUE_RULES = (dayLabel: string, opts: { sentenceRule?: string; lineRule?: string } = {}) => `Day 통합 대화문(dialogue): 이 영상의 원문 문장과 핵심 Chunk로, 학습자가 통째로 외울 자연스러운 대화문 1개를 만듭니다.
- 대화의 흐름과 상황이 우선입니다. 실제 원어민이 일상에서 주고받을 법한 대화로 만듭니다.
${opts.sentenceRule ?? '- 원문 문장을 그대로 넣어도 되고, 자연스럽게 잇기 위해 새 문장을 더해도 됩니다. 원문 문장을 그대로(또는 거의 그대로) 쓴 줄은 sourceSentenceNumber에 그 번호를, 새로 만든 줄은 0을 적습니다.'}
- 핵심 Chunk의 의미와 뉘앙스를 유지하고, 가능하면 대화 안에서 여러 번 자연스럽게 씁니다(억지로 반복하지 않음). 추가 덩어리 표현은 자연스러울 때만 일부 씁니다.
${opts.lineRule ?? '- 화자 A와 B가 번갈아 8~14줄.'} 모든 줄에 자연스러운 한국어 번역(ko).
- chunkTexts: 그 줄에 들어간 핵심 Chunk·추가 덩어리 표현의 text (없으면 빈 배열)
- chunkNotes: 대화에 쓴 표현마다 하나. kind는 핵심 Chunk면 "core", 추가 덩어리 표현이면 "extra". usedAs(대화에 실제로 쓴 형태들, en에 그대로 있는 부분), meaningInContext(이 대화에서의 의미), nuance, whyUsed(대화 속에서 쓴 이유), example(다른 상황 응용 예문 en·ko)
- title은 짧은 한국어 제목(${dayLabel} 포함), situation은 상황과 맥락(한국어 2~3문장).
- ${USEFUL_RULES}`;

const dayLabelOf = (r: { seriesKind: string; dayNumber: number | null; title: string }) => (r.seriesKind === 'day' && r.dayNumber ? `Day ${r.dayNumber}` : '이 영상');

export function buildPackPrompt(r: AiPackRequest): string {
  const sentenceRule =
    r.seriesKind === 'day'
      ? `1. sentences: 영상에서 번호를 붙여 제시한 영어 문장을 영상에 나온 번호와 순서 그대로, 원문 그대로 적습니다(고치지 않음).
- 개수는 영상에 실제로 나온 만큼만(4개든 6개든). number는 영상의 번호, 불분명하면 가르친 순서대로 1부터.
- 인사, 구독 안내, 한국어 설명 문장은 넣지 않습니다.`
      : `1. sentences: Day 시리즈가 아니므로 번호가 붙었다고 무조건 고르지 않습니다. 원어민이 일상회화에서 자주 쓰는, 통째로 익혀 응용할 수 있는 표현이 들어 있는 문장을 자막에서 원문 그대로 3~10개 고릅니다(단순 발췌·평범한 문장·고유명사 위주 문장 제외). number는 나온 순서대로 1부터.`;
  return `아래는 영어 학습 영상${r.seriesKind === 'day' && r.dayNumber ? ` "Day ${r.dayNumber}"` : ''}(제목: ${r.title})의 전체 자막입니다. 강사가 한국어로 영어 표현을 설명하는 부분이 들어 있습니다.

${sentenceRule}
- text는 자막에 있는 영어 문장을 그대로 복사합니다. 자막에 없는 문장을 지어내지 않습니다.
- meaningKo는 자연스러운 한국어 뜻, timestampSec는 그 문장이 처음 나오는 시각(초, 모르면 -1).
- 각 문장의 chunks에는 아래 3번의 "추가 덩어리 표현"만 적습니다(핵심 Chunk와 그 활용형은 넣지 않음).

2. ${CORE_RULES}
${PARTS_RULE}

3. ${EXTRA_RULES}
${PARTS_RULE}

4. ${DIALOGUE_RULES(dayLabelOf(r))}

5. notes: 확신하지 못한 부분. 없으면 빈 문자열.
설명은 모두 한국어로 씁니다. JSON으로만 답하세요.

[자막]
${r.transcript}`;
}

/** Day 1~100 시리즈 (앱의 src/services/days/daySeries.ts와 같은 범위) — Day 자료 문장(영상 원문 후보 + 사용자가 직접 넣은 문장, 뺀 문장 제외)으로 만든다 */
const isDayUserPack = (r: AiDayPackRequest) => r.seriesKind === 'day' && typeof r.dayNumber === 'number' && r.dayNumber >= 1 && r.dayNumber <= 100;

/** 앱이 보낸 Day 자료 문장 n개를 모두 원문 그대로 넣는 대화문 규칙 (줄이거나 고르지 않음, 나열하지 않음) */
function dayUserDialogueRules(n: number): { sentenceRule: string; lineRule: string } {
  const min = Math.max(8, n + 4);
  const max = Math.min(30, Math.max(14, n * 2 + 4));
  return {
    sentenceRule: `- 아래 원문 핵심 문장 ${n}개는 학습자가 직접 고른 문장입니다. ${n}개 모두 빠짐없이 대화에 넣습니다. 일부만 고르거나 줄이거나 합치지 않습니다.
- 각 원문 문장은 원문 그대로(단어·어순·표현을 바꾸지 않고) 한 줄 안에 통째로 넣고, 그 줄의 sourceSentenceNumber에 그 번호를 적습니다. 자연스럽게 잇기 위해 원문 앞뒤에 짧은 말(예: "Honestly, ", ", right?")을 붙이는 것은 괜찮지만 원문 부분은 그대로 둡니다.
- 원문 문장들을 순서대로 나열하지 않습니다. 하나의 상황 안에서 대화의 맥락과 흐름에 맞게 배치하고(순서는 바꿔도 됩니다), 그 사이를 새 줄로 자연스럽게 잇습니다. 새로 만든 줄은 sourceSentenceNumber에 0을 적습니다.`,
    lineRule: `- 화자 A와 B가 번갈아 ${min}~${max}줄 (원문 문장 ${n}개가 모두 들어가도록).`,
  };
}

export function buildDayPackPrompt(r: AiDayPackRequest): string {
  const list = r.sentences.map((x) => `${x.number}. ${x.text}${x.meaningKo ? ` (뜻: ${x.meaningKo})` : ''}`).join('\n');
  const hints = r.taughtHints?.length ? `\n[이 영상 자막 분석에서 강사가 가르친 표현으로 찾은 것 — 참고]\n${r.taughtHints.join(', ')}\n` : '';
  const transcript = r.transcript ? `\n[강의 자막 — 강사가 무엇을 가르쳤는지 판단하는 근거]\n${r.transcript}\n` : '';
  return `아래는 영어 학습 영상(${dayLabelOf(r)}, 제목: ${r.title})의 원문 핵심 문장입니다. 원문 문장은 고치지 않습니다.

1. ${CORE_RULES}
${PARTS_RULE}

2. extraChunks — ${EXTRA_RULES}
- sentenceNumber: 그 표현이 들어 있는 원문 문장 번호
${PARTS_RULE}

3. ${DIALOGUE_RULES(dayLabelOf(r), isDayUserPack(r) ? dayUserDialogueRules(r.sentences.length) : {})}

4. notes: 확신하지 못한 부분. 없으면 빈 문자열.
설명은 모두 한국어로 씁니다. JSON으로만 답하세요.

[원문 핵심 문장]
${list}
${hints}${transcript}`;
}

// ─────────────────────────────────────────────
// daysentences — Day 영상에서 번호 문장 찾기 (영상 주소)
// ─────────────────────────────────────────────

export const DAYSENTENCES_SCHEMA = {
  type: 'object',
  properties: {
    sentences: {
      type: 'array',
      items: {
        type: 'object',
        properties: { number: { type: 'integer' }, text: { type: 'string' }, meaningKo: { type: 'string' }, timestampSec: { type: 'number' } },
        required: ['number', 'text', 'meaningKo', 'timestampSec'],
      },
    },
    notes: { type: 'string' },
  },
  required: ['sentences', 'notes'],
} as const;

export function buildDaySentencesPrompt(r: AiDaySentencesRequest): string {
  const d = r.durationSec;
  return `이 영상은 한국어 설명으로 영어 회화를 가르치는 학습 시리즈 영상${r.dayNumber ? ` "Day ${r.dayNumber}"` : ''}(제목: ${r.title})이며, 길이는 정확히 ${d}초입니다.
이 시리즈는 영상마다 오늘의 영어 문장을 번호(1. 2. 3. …)와 함께 화면에 보여 주거나 읽어 주며 가르칩니다.
다음을 JSON으로만 답하세요. 설명은 한국어로 씁니다.

1. sentences: 영상이 번호를 붙여 제시한 오늘의 영어 문장을, 영상에 나온 번호와 순서 그대로 적습니다.
- text는 화면에 나온(또는 강사가 읽어 준) 영어 문장 전체를 그대로 적습니다. 고치거나 바꾸거나 줄이지 않습니다. 번호 하나에 문장이 둘이면 둘 다 하나의 text에 그대로 적습니다.
- number는 영상에 나온 번호입니다. 화면에 번호가 없으면 영상에서 가르친 순서대로 1부터 매깁니다.
- 개수는 영상에 실제로 나온 만큼만 적습니다(보통 4~6개). 개수를 채우려고 문장을 만들지 않습니다.
- 인사, 구독 안내, 한국어 설명, 표현 하나만 보여 주는 짧은 줄(예: "could use")은 넣지 않습니다. 같은 문장을 따라 말하는 반복 구간은 한 번만 적습니다.
- meaningKo는 자연스러운 한국어 뜻(영상에 한국어 해석이 나오면 그 해석), timestampSec는 그 문장이 처음 나오는 시각(초, 0 이상 ${d} 이하, 모르면 -1)입니다.

2. notes: 잘 안 보였거나 확신하지 못한 부분. 없으면 빈 문자열.
확신이 없는 문장은 지어내지 말고 notes에 적으세요. 번호를 붙여 가르친 영어 문장이 없는 영상이면 sentences를 빈 배열로 두세요.`;
}
