import { normKey } from '@/repositories/mistakeStore';
import type { PracticeQuestion } from '@/services/mistakes/practice';
import { randomMission, type Mission } from '@/services/mission/mission';
import type { Dialogue } from '@/types/models';

/**
 * 🎤 바로 말하기 (순수 함수 · AI 없음)
 * 5단계로 넣은 표현을 입 밖으로 바로 꺼내는 3라운드 사다리:
 *  ① 순발력 — 한국어 문장 → 몇 초 안에 영어로 (정답 공개 · 스스로 평가)
 *  ② 바꿔 말하기 — 같은 표현으로 과거형·의문문·because·부정문
 *  ③ 내 얘기로 대답 — 영어 질문에 오늘 표현 2개를 넣어 내 얘기로
 * 표현마다 말하기 기록(SpeakStat)을 쌓아 1·3·7·14·30일 간격으로 다시 낸다.
 */

export type SpeakGrade = 'fast' | 'slow' | 'fail';
export const SPEAK_GRADE_LABEL: Record<SpeakGrade, string> = {
  fast: '바로 나옴',
  slow: '버벅임',
  fail: '못 함',
};
/** 바로 나옴을 이어 갈 때 다음 말하기까지 (일) — 에빙하우스 간격 */
export const SPEAK_INTERVALS = [1, 3, 7, 14, 30] as const;
export const SPEAK_RECALL_MAX = 6;
export const SPEAK_TWIST_MAX = 3;
export const SPEAK_MINE_MAX = 2;
/** 순발력 라운드: 목표 시간 (초) — 이 안에 말해 보기 */
export const SPEAK_GOAL_SECONDS = 5;
/** 순발력 라운드: 정답 자동 공개 (초) */
export const SPEAK_REVEAL_SECONDS = 10;

/** 생각하는 동안 시간을 버는 쿠션어 */
export const CUSHIONS: { en: string; ko: string }[] = [
  { en: 'Hmm, let me think...', ko: '음, 잠깐만...' },
  { en: 'How do I say this...', ko: '이걸 어떻게 말하지...' },
  { en: 'Well, you know...', ko: '음, 있잖아...' },
  { en: 'Wait, give me a second.', ko: '잠깐만, 1초만.' },
  { en: 'Actually, I was thinking...', ko: '사실 내 생각엔...' },
];

export interface SpeakStat {
  /** 표현 비교 키 (normKey) */
  id: string;
  text: string;
  ko: string;
  /** 마지막으로 낸 문제 (기한이 된 표현을 대화문 없이도 다시 내기 위해) */
  promptKo: string;
  answerEn: string;
  /** 0 = 아직 입에 안 붙음 · 5 = 30일 간격 */
  level: number;
  nextAt: string;
  lastAt: string;
  fast: number;
  slow: number;
  fail: number;
  updatedAt: string;
}

export interface SpeakCard {
  /** 표현 비교 키 */
  key: string;
  chunk: string;
  chunkKo: string;
  promptKo: string;
  answerEn: string;
  /** 기한이 돼서 다시 나온 표현 */
  due: boolean;
  dialogueId: string | null;
  /** 표현이 따로 없고 문장 통째로 말하는 카드 (바꿔 말하기·내 얘기로 대답에는 안 씀) */
  whole?: boolean;
}

export interface SpeakQuestion {
  en: string;
  ko: string;
}

/** ③ 내 얘기로 대답 — 앱 안 질문 (AI 없음). 어떤 표현이든 끼워 넣기 쉬운 일상 질문 */
export const SPEAK_QUESTIONS: SpeakQuestion[] = [
  { en: 'How was your day today?', ko: '오늘 하루 어땠어?' },
  { en: 'What did you do last weekend?', ko: '지난 주말에 뭐 했어?' },
  { en: 'What are you up to tonight?', ko: '오늘 밤에 뭐 해?' },
  {
    en: "What's been stressing you out lately?",
    ko: '요즘 뭐 때문에 스트레스 받아?',
  },
  {
    en: 'How do you usually unwind after work?',
    ko: '일 끝나고 보통 어떻게 쉬어?',
  },
  {
    en: "What's something you've been meaning to do?",
    ko: '전부터 하려고 했던 거 있어?',
  },
  {
    en: 'Tell me about a time you were really tired.',
    ko: '정말 피곤했던 때 얘기해 줘.',
  },
  { en: "What's your plan for this week?", ko: '이번 주 계획이 뭐야?' },
  { en: 'Did anything funny happen recently?', ko: '최근에 웃긴 일 있었어?' },
  {
    en: 'What would you do on a perfect day off?',
    ko: '완벽한 쉬는 날엔 뭐 할 거야?',
  },
];

const DAY = 86400000;
const endOfDay = (now: Date) => {
  const d = new Date(now);
  d.setHours(23, 59, 59, 999);
  return d;
};

/** 기한이 된(오늘까지) 말하기 기록 */
export function isSpeakDue(s: Pick<SpeakStat, 'nextAt'>, now = new Date()): boolean {
  return s.nextAt <= endOfDay(now).toISOString();
}

/**
 * 평가 → 다음 말하기 기록
 * 바로 나옴: 한 칸 올려 1·3·7·14·30일 뒤 · 버벅임: 칸 그대로, 내일 다시 · 못 함: 처음부터, 내일 다시
 */
export function applySpeak(prev: SpeakStat | undefined, card: Pick<SpeakCard, 'key' | 'chunk' | 'chunkKo' | 'promptKo' | 'answerEn'>, grade: SpeakGrade, now = new Date()): SpeakStat {
  const at = now.toISOString();
  const level0 = prev?.level ?? 0;
  const level = grade === 'fast' ? Math.min(level0 + 1, SPEAK_INTERVALS.length) : grade === 'slow' ? level0 : 0;
  const days = grade === 'fast' ? SPEAK_INTERVALS[level - 1] : 1;
  return {
    id: card.key,
    text: card.chunk,
    ko: card.chunkKo || prev?.ko || '',
    promptKo: card.promptKo,
    answerEn: card.answerEn,
    level,
    nextAt: new Date(now.getTime() + days * DAY).toISOString(),
    lastAt: at,
    fast: (prev?.fast ?? 0) + (grade === 'fast' ? 1 : 0),
    slow: (prev?.slow ?? 0) + (grade === 'slow' ? 1 : 0),
    fail: (prev?.fail ?? 0) + (grade === 'fail' ? 1 : 0),
    updatedAt: at,
  };
}

/** 실전 영작 문제 → 말하기 카드 */
export function cardOfQuestion(q: PracticeQuestion, dialogueId: string | null): SpeakCard | null {
  const key = normKey(q.target.text);
  if (!key || !q.promptKo.trim() || !q.answerEn.trim()) return null;
  const whole = q.target.kind === 'line' || key === normKey(q.answerEn);
  return {
    key,
    chunk: q.target.text,
    chunkKo: q.target.meaningKo,
    promptKo: q.promptKo.trim(),
    answerEn: q.answerEn.trim(),
    due: false,
    dialogueId,
    whole,
  };
}

/**
 * Chunk 정보가 없는 대화문 (영상 핵심 문장으로 만든 예전 대화문) — 줄마다 한 장.
 * 그 줄에 들어 있는 핵심 표현(expressionsOf)이 있으면 그 표현으로, 없으면 문장 통째로.
 */
export function cardsOfLines(d: Pick<Dialogue, 'id' | 'lines'>, expressionsOf: (keySentenceId: string) => { text: string; meaningKo: string }[] = () => []): SpeakCard[] {
  const out: SpeakCard[] = [];
  for (const l of d.lines) {
    const en = l.segments
      .map((s) => s.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!en || !l.korean.trim() || en.split(' ').length > 18) continue;
    const ids = l.segments.flatMap((s) => (s.kind === 'key' && s.keySentenceId ? [s.keySentenceId] : []));
    const expr = ids.flatMap(expressionsOf).find((e) => normKey(en).includes(normKey(e.text)) || chunkSpan(en, e.text));
    if (expr)
      out.push({
        key: normKey(expr.text),
        chunk: expr.text,
        chunkKo: expr.meaningKo,
        promptKo: l.korean.trim(),
        answerEn: en,
        due: false,
        dialogueId: d.id,
      });
    else
      out.push({
        key: normKey(en),
        chunk: en.replace(/[.!?]+$/, ''),
        chunkKo: '',
        promptKo: l.korean.trim(),
        answerEn: en,
        due: false,
        dialogueId: d.id,
        whole: true,
      });
  }
  // 표현 카드 먼저
  return [...out.filter((c) => !c.whole), ...out.filter((c) => c.whole)];
}

/**
 * 오늘의 말하기 카드 (① 순발력용, 최대 max장)
 * 기한이 된 표현 먼저(오래 밀린 순) → 아직 기록 없는 오늘 표현 → 기한 전 표현은 빼고, 모자라면 기한 전 표현으로 채움.
 * 같은 표현은 한 장만.
 */
export function buildSpeakCards(fresh: SpeakCard[], stats: Record<string, SpeakStat>, now = new Date(), max = SPEAK_RECALL_MAX): SpeakCard[] {
  const out: SpeakCard[] = [];
  const seen = new Set<string>();
  const push = (c: SpeakCard) => {
    if (out.length >= max || !c.key || seen.has(c.key)) return;
    seen.add(c.key);
    out.push(c);
  };
  const due = Object.values(stats)
    .filter((s) => isSpeakDue(s, now))
    .sort((a, b) => a.nextAt.localeCompare(b.nextAt));
  for (const s of due) {
    // 오늘 대화문에 같은 표현이 있으면 그 문제로, 없으면 지난번 문제로
    const f = fresh.find((c) => c.key === s.id);
    push(
      f
        ? { ...f, due: true }
        : {
            key: s.id,
            chunk: s.text,
            chunkKo: s.ko,
            promptKo: s.promptKo,
            answerEn: s.answerEn,
            due: true,
            dialogueId: null,
            whole: s.id === normKey(s.answerEn),
          },
    );
  }
  for (const c of fresh) if (!stats[c.key]) push(c);
  for (const c of fresh) push(c);
  return out;
}

/** ② 바꿔 말하기 — 순발력에서 덜 막힌 표현부터, 표현마다 필수 패턴이 다른 3단 미션 */
export function buildTwists(cards: SpeakCard[], grades: Record<string, SpeakGrade>, rand: () => number = Math.random): { card: SpeakCard; mission: Mission }[] {
  const rank = (c: SpeakCard) => ({ fast: 0, slow: 1, fail: 2 })[grades[c.key] ?? 'slow'];
  const sorted = cards.filter((c) => !c.whole).sort((a, b) => rank(a) - rank(b));
  const used: string[] = [];
  return sorted.slice(0, SPEAK_TWIST_MAX).map((card) => {
    const mission = randomMission(rand, { patterns: used });
    used.push(mission.example.pattern);
    return { card, mission };
  });
}

/** ③ 내 얘기로 대답 — 질문마다 오늘 표현 2개 */
export function buildMine(all: SpeakCard[], seed = Math.random()): { question: SpeakQuestion; use: SpeakCard[] }[] {
  const cards = all.filter((c) => !c.whole);
  if (!cards.length) return [];
  const start = Math.floor(seed * SPEAK_QUESTIONS.length);
  const out: { question: SpeakQuestion; use: SpeakCard[] }[] = [];
  for (let i = 0; i < SPEAK_MINE_MAX; i++) {
    const a = cards[(i * 2) % cards.length];
    const b = cards[(i * 2 + 1) % cards.length];
    out.push({
      question: SPEAK_QUESTIONS[(start + i) % SPEAK_QUESTIONS.length],
      use: a.key === b.key ? [a] : [a, b],
    });
  }
  return out;
}

/** 표현 속 '바뀌는 자리' (~, +, sb, sth …) — 말한 내용에서 찾지 않는다 */
const PLACEHOLDER = /^(~\S*|\+|sb|sth|someone|something|somebody|one's|a|an|the|be|to|n|v|adj)$/i;

/** 단어가 비슷한지 (drift ↔ drifted, stay ↔ staying, go ↔ went 같은 불규칙형은 못 잡음) */
const sameWord = (said: string, want: string) => said === want || (want.length >= 3 && said.startsWith(want.replace(/e$/, ''))) || (said.length >= 3 && want.startsWith(said));

/**
 * 말한 내용(음성 인식 글자)에 그 표현을 썼는지 — 바뀌는 자리를 빼고 나머지 단어가 순서대로 다 나오면 씀.
 * 문법 판단은 하지 않는다 (참고용 ✓).
 */
export function usedChunk(transcript: string, chunk: string): boolean {
  const said = normKey(transcript).split(' ').filter(Boolean);
  const want = chunk
    .replace(/~\S*|\+/g, ' ')
    .split(/\s+/)
    .map((w) => normKey(w))
    .filter((w) => w && !PLACEHOLDER.test(w));
  if (!want.length || !said.length) return false;
  let i = 0;
  for (const w of said) if (i < want.length && sameWord(w, want[i])) i++;
  return i === want.length;
}

/** 정답 문장 속 표현 위치 (강조 표시용) — 못 찾으면 null */
export function chunkSpan(answer: string, chunk: string): { start: number; end: number } | null {
  const words = chunk
    .replace(/~\S*|\+/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z']/g, ''))
    .filter((w) => w && !PLACEHOLDER.test(w));
  if (!words.length) return null;
  const lower = answer.toLowerCase();
  const first = lower.indexOf(words[0].toLowerCase().replace(/e$/, ''));
  if (first < 0) return null;
  let end = first;
  for (const w of words) {
    const at = lower.indexOf(w.toLowerCase().replace(/e$/, ''), end);
    if (at < 0 || at - end > 24) return null;
    end = at + w.length;
    while (end < answer.length && /[A-Za-z']/.test(answer[end])) end++;
  }
  return { start: first, end };
}
