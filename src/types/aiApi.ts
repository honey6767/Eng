/**
 * 앱 ↔ 우리 서버(/api/ai/extract) 사이의 요청·응답 형식 (서버와 앱이 함께 쓴다)
 *
 * - 요청은 POST, 헤더 Idempotency-Key = 요청 식별자(UUID v4). 같은 식별자로 다시 보내면 Gemini를
 *   다시 부르지 않고 그 요청의 현재 상태나 결과를 돌려준다(결과 조회도 같은 요청을 다시 보내는 방식).
 * - Gemini 생성 요청은 식별자당 최대 1회. 앱은 영상마다 식별자를 하나만 쓰고, Gemini가 처리하지 않은 것이
 *   확실한 경우(consumed=false)에만 새 식별자를 만든다.
 */

export const AI_EXTRACT_PATH = '/api/ai/extract';
export const AI_PROMPT_VERSION = 'v1';

export interface AiExtractRequest {
  /** 생략 = 영상에서 자막 추출 */
  task?: 'extract';
  /** 사용자가 결과를 버리고 다시 추출할 때 2, 3… — 다른 작업으로 취급해 새로 생성 (없으면 1) */
  variant?: number;
  /** YouTube 영상 ID (11자) */
  videoId: string;
  /** 영상 길이(초) — 사용량 계산과 타임스탬프 검사 기준 */
  durationSec: number;
  promptVersion: string;
}

/** 학습 콘텐츠(문장·Chunk) 생성 — 저장된 자막 텍스트만 보낸다 (영상은 다시 보내지 않음) */
export const AI_CONTENT_PROMPT_VERSION = 'c1';
/** 통합 대화문 생성 */
export const AI_DIALOGUE_PROMPT_VERSION = 'd2';

export type SeriesKind = 'day' | 'general';

export interface AiContentRequest {
  task: 'content';
  /** 어느 영상의 콘텐츠인지 (장부 기록용, YouTube 영상 ID) */
  videoId: string;
  title: string;
  seriesKind: SeriesKind;
  dayNumber: number | null;
  /** "MM:SS 문장" 줄들 */
  transcript: string;
  promptVersion: string;
}

export interface AiDialogueChunk {
  /** 앱의 학습 항목 id (응답에서 이 값으로 어떤 Chunk를 썼는지 알려 준다) */
  ref: string;
  text: string;
  meaningKo: string;
  /** Day 번호 (일반 영상이면 null) */
  day: number | null;
  /** 출처 설명 (예: "Day 11", 일반 영상 제목) */
  source: string;
}

export interface AiDialogueRequest {
  task: 'dialogue';
  chunks: AiDialogueChunk[];
  /** 대화 줄 수 목표 */
  lineCount: number;
  promptVersion: string;
}

/** 학습 자료 전체 (자막 → 원문 문장·문장별 Chunk·공통 핵심 Chunk·Day 통합 대화문) */
export const AI_PACK_PROMPT_VERSION = 'p5';
/** 이미 저장된 원문 문장 → 공통 핵심 Chunk·Day 통합 대화문 */
export const AI_DAYPACK_PROMPT_VERSION = 'dp5';
/** Day 1~100 영상의 Day 자료(사용자가 고른 핵심 문장만) — 고른 문장을 모두 원문 그대로 대화문에 넣는 규칙 */
export const AI_DAYUSER_PROMPT_VERSION = 'du1';

export interface AiPackRequest {
  task: 'pack';
  videoId: string;
  title: string;
  seriesKind: SeriesKind;
  dayNumber: number | null;
  /** "MM:SS 문장" 줄들 */
  transcript: string;
  promptVersion: string;
}

export interface AiDayPackSentence {
  number: number;
  text: string;
  meaningKo: string;
  /** 이 문장에서 이미 찾은 Chunk (참고용) */
  chunks: string[];
}

export interface AiDayPackRequest {
  task: 'daypack';
  videoId: string;
  title: string;
  seriesKind: SeriesKind;
  dayNumber: number | null;
  sentences: AiDayPackSentence[];
  /** 강의 자막(있으면) — 강사가 무엇을 가르쳤는지 판단 근거 */
  transcript?: string;
  /** 자막 추출 때 '강사가 가르친 표현'으로 찾은 것 (참고) */
  taughtHints?: string[];
  promptVersion: string;
  /** 2~99: 같은 문장으로 새로 만들기 (앞 결과가 규칙에 맞지 않아 사용자가 다시 누른 경우). 없으면 1번째 */
  variant?: number;
}

/**
 * 기존 대화문의 ✨ 유용한 회화 표현 분석 — 사용자가 고른 대화문 1개당 1회 (자동 호출 없음).
 * 대화문 줄과 제외할 핵심 Chunk만 보낸다. 같은 대화문은 서버에 보관된 결과를 다시 쓴다.
 */
export const AI_PHRASES_PROMPT_VERSION = 'ph1';

export interface AiPhrasesRequest {
  task: 'phrases';
  dialogueId: string;
  lines: { speaker: 'A' | 'B'; en: string }[];
  /** 핵심 Chunk (✨에서 제외) */
  exclude: string[];
  promptVersion: string;
}

/**
 * Day 1~100 영상의 번호 문장 찾기 — 영상 주소를 보내 Gemini가 영상에서 번호와 함께 가르친 영어 문장을 그대로 적는다.
 * 문장이 하나도 없는 Day 영상만 (자동 준비 몫 안에서 자동, 또는 사용자가 눌러서). 대화문은 만들지 않는다
 */
export const AI_DAYSENTENCES_PROMPT_VERSION = 'ds1';

export interface AiDaySentencesRequest {
  task: 'daysentences';
  videoId: string;
  durationSec: number;
  title: string;
  dayNumber: number | null;
  promptVersion: string;
  /** 2~99: 앞 결과를 쓸 수 없어 다시 찾기 (없으면 1번째) */
  variant?: number;
}

/**
 * 북마크 문장 학습 노트 — 문장 속 Chunk 설명 + 잘 쓰이는 상황 예문 2~3개. 저장한 북마크 여러 개를 한 번에 (요청 1회로 최대 10문장).
 * 고른 영어와 그 줄의 영어·뜻, (있으면) 대화문에서 이미 아는 Chunk만 보낸다. 같은 내용이면 서버에 보관된 결과를 다시 쓴다.
 * bx1: 예문 2개만 / bx2: Chunk 설명 + 예문 2~3개
 */
export const AI_BMEXAMPLES_PROMPT_VERSION = 'bx2';
export const BMEXAMPLES_LIMITS = { maxItems: 10, textChars: 400, contextChars: 600, refChars: 160, maxHints: 6, hintChars: 120 } as const;

export interface AiBmExamplesRequest {
  task: 'bmexamples';
  /** hints: 대화문에서 이미 아는 그 줄의 Chunk (없으면 생략) */
  items: { ref: string; text: string; contextEn: string; contextKo: string; hints?: string[] }[];
  promptVersion: string;
}

/**
 * 배운 표현으로 쓴 내 문장 — 자연스러운지 짧게 봐 주기. 사용자가 누를 때만 1회.
 */
export const AI_SENTCHECK_PROMPT_VERSION = 'sc1';
export const SENTCHECK_LIMITS = { expressionChars: 400, meaningChars: 600, sentenceChars: 400 } as const;

export interface AiSentCheckRequest {
  task: 'sentcheck';
  expression: string;
  meaningKo: string;
  sentence: string;
  promptVersion: string;
}

/**
 * 문장에 대해 AI에게 묻기 — 암기 화면 오른쪽 패널에서 사용자가 질문을 보낼 때만 1회.
 * 예: "I'm dying for a coffee라고 해도 돼요?" → 답 + 내가 생각한 문장 판정 + 다른 자연스러운 표현
 */
export const AI_ASK_PROMPT_VERSION = 'ak1';
export const ASK_LIMITS = { sentenceChars: 400, koChars: 600, contextChars: 1200, questionChars: 400 } as const;

export interface AiAskRequest {
  task: 'ask';
  /** 질문하는 대화문 줄 (영어·한국어) */
  sentenceEn: string;
  sentenceKo: string;
  /** 앞뒤 줄 (상황 파악용, 없으면 빈 문자열) */
  contextEn: string;
  question: string;
  promptVersion: string;
}

/**
 * 오늘의 복습 게임 — 세션을 시작할 때 1회: 오늘 복습할 문장 묶음 → 라운드 2(한국어 상황)·3(갈아끼우기 미션)·4(돌발 첫마디)를 한 번에.
 * 가벼운 텍스트 모델(서버의 '복습 게임' 몫, 영상 분석과 따로 하루 상한)로 보낸다.
 */
export const AI_GAME_PROMPT_VERSION = 'gm1';
export const GAME_LIMITS = { minItems: 1, maxItems: 6, refChars: 120, sentenceChars: 300, meaningChars: 300, chunkChars: 120, minBoss: 1, maxBoss: 3 } as const;

export interface AiGameItem {
  ref: string;
  en: string;
  ko: string;
  /** 핵심 표현 (모르면 빈 문자열 — AI가 문장에서 고름) */
  chunk: string;
}

export interface AiGameRequest {
  task: 'game';
  items: AiGameItem[];
  /** 라운드 3에서 집중 공략할 문장 (틀린 횟수가 가장 많은 것) */
  focusRef: string;
  /** 라운드 4 보스전에서 꼭 쓰게 할 문장 2~3개 */
  bossRefs: string[];
  promptVersion: string;
}

/** 게임 답 채점 — 라운드 3(미션 3개를 한 번에) 또는 라운드 4(보스전 답) */
export const AI_GAMECHECK_PROMPT_VERSION = 'gc1';
export const GAMECHECK_LIMITS = { chunkChars: 120, koChars: 300, answerChars: 400, openerChars: 400, maxAnswers: 3, maxChunks: 3 } as const;

export type AiGameCheckRequest =
  | { task: 'gamecheck'; mode: 'slot'; chunk: string; answers: { ko: string; answer: string }[]; promptVersion: string }
  | { task: 'gamecheck'; mode: 'boss'; opener: string; openerKo: string; chunks: string[]; answer: string; promptVersion: string };

/** 오늘의 수다 — 오늘 표현을 써 보는 짧은 영어 채팅 (친구 한마디마다 요청 1회, 가벼운 텍스트 모델) */
export const AI_CHAT_PROMPT_VERSION = 'ch2';
export const CHAT_LIMITS = { minChunks: 0, maxChunks: 6, chunkChars: 120, maxHistory: 8, textChars: 400, maxTurns: 4, topicChars: 200 } as const;

/** 오늘의 주제 (앱 주제 풀) — ko: 주제, en: 친구의 첫 질문 */
export interface ChatTopic {
  ko: string;
  en: string;
}

export interface AiChatRequest {
  task: 'chat';
  /** 오늘의 표현 (예전 방식 · 주제 대화는 빈 배열) */
  chunks: string[];
  /** 오늘의 주제 (주제 대화) — chunks가 비어 있으면 꼭 있어야 함 */
  topic?: ChatTopic;
  /** 지금까지 대화 (friend = AI 친구, me = 학습자) */
  history: { role: 'friend' | 'me'; text: string }[];
  /** 이번에 학습자가 보낸 말 */
  message: string;
  /** 이번이 학습자의 몇 번째 말인지 (1부터) · 전체 몇 번까지인지 — 마지막이면 친구가 대화를 마무리 */
  turn: number;
  maxTurns: number;
  promptVersion: string;
}

/**
 * 수다 → 원어민 대화문 — 끝난 주제 대화(내 말 + 친구 말)를 원어민이 실제로 쓰는 A/B 대화문 + 한국어 + 핵심 Chunk로 다듬는다 (가벼운 텍스트 모델, 1회)
 * 결과 형식은 notesdlg와 같다 (같은 저장 경로로 5단계 암기 대화문이 됨)
 */
export const AI_CHATDLG_PROMPT_VERSION = 'cd1';
export const CHATDLG_LIMITS = { minMessages: 2, maxMessages: 10, textChars: 400, lineCount: 8, minLines: 6, maxLines: 12 } as const;

export interface AiChatDialogueRequest {
  task: 'chatdlg';
  topic: ChatTopic;
  /** 주제 대화 전체 (friend = AI 친구, me = 학습자) */
  messages: { role: 'friend' | 'me'; text: string }[];
  lineCount: number;
  promptVersion: string;
}

/**
 * ＋ 빠른 기록 › 영어로 뭐라 하지? — 모아 둔 한국어 메모들을 한 번에 원어민 영어 한 문장씩으로 (가벼운 텍스트 모델, 1회)
 * 결과: { items: [{ ko, en, noteKo }] } — 메모 순서·개수 그대로
 */
export const AI_MEMOEN_PROMPT_VERSION = 'me1';
export const MEMOEN_LIMITS = { minMemos: 1, maxMemos: 10, koChars: 200 } as const;

export interface AiMemoEnRequest {
  task: 'memoen';
  memos: string[];
  promptVersion: string;
}

/**
 * ✍️ 내 문장 만들기 › 연습 모드 — 오늘 배운 Chunk(0~2개)로 실제 쓸 만한 한국어 상황 문장 + 영어 정답 (가벼운 텍스트 모델, 1회)
 * 결과: { items: [{ ko, en, chunk }] } — count개
 */
export const AI_KOPRACTICE_PROMPT_VERSION = 'kp1';
export const KOPRACTICE_LIMITS = { maxChunks: 2, chunkChars: 120, meaningChars: 120, contextChars: 200, count: 3, maxRound: 50 } as const;

export interface AiKoPracticeRequest {
  task: 'kopractice';
  /** 바탕이 될 Chunk (없으면 일상 문장) */
  chunks: { en: string; ko: string }[];
  /** 오늘 대화문 제목·상황 (없으면 빈 문자열) */
  context: string;
  count: number;
  /** 같은 Chunk로 '다른 예문'을 받을 때 1씩 올림 */
  round: number;
  promptVersion: string;
}

/**
 * 표현 모음 → 대화문 — 학습자가 붙여 넣은 AI 대화·표현 목록에서 핵심 표현을 골라 A/B 대화문 1개를 만든다 (가벼운 텍스트 모델)
 */
export const AI_NOTESDLG_PROMPT_VERSION = 'nd1';
export const NOTESDLG_LIMITS = { minChars: 10, maxChars: 6000, minLines: 6, maxLines: 16, titleChars: 60 } as const;

export interface AiNotesDialogueRequest {
  task: 'notesdlg';
  /** 붙여 넣은 글 그대로 */
  notes: string;
  /** 원하는 대화 줄 수 */
  lineCount: number;
  /** 원하는 상황 (비우면 AI가 고름) */
  situationHint: string;
  promptVersion: string;
}

/**
 * 다른 상황 대화문 완성 — 저장한 Chunk를 완전히 다른 일상 상황의 짧은 A/B 대화에 넣고, 그 줄을 빈칸으로 (가벼운 텍스트 모델)
 */
export const AI_SITUDLG_PROMPT_VERSION = 'sd1';
export const SITU_LIMITS = { chunkChars: 120, meaningChars: 200, sentenceChars: 500, maxAvoid: 5, avoidChars: 120, lineChars: 300, maxLines: 8, answerChars: 400 } as const;

export interface AiSituDialogueRequest {
  task: 'situdlg';
  /** 연습할 Chunk */
  chunk: string;
  meaningKo: string;
  /** 처음 배운 문장 (이 상황과 겹치지 않게) */
  sentence: string;
  /** 전에 연습한 상황 (또 나오지 않게) */
  avoid: string[];
  promptVersion: string;
}

export interface AiSituCheckRequest {
  task: 'situcheck';
  chunk: string;
  situationKo: string;
  /** 빈칸 앞뒤 대사 (빈칸 줄은 '____') */
  lines: { speaker: 'A' | 'B'; en: string }[];
  hintKo: string;
  /** 앱이 가진 모범 답 */
  modelAnswer: string;
  answer: string;
  promptVersion: string;
}

/**
 * 학습 마무리: 청크 변형 & 연결고리 대화 훈련 — 미션 세트 1회 생성(drillset) + 끝나고 한 번에 채점(drillcheck), 가벼운 텍스트 모델
 * 미션 태그(시제·문장 형태·연결고리)는 앱이 정하고, AI는 그 태그에 맞는 친구 대사·한국어 힌트·모범 답을 쓴다.
 */
export const AI_DRILL_PROMPT_VERSION = 'dr1';
export const DRILL_TENSES = ['present', 'past', 'future', 'modal'] as const;
export const DRILL_FORMS = ['statement', 'negative', 'yesno', 'wh'] as const;
export const DRILL_STRUCTURES = ['S+S', 'S+N', 'Q+S'] as const;
export const DRILL_CONNECTORS = ['if', 'when', 'before/after', 'although/even though', 'because'] as const;
export type DrillTense = (typeof DRILL_TENSES)[number];
export type DrillForm = (typeof DRILL_FORMS)[number];
export type DrillStructure = (typeof DRILL_STRUCTURES)[number];
export type DrillConnector = (typeof DRILL_CONNECTORS)[number];
export const DRILL_LIMITS = { minChunks: 1, maxChunks: 2, chunkChars: 120, meaningChars: 200, maxContext: 6, contextChars: 400, minTurns: 3, maxTurns: 4, textChars: 400, answerChars: 400 } as const;

/** 화면·지시문에서 쓰는 이름 (한국어 · 영어 설명) */
export const DRILL_TENSE_LABEL: Record<DrillTense, { ko: string; en: string }> = {
  present: { ko: '현재', en: 'present tense' },
  past: { ko: '과거', en: 'past tense' },
  future: { ko: '미래', en: 'future (will / be going to)' },
  modal: { ko: '조동사', en: 'with a modal or similar (can, should, want to, have to, might)' },
};
export const DRILL_FORM_LABEL: Record<DrillForm, { ko: string; en: string }> = {
  statement: { ko: '평서문', en: 'affirmative statement' },
  negative: { ko: '부정문', en: 'negative statement' },
  yesno: { ko: '일반 의문문', en: 'yes/no question' },
  wh: { ko: '육하원칙 의문문', en: 'Wh- question (where, when, why, who, what, how)' },
};
export const DRILL_STRUCTURE_LABEL: Record<DrillStructure, { ko: string; en: string }> = {
  'S+S': { ko: '평서문 + 연결고리 + 평서문', en: 'statement + connector + statement' },
  'S+N': { ko: '평서문 + 연결고리 + 부정문', en: 'statement + connector + negative statement' },
  'Q+S': { ko: '의문문 + 연결고리 + 평서문', en: 'question + connector + statement (the whole sentence is a question)' },
};

/** 한 턴의 미션 — answer: 친구 질문에 대답 · ask: 내가 친구에게 질문 · connect: 두 문장을 연결고리로 이어 한 문장으로 */
export interface DrillTurnSpec {
  role: 'answer' | 'ask' | 'connect';
  chunk: string;
  tense?: DrillTense;
  form?: DrillForm;
  structure?: DrillStructure;
  connector?: DrillConnector;
}

export interface AiDrillSetRequest {
  task: 'drillset';
  chunks: { text: string; meaningKo: string }[];
  /** 오늘 외운 대화문 속 그 Chunk가 든 줄 (en — ko) */
  context: string[];
  turns: DrillTurnSpec[];
  promptVersion: string;
}

export interface AiDrillCheckRequest {
  task: 'drillcheck';
  chunks: string[];
  turns: (DrillTurnSpec & { friendEn: string; hintKo: string; answer: string })[];
  promptVersion: string;
}

export const PHRASES_LIMITS = { minLines: 2, maxLines: 24, lineChars: 300, maxExclude: 15, excludeChars: 120 } as const;

/** 읽기 전용 사용량 조회 (Gemini를 부르지 않음) */
export const AI_USAGE_PATH = '/api/ai/usage';
export interface AiUsageResponse {
  ok: true;
  /** 태평양 시간 기준 날짜 */
  date: string;
  requests: number;
  dailyRequests: number;
  /** 자동 준비 요청 수 / 하루 몫 */
  auto: { used: number; cap: number };
  /** 다음 초기화 시각 (태평양 자정) */
  resetAt: string;
  phrases: { used: number };
  /** 북마크 예문·내 문장 봐 주기 (예전 서버는 없음) */
  coach?: { used: number };
  /** 문장 질문 (예전 서버는 없음) */
  ask?: { used: number };
  /** 복습 게임 등 가벼운 텍스트 모델 몫 (영상 분석 상한과 따로, 예전 서버는 없음) */
  text?: { used: number; cap: number; model: string };
}

export type AiTaskRequest = AiExtractRequest | AiContentRequest | AiDialogueRequest | AiPackRequest | AiDayPackRequest | AiPhrasesRequest | AiDaySentencesRequest | AiBmExamplesRequest | AiSentCheckRequest | AiAskRequest | AiGameRequest | AiGameCheckRequest | AiChatRequest | AiNotesDialogueRequest | AiSituDialogueRequest | AiSituCheckRequest | AiDrillSetRequest | AiDrillCheckRequest | AiChatDialogueRequest | AiMemoEnRequest | AiKoPracticeRequest;

export const DAYPACK_LIMITS = { minSentences: 1, maxSentences: 20, sentenceChars: 500, chunkChars: 120, maxChunksPerSentence: 8 } as const;

export const CONTENT_LIMITS = { transcriptChars: 60_000, titleChars: 300 } as const;
export const DIALOGUE_LIMITS = { minChunks: 2, maxChunks: 15, textChars: 120, meaningChars: 200, sourceChars: 200, minLines: 4, maxLines: 20 } as const;

export type AiFailureCode =
  /** 우리 서버의 하루 상한 (Gemini 호출 안 함) */
  | 'daily_cap'
  /** 자동 준비 몫(하루)을 다 씀 (Gemini 호출 안 함) — 사용자가 누르는 작업은 계속 가능 */
  | 'auto_cap'
  /** 한 번에 처리할 수 있는 길이를 넘음 (Gemini 호출 안 함) */
  | 'too_long'
  /** Gemini 무료 한도 초과 (429, 처리 안 됨) */
  | 'gemini_quota'
  /** Gemini가 요청을 거부 (4xx, 처리 안 됨 — 비공개 영상·잘못된 요청 등) */
  | 'gemini_rejected'
  /** 서버에 Gemini 키가 없거나 키가 거부됨 */
  | 'gemini_not_configured'
  /** Gemini가 처리했지만 실패 상태로 끝남 */
  | 'gemini_failed'
  /** 보냈지만 결과를 알 수 없음 (사용한 것으로 셈) */
  | 'unknown'
  /** 결과 보관 기간(무료 1일)이 지나 조회할 수 없음 */
  | 'expired'
  /** 같은 식별자에 다른 요청 내용 */
  | 'key_conflict'
  /** Day 1~100 영상의 자료는 사용자가 누른 요청만 (자동 요청 거절, Gemini 호출 안 함 — 예전 앱 보호) */
  | 'day_manual_only'
  | 'bad_request'
  | 'ledger_unavailable';

export type AiExtractResponse =
  | { ok: true; state: 'pending'; requestId: string; interactionId: string | null; retryAfterSec: number }
  | {
      ok: true;
      state: 'succeeded';
      requestId: string;
      interactionId: string;
      model: string | null;
      /** Gemini가 돌려준 JSON 텍스트 (앱이 파싱·검사) */
      resultText: string;
      usage: { inputTokens: number | null; outputTokens: number | null; videoTokens: number | null } | null;
    }
  | {
      ok: false;
      state: 'failed';
      requestId: string | null;
      code: AiFailureCode;
      message: string;
      /** false = Gemini가 처리하지 않은 것이 확실함 (같은 영상을 새 식별자로 다시 해도 됨) */
      consumed: boolean;
      /** 다시 시도해도 되는 시각 (하루 상한 등) */
      retryAt?: string;
    };
