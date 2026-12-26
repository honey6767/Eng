/**
 * 3단 랜덤 변형 미션 (순수 함수 · AI 없음 · 고정 데이터)
 * ① 어순·문장 형태(시제 + 형태) ② 필수 패턴 ③ 문장을 길게 만드는 연결고리(+ 문장 조합)
 * 힌트 예문: 패턴과 연결고리가 실제로 쓰인 완성형 예문 + 한국어.
 *   예문 표기 — {고정된 뼈대}는 강조, [바꿔 끼울 부분]은 기본 글씨.
 */

export const TENSES = ['현재', '과거', '미래', '조동사'] as const;
export const FORMS = ['평서문', '부정문', '의문문', '육하원칙 의문문'] as const;
export const WH_WORDS = ['where', 'when', 'why', 'who', 'what', 'how'] as const;
export type Tense = (typeof TENSES)[number];
export type Form = (typeof FORMS)[number];

export interface MissionPattern {
  id: string;
  label: string;
  group: 'verb' | 'be';
  /** 부정·의문 만드는 법 */
  hint: string;
}

const VERB_HINT = '부정: do not ~ / 의문: Do ~';
const BE_HINT = '부정: be not ~ / 의문: Be ~';
export const PATTERNS: MissionPattern[] = [
  { id: 'want to', label: 'want to', group: 'verb', hint: VERB_HINT },
  { id: 'like to', label: 'like to', group: 'verb', hint: VERB_HINT },
  { id: 'need to', label: 'need to', group: 'verb', hint: VERB_HINT },
  { id: 'have to', label: 'have to', group: 'verb', hint: VERB_HINT },
  { id: 'used to', label: 'used to', group: 'verb', hint: VERB_HINT },
  { id: 'try to', label: 'try to', group: 'verb', hint: VERB_HINT },
  { id: 'be going to', label: 'be going to', group: 'be', hint: BE_HINT },
  { id: 'be able to', label: 'be able to', group: 'be', hint: BE_HINT },
  { id: 'be ~ing', label: 'be ~ing', group: 'be', hint: BE_HINT },
  { id: 'be supposed to', label: 'be supposed to', group: 'be', hint: BE_HINT },
  { id: 'be used to', label: 'be used to', group: 'be', hint: BE_HINT },
];

export const LINKS = ['if', 'when', 'before / after', 'although, even though', 'because'] as const;
export type MissionLink = (typeof LINKS)[number];
export const COMBOS = ['평서문 + 평서문', '평서문 + 부정문', '의문문 + 평서문'] as const;
export type MissionCombo = (typeof COMBOS)[number];

export interface MissionExample {
  id: string;
  pattern: string;
  link: MissionLink;
  combo: MissionCombo;
  /** {뼈대} [바꿔 끼울 부분] 표기 */
  en: string;
  ko: string;
}

const PLAIN: MissionCombo = '평서문 + 평서문';
const NEG: MissionCombo = '평서문 + 부정문';
const Q: MissionCombo = '의문문 + 평서문';
const ex = (pattern: string, link: MissionLink, combo: MissionCombo, en: string, ko: string, n: number): MissionExample => ({ id: `${pattern}#${n}`, pattern, link, combo, en, ko });

/** 패턴마다 연결고리를 달리한 대표 예문 3개 */
export const MISSION_EXAMPLES: MissionExample[] = [
  ex('want to', 'before / after', PLAIN, 'I {want to} [grab a bite] {before} [the movie starts].', '영화 시작하기 전에 간단히 뭐 좀 먹고 싶어.', 1),
  ex('want to', 'although, even though', NEG, "I {wanted to} [go out] {even though} [I didn't feel well].", '몸이 좀 안 좋았는데도 나가고 싶었어.', 2),
  ex('want to', 'if', Q, "{Do} you {want to} [grab lunch] {if} [you're free]?", '시간 되면 점심 같이 먹을래?', 3),
  ex('like to', 'before / after', PLAIN, 'I {like to} [take a walk] {after} [I finish work].', '일 끝나고 산책하는 걸 좋아해.', 1),
  ex('like to', 'when', NEG, "I {like to} [stay home] {when} [I don't have plans].", '약속 없을 땐 집에 있는 걸 좋아해.', 2),
  ex('like to', 'when', Q, '{Do} you {like to} [cook] {when} [you have time]?', '시간 있을 때 요리하는 거 좋아해?', 3),
  ex('need to', 'because', PLAIN, 'I {needed to} [take a break] {because} [I was so tired].', '너무 피곤해서 좀 쉬어야 했어.', 1),
  ex('need to', 'because', NEG, "I {need to} [go to bed early] {because} [I didn't sleep well last night].", '어젯밤에 잠을 잘 못 자서 일찍 자야 해.', 2),
  ex('need to', 'before / after', Q, '{Do} I {need to} [bring anything] {before} [I come over]?', '가기 전에 뭐 챙겨 가야 해?', 3),
  ex('have to', 'before / after', PLAIN, 'I {have to} [finish this report] {before} [I leave].', '퇴근하기 전에 이 보고서 끝내야 해.', 1),
  ex('have to', 'although, even though', NEG, "I {had to} [go to work] {even though} [I didn't feel well].", '몸이 안 좋았는데도 출근해야 했어.', 2),
  ex('have to', 'if', Q, "{Do} you {have to} [work] {if} [it's a holiday]?", '휴일이어도 일해야 돼?', 3),
  ex('used to', 'when', PLAIN, 'I {used to} [stay up late] {when} [I was in college].', '대학 다닐 때는 늦게까지 안 자곤 했어.', 1),
  ex('used to', 'because', NEG, "I {used to} [skip breakfast] {because} [I didn't have time].", '시간이 없어서 아침을 거르곤 했어.', 2),
  ex('used to', 'when', Q, '{Did} you {use to} [play any sports] {when} [you were a kid]?', '어렸을 때 운동 했었어?', 3),
  ex('try to', 'before / after', PLAIN, 'I {try to} [work out] {after} [I get off work].', '퇴근하고 운동하려고 해.', 1),
  ex('try to', 'although, even though', NEG, "I {try to} [eat healthy] {even though} [it's not easy].", '쉽지 않지만 건강하게 먹으려고 해.', 2),
  ex('try to', 'before / after', Q, '{Do} you {try to} [read] {before} [you go to bed]?', '자기 전에 책 읽으려고 해?', 3),
  ex('be going to', 'if', PLAIN, "I{'m going to} [visit my parents] {if} [I have time this weekend].", '이번 주말에 시간 되면 부모님 댁에 갈 거야.', 1),
  ex('be going to', 'because', NEG, "I{'m going to} [stay home] {because} [I don't feel like going out].", '나가고 싶지 않아서 집에 있을 거야.', 2),
  ex('be going to', 'if', Q, '{Are} you {going to} [come] {if} [it rains]?', '비 오면 너 올 거야?', 3),
  ex('be able to', 'before / after', PLAIN, 'I {was able to} [finish it] {before} [the deadline].', '마감 전에 끝낼 수 있었어.', 1),
  ex('be able to', 'although, even though', NEG, "I {was able to} [relax] {even though} [I didn't have much time].", '시간이 별로 없었는데도 쉴 수 있었어.', 2),
  ex('be able to', 'if', Q, '{Will} you {be able to} [make it] {if} [you leave now]?', '지금 출발하면 시간 맞춰 올 수 있어?', 3),
  ex('be ~ing', 'when', PLAIN, 'I {was} [watch]{ing} [TV] {when} [you called].', '네가 전화했을 때 TV 보고 있었어.', 1),
  ex('be ~ing', 'because', NEG, "I{'m} [work]{ing} [from home] {because} [I don't feel well].", '몸이 안 좋아서 재택근무 중이야.', 2),
  ex('be ~ing', 'when', Q, '{Were} you [sleep]{ing} {when} [I texted you]?', '내가 문자했을 때 자고 있었어?', 3),
  ex('be supposed to', 'before / after', PLAIN, "I{'m supposed to} [meet a friend] {after} [work].", '퇴근하고 친구 만나기로 했어.', 1),
  ex('be supposed to', 'because', NEG, "I {was supposed to} [leave early] {because} [I didn't feel well].", '몸이 안 좋아서 일찍 가기로 했었어.', 2),
  ex('be supposed to', 'when', Q, '{Are} you {supposed to} [bring something] {when} [you visit]?', '방문할 때 뭐 가져가야 하는 거야?', 3),
  ex('be used to', 'because', PLAIN, "I{'m used to} [waking up early] {because} [I have a dog].", '강아지가 있어서 일찍 일어나는 게 익숙해.', 1),
  ex('be used to', 'although, even though', NEG, "I{'m used to} [working late] {even though} [I don't like it].", '좋아하진 않지만 늦게까지 일하는 게 익숙해.', 2),
  ex('be used to', 'before / after', Q, '{Are} you {used to} [living alone] {after} [moving out]?', '독립하고 나서 혼자 사는 거 익숙해졌어?', 3),
];

/** 한 줄 상황극 태그 */
export const SITUATIONS = ['친한 친구에게 카톡 보내듯이', '어제 있었던 일 하소연하듯이', '카페에서 수다 떨듯이', '궁금해서 먼저 물어보듯이', '퇴근길에 혼잣말하듯이', '오랜만에 만난 친구에게 근황 말하듯이'] as const;

export interface Mission {
  tense: Tense;
  form: Form;
  /** 육하원칙 의문문일 때 */
  wh: (typeof WH_WORDS)[number] | null;
  example: MissionExample;
}

type Rand = () => number;
const pick = <T,>(xs: readonly T[], rand: Rand): T => xs[Math.min(xs.length - 1, Math.floor(rand() * xs.length))];

/** 랜덤 조합 — notExampleId(직전 예문)와 notPattern은 피함 */
export function randomMission(rand: Rand = Math.random, avoid: { exampleId?: string; patterns?: string[] } = {}): Mission {
  const pool = MISSION_EXAMPLES.filter((e) => e.id !== avoid.exampleId && !avoid.patterns?.includes(e.pattern));
  const form = pick(FORMS, rand);
  return { tense: pick(TENSES, rand), form, wh: form === '육하원칙 의문문' ? pick(WH_WORDS, rand) : null, example: pick(pool.length ? pool : MISSION_EXAMPLES, rand) };
}

export const randomSituation = (rand: Rand = Math.random, not?: string) => pick(SITUATIONS.filter((s) => s !== not), rand);

export const patternOf = (id: string) => PATTERNS.find((p) => p.id === id)!;

/** 시제·형태 배지 글 */
export const formLabel = (m: Pick<Mission, 'tense' | 'form' | 'wh'>) => `${m.tense} · ${m.form}${m.wh ? `(${m.wh})` : ''}`;

export type MarkPart = { kind: 'text' | 'fixed' | 'slot'; text: string };
/** {뼈대} [바꿔 끼울 부분] 표기 → 조각 */
export function parseMarks(en: string): MarkPart[] {
  const out: MarkPart[] = [];
  const re = /\{([^}]*)\}|\[([^\]]*)\]/g;
  let at = 0;
  for (let m = re.exec(en); m; m = re.exec(en)) {
    if (m.index > at) out.push({ kind: 'text', text: en.slice(at, m.index) });
    out.push(m[1] !== undefined ? { kind: 'fixed', text: m[1] } : { kind: 'slot', text: m[2] });
    at = m.index + m[0].length;
  }
  if (at < en.length) out.push({ kind: 'text', text: en.slice(at) });
  return out;
}

/** 표시 없는 완성 문장 (듣기용) */
export const plainOf = (en: string) => parseMarks(en).map((p) => p.text).join('');
