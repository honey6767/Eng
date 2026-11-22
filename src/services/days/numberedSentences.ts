import type { Transcript } from '@/types/models';
import { normalizeExpressionKey } from '@/utils/text';

/**
 * Day 1~100 영상 자막의 번호 문장 추출 (AI 없이, 저장된 자막 글자만 읽는다)
 *
 * 영상은 핵심 표현을 설명한 뒤 예문을 "1. … 2. … 3. …"처럼 번호와 함께 보여 준다. 그 번호 문장 전체가 Day 핵심 문장이다.
 * - 목록: 1번부터 시작해 번호가 1씩 이어지는 영어 문장들 (2개 이상). 숫자로 시작한다는 이유만으로 뽑지 않는다
 * - 단어 수로 거르지 않는다 ("Sounds good."도 번호 문장이면 핵심 문장). Chunk와의 구분은 구조로:
 *   문장 모양(대문자·따옴표로 시작하거나 마침표·물음표·느낌표로 끝남)이 아닌 번호 줄("1. could use")은 목록을 끊는다.
 * - 목록 고르기는 길이가 아니라 구조로: 같은 목록의 반복을 한 묶음으로 모은 뒤, 문장으로 끝맺는(. ! ? …) 목록이 하나뿐이면 그 목록.
 *   문장처럼 보이는 목록이 없거나 둘 이상이면 자동으로 고르지 않고 보류(held)한다 — 화면에 모호한 후보로만 보여 준다
 * - 자막 줄바꿈 이어 붙이기는 확실할 때만: 다음 줄이 소문자로 시작하거나 앞 줄이 쉼표·줄표로 끝날 때.
 *   다음 줄이 새 문장처럼 시작하면(대문자 등) 합치지 않고 그 번호 문장을 '확인 필요'(needsReview)로 표시한다
 * - 번호 하나 = 문장 하나: 번호 뒤 문장 전체를 보존한다 ("It's so cold in here. I could go for a warm cup of tea."처럼 두 문장이어도 하나)
 * - 한국어 설명·시간 정보는 섞지 않는다 (한국어가 시작되면 거기서 끊고, 시각 표기는 지운다)
 * - 같은 목록이 반복되면(따라 말하기 구간 등) 한 번만 — 가장 긴 목록을 기준으로, 번호마다 같은 문장인지 확인
 * - 자막에 없는 문장은 만들지 않는다. 번호 목록이 없으면 빈 결과
 */

export interface NumberedSentence {
  /** 자막에 붙어 있던 번호 그대로 */
  number: number;
  /** 번호 뒤 문장 전체 (자막 글자 그대로, 공백만 정리) */
  text: string;
  /** 그 번호 문장이 처음 나온 자막 시각 (없으면 null) */
  startSec: number | null;
  /** 끝맺음 없이 끊겼고 다음 줄이 이어지는 말인지 설명인지 확실하지 않아 합치지 않음 — 사용자가 자막을 확인해야 함 */
  needsReview?: boolean;
}

/** 보류 이유: 문장처럼 보이는 목록이 둘 이상 / 문장처럼 보이는 목록이 없음(표현 목록일 수 있음) */
export type NumberedHeldReason = 'multiple_lists' | 'not_sentences';

export interface NumberedExtraction {
  sentences: NumberedSentence[];
  /** 기준 목록과 내용이 달라 쓰지 않은 다른 번호 목록 수 (화면 안내용) */
  otherLists: number;
  /** 어느 목록이 예문인지 확실하지 않아 자동으로 고르지 않은 번호 목록들 (이때 sentences는 비어 있음) */
  held: NumberedSentence[][];
  heldReason: NumberedHeldReason | null;
}

/** 번호 목록 한 개로 인정하는 최소 문장 수 */
export const NUMBERED_MIN_ITEMS = 2;
/** 끝맺음 없이 끊긴 번호 문장을 다음 자막 줄로 이어 붙이는 최대 줄 수 */
const MAX_CONTINUATION = 2;

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
/** 00:12 · 1:02:03 · [00:12.500] · (00:12) · SRT 화살표 */
const TIMESTAMP = /[[(]?\b\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?\b[\])]?|-->/g;
/** 자막 줄 맨 앞 번호: "1." "1)" "1:" "1번" "#1" "No. 1", 점이 없어도 "1 I could …" */
const START_MARKER = /^(?:#|no\.?\s*)?(\d{1,2})\s*(?:번)?\s*(?:[.):]\s*|\s+)/i;
/** 줄 중간 번호: 앞 문장이 끝난 뒤의 "2. " "2) " 만 (점 없는 숫자는 문장 속 숫자일 수 있어 인정하지 않음) */
const INNER_MARKER = /([.!?…]["”’']?)\s+(\d{1,2})\s*[.)]\s+/g;
const TERMINAL = /[.!?…]["”’')]*$/;

interface Unit {
  text: string;
  startSec: number | null;
}

interface Piece {
  number: number | null;
  text: string;
}

interface Item {
  number: number;
  text: string;
  startSec: number | null;
  valid: boolean;
  /** 다음 줄과 합칠지 확실하지 않아 합치지 않음 */
  unsure: boolean;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** 자막 줄 목록: 구간이 있으면 구간, 없으면 원문을 줄 단위로 */
function unitsOf(t: Pick<Transcript, 'segments' | 'rawText'>): Unit[] {
  if (t.segments.length) return t.segments.map((s) => ({ text: s.text ?? '', startSec: s.startSec ?? null }));
  return (t.rawText ?? '').split(/\r?\n/).map((text) => ({ text, startSec: null }));
}

const cleanUnit = (text: string) => squash(text.replace(TIMESTAMP, ' '));

/** 한 줄을 번호 단위로 나눈다 (번호 없는 앞부분은 number null) */
function splitPieces(text: string): Piece[] {
  const pieces: Piece[] = [];
  let rest = text;
  let number: number | null = null;
  const start = START_MARKER.exec(rest);
  if (start && /[A-Za-z"“'‘]/.test(rest.slice(start[0].length, start[0].length + 1))) {
    number = Number(start[1]);
    rest = rest.slice(start[0].length);
  }
  // 줄 안의 다음 번호들
  INNER_MARKER.lastIndex = 0;
  let from = 0;
  let m: RegExpExecArray | null;
  while ((m = INNER_MARKER.exec(rest))) {
    const end = m.index + m[1].length;
    pieces.push({ number, text: rest.slice(from, end) });
    number = Number(m[2]);
    from = m.index + m[0].length;
  }
  pieces.push({ number, text: rest.slice(from) });
  return pieces;
}

/** 번호 문장 글자 정리: 한국어가 시작되면 거기서 끊고, 끝의 구분 기호를 지운다 */
function cleanItemText(text: string): string {
  const h = text.search(HANGUL);
  const cut = h >= 0 ? text.slice(0, h) : text;
  return squash(cut).replace(/[\s\-–—:;,/|(]+$/u, '').trim();
}

/**
 * 번호 문장으로 인정하는 영어 문장인지 (단어 수는 보지 않는다 — "Sounds good."도 문장):
 * 한국어 없음, 영어(또는 따옴표)로 시작, 글자 대부분이 영어,
 * 그리고 문장 모양 — 대문자·따옴표로 시작하거나 끝맺음(. ! ? …)이 있음. "could use"처럼 소문자로 시작하고 끝맺음도 없는 줄은 표현(Chunk)
 */
export function isEnglishSentence(text: string): boolean {
  if (!text || HANGUL.test(text)) return false;
  if (!/^["“'‘(]?[A-Za-z]/.test(text)) return false;
  if (!/^["“'‘(]?[A-Z]/.test(text) && !TERMINAL.test(text)) return false;
  const chars = text.replace(/\s/g, '');
  const latin = (chars.match(/[A-Za-z]/g) ?? []).length;
  return latin / Math.max(1, chars.length) >= 0.6;
}

/** 번호가 붙은 문장들 (자막 순서대로, 아직 목록으로 묶기 전) */
function itemsOf(units: Unit[]): Item[] {
  const items: Item[] = [];
  const cleaned = units.map((u) => ({ ...u, text: cleanUnit(u.text) }));
  for (let i = 0; i < cleaned.length; i++) {
    const u = cleaned[i];
    if (!u.text) continue;
    const pieces = splitPieces(u.text);
    pieces.forEach((p, pi) => {
      if (p.number === null) return;
      let text = cleanItemText(p.text);
      let unsure = false;
      // 이 줄의 마지막 번호 문장이 끝맺음 없이 끊겼으면, 다음 줄이 '확실히 이어지는 말'일 때만 붙인다:
      // 다음 줄이 소문자로 시작하거나, 앞 줄이 쉼표·줄표 등으로 끝남. 새 문장처럼 시작하는 줄(대문자 등)은 설명·지시문일 수 있어 합치지 않고 확인 필요로 둔다
      const last = pi === pieces.length - 1;
      const hangulCut = HANGUL.test(p.text);
      if (last && !hangulCut && text && !TERMINAL.test(text)) {
        let tail = p.text;
        // 이어 붙일 때는 자막 글자 그대로(끝의 쉼표 등도 보존)에서 이어 간다
        let joined = squash(p.text);
        for (let k = 1; k <= MAX_CONTINUATION && i + k < cleaned.length; k++) {
          const next = cleaned[i + k].text;
          if (!next || HANGUL.test(next) || splitPieces(next).some((x) => x.number !== null)) break;
          if (normalizeExpressionKey(next) === normalizeExpressionKey(text)) break;
          const continues = /^[a-z]/.test(next) || /[,\-–—:;]\s*$/.test(tail);
          if (!continues) {
            unsure = true;
            break;
          }
          joined = squash(`${joined} ${next}`);
          text = cleanItemText(joined);
          tail = next;
          if (TERMINAL.test(text)) break;
        }
      }
      items.push({ number: p.number, text, startSec: u.startSec, valid: isEnglishSentence(text), unsure });
    });
  }
  return items;
}

/** 번호가 1부터 1씩 이어지는 묶음들 (영어 문장이 아닌 번호 줄은 묶음을 끊는다) */
function runsOf(items: Item[]): Item[][] {
  const runs: Item[][] = [];
  let cur: Item[] | null = null;
  const close = () => {
    if (cur && cur.length >= NUMBERED_MIN_ITEMS) runs.push(cur);
    cur = null;
  };
  for (const it of items) {
    if (!it.valid) {
      close();
      continue;
    }
    if (it.number === 1) {
      close();
      cur = [it];
    } else if (cur && it.number === cur[cur.length - 1].number + 1) cur.push(it);
    else close();
  }
  close();
  return runs;
}

const keyOf = (t: string) => normalizeExpressionKey(t);
/** 같은 문장인지 (대소문자·공백·끝 구두점 무시) — 한쪽이 다른 쪽의 앞부분이면(자막이 중간에서 끊긴 경우) 같은 문장으로 본다 */
const sameSentence = (a: string, b: string) => {
  const x = keyOf(a);
  const y = keyOf(b);
  return x === y || (x.length >= 12 && y.startsWith(x)) || (y.length >= 12 && x.startsWith(y));
};

/** 같은 목록의 반복을 한 묶음으로 (겹치는 번호마다 같은 문장이면 같은 목록) */
interface ListGroup {
  /** 가장 긴 반복 (번호 1..N) */
  rep: Item[];
  runs: Item[][];
}

function groupsOf(runs: Item[][]): ListGroup[] {
  const groups: ListGroup[] = [];
  for (const run of runs) {
    const g = groups.find((x) => run.every((it) => !x.rep[it.number - 1] || sameSentence(it.text, x.rep[it.number - 1].text)) && x.rep.every((it) => !run[it.number - 1] || sameSentence(it.text, run[it.number - 1].text)));
    if (!g) {
      groups.push({ rep: run, runs: [run] });
      continue;
    }
    g.runs.push(run);
    if (run.length > g.rep.length) g.rep = run;
  }
  return groups;
}

/** 묶음 → 번호 문장: 번호마다 가장 온전한(긴) 문장, 같으면 끝맺음 있는 쪽, 그래도 같으면 먼저 나온 것. 같은 문장은 한 번만 */
function sentencesOf(g: ListGroup): NumberedSentence[] {
  const seen = new Set<string>();
  const out: NumberedSentence[] = [];
  for (const head of g.rep) {
    const all = g.runs.map((r) => r[head.number - 1]).filter((x): x is Item => !!x);
    const best = all.reduce((a, b) => {
      const la = keyOf(a.text).length;
      const lb = keyOf(b.text).length;
      if (lb !== la) return lb > la ? b : a;
      return !TERMINAL.test(a.text) && TERMINAL.test(b.text) ? b : a;
    }, all[0]);
    const k = keyOf(best.text);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    // 반복 중 한 번이라도 확실하게 끝난(합칠지 고민할 필요가 없던) 형태가 있으면 확인 필요 아님
    const needsReview = all.every((x) => x.unsure) && !TERMINAL.test(best.text);
    out.push({ number: head.number, text: best.text, startSec: all[0].startSec, ...(needsReview ? { needsReview: true } : {}) });
  }
  return out;
}

/** 문장 목록처럼 보이는지 (구조): 번호 문장의 절반 이상이 문장으로 끝맺음(. ! ? …) — 반복 중 한 번이라도 끝맺었으면 끝맺은 것으로 */
function looksLikeSentences(g: ListGroup): boolean {
  const finished = g.rep.filter((head) => g.runs.some((r) => r[head.number - 1] && TERMINAL.test(r[head.number - 1].text))).length;
  return finished * 2 >= g.rep.length;
}

const NONE: NumberedExtraction = { sentences: [], otherLists: 0, held: [], heldReason: null };

/**
 * 자막에서 번호 문장 추출
 * - 목록(반복은 한 묶음)이 하나이고 문장 목록처럼 보이면 그 목록
 * - 여러 목록 중 문장 목록처럼 보이는 것이 하나뿐이면 그 목록 (길이로 고르지 않음 — 더 긴 표현 목록이 있어도)
 * - 그 밖(문장처럼 보이는 목록이 없음 / 둘 이상)은 자동으로 고르지 않고 held로 돌려준다
 */
export function extractNumberedSentences(t: Pick<Transcript, 'segments' | 'rawText'> | null | undefined): NumberedExtraction {
  if (!t) return NONE;
  const runs = runsOf(itemsOf(unitsOf(t)));
  if (!runs.length) return NONE;
  const groups = groupsOf(runs);
  const sentenceGroups = groups.filter(looksLikeSentences);
  if (sentenceGroups.length === 1) return { sentences: sentencesOf(sentenceGroups[0]), otherLists: groups.length - 1, held: [], heldReason: null };
  return { sentences: [], otherLists: 0, held: groups.map(sentencesOf), heldReason: sentenceGroups.length > 1 ? 'multiple_lists' : 'not_sentences' };
}

/** 영상의 현재 자막 (성공한 자막 중 내용이 있는 첫 번째 — 앱의 다른 화면과 같은 기준) */
export function currentTranscriptOf<T extends Pick<Transcript, 'status' | 'segments' | 'rawText'>>(transcripts: T[]): T | undefined {
  return transcripts.find((t) => t.status === 'success' && (t.segments.length > 0 || t.rawText.trim().length > 0));
}
