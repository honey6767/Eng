import { describe, expect, it } from 'vitest';
import type { TranscriptSegment } from '@/types/models';
import { currentTranscriptOf, extractNumberedSentences, isEnglishSentence } from './numberedSentences';
import { DAY11_TRANSCRIPT_SEGMENTS, FIXTURE_NUMBERED } from './day11Transcript.fixture';

const seg = (startSec: number, text: string): TranscriptSegment => ({ startSec, endSec: startSec + 3, text });
const t = (segments: TranscriptSegment[]) => ({ segments, rawText: '' });
const texts = (r: ReturnType<typeof extractNumberedSentences>) => r.sentences.map((s) => `${s.number}. ${s.text}`);

/** 자체 제작 예문 (실제 영상 문장이 아님) — fixture와 같은 문장 */
const FIVE = FIXTURE_NUMBERED;

describe('자막 번호 문장 추출', () => {
  it('Day 11 구조 재현 자막(자체 제작): 3번 반복된 번호 목록·번호 없는 반복 줄·한국어 설명·줄바꿈이 있어도 1~5번 문장 전체를 한 번씩, 번호 그대로', () => {
    // fixture가 실제 Day 11의 구조를 갖췄는지 (번호 줄 15개, 번호 없는 반복 줄, 한국어가 뒤따르는 번호 줄, 두 줄로 나뉜 번호 문장)
    const lines = DAY11_TRANSCRIPT_SEGMENTS.map((x) => x.text);
    expect(lines.filter((x) => /^\d\. /.test(x))).toHaveLength(15);
    expect(lines.filter((x) => FIVE.includes(x))).toHaveLength(5);
    expect(lines.some((x) => /^3\. .*[가-힣]/.test(x))).toBe(true);
    expect(lines).toContain('4. My brother could go for');
    const r = extractNumberedSentences(t(DAY11_TRANSCRIPT_SEGMENTS));
    expect(r.sentences.map((s) => s.number)).toEqual([1, 2, 3, 4, 5]);
    expect(r.sentences.map((s) => s.text)).toEqual(FIVE);
    // 처음 나온 목록의 시각
    expect(r.sentences[0].startSec).toBe(45);
    expect(r.otherLists).toBe(0);
  });

  it('번호 문장 5개 — 설명·인사 같은 번호 없는 문장은 넣지 않는다', () => {
    const r = extractNumberedSentences(
      t([
        seg(0, "Hi guys. Welcome to Day 11 of our 100-day challenge."),
        seg(40, "Today's expression is could use."),
        seg(44, '요거는 그냥 한 덩어리로 기억하시면 돼요.'),
        seg(100, "Let's practice examples."),
        ...FIVE.map((s, i) => seg(105 + i * 4, `${i + 1}. ${s}`)),
        seg(200, 'Well done guys, and here is the question of the day.'),
      ]),
    );
    expect(texts(r)).toEqual(FIVE.map((s, i) => `${i + 1}. ${s}`));
  });

  it('개수는 영상마다 다르다: 3개, 4개, 7개도 그대로 (5개로 고정하지 않음)', () => {
    const three = extractNumberedSentences(t(FIVE.slice(0, 3).map((s, i) => seg(i, `${i + 1}. ${s}`))));
    expect(three.sentences.map((s) => [s.number, s.text])).toEqual(FIVE.slice(0, 3).map((s, i) => [i + 1, s]));
    const four = extractNumberedSentences(t(FIVE.slice(0, 4).map((s, i) => seg(i, `${i + 1}. ${s}`))));
    expect(four.sentences.map((s) => s.number)).toEqual([1, 2, 3, 4]);
    const seven = [...FIVE, 'Honestly, I could go for a long vacation.', 'My team could go for a few more people.'];
    const r7 = extractNumberedSentences(t(seven.map((s, i) => seg(i, `${i + 1}) ${s}`))));
    expect(r7.sentences.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(r7.sentences[6].text).toBe('My team could go for a few more people.');
  });

  it('같은 문장이 반복되면 한 번만 (대소문자·끝 구두점 차이는 같은 문장)', () => {
    const r = extractNumberedSentences(
      t([
        ...FIVE.map((s, i) => seg(i, `${i + 1}. ${s}`)),
        ...FIVE.map((s, i) => seg(50 + i, s)),
        ...FIVE.map((s, i) => seg(100 + i, `${i + 1}. ${s.toUpperCase().replace(/\.$/, '')}`)),
      ]),
    );
    expect(r.sentences).toHaveLength(5);
    expect(r.sentences[0].text).toBe(FIVE[0]);
  });

  it('짧은 문장도 번호 문장이면 빠짐없이 (단어 수로 거르지 않음): 1~3번 · 1~4번 · 1~5번', () => {
    const SHORT = ['Sounds good.', 'That makes sense.', 'No worries!', 'Really?', 'I could go for a nap.'];
    for (const n of [3, 4, 5]) {
      const list = SHORT.slice(0, n);
      const r = extractNumberedSentences(
        t([seg(0, "Today's expression is could go for."), seg(5, '설명은 여기까지예요.'), ...list.map((s, i) => seg(10 + i * 3, `${i + 1}. ${s}`)), ...list.map((s, i) => seg(40 + i * 3, s)), seg(70, 'See you tomorrow!')]),
      );
      expect(texts(r), `1~${n}번`).toEqual(list.map((s, i) => `${i + 1}. ${s}`));
    }
    // 긴 문장과 짧은 문장이 섞인 목록·반복도 그대로
    const mixed = [FIVE[0], 'Sounds good.', FIVE[2], 'That makes sense.'];
    const r = extractNumberedSentences(t([...mixed.map((s, i) => seg(i * 3, `${i + 1}. ${s}`)), ...mixed.map((s, i) => seg(30 + i * 3, `${i + 1}. ${s}`))]));
    expect(texts(r)).toEqual(mixed.map((s, i) => `${i + 1}. ${s}`));
  });

  it('Chunk와의 구분은 목록 구조로: 같은 길이의 표현 목록과 예문 목록이 있으면 끝맺음 있는 예문 목록', () => {
    const r = extractNumberedSentences(
      t([seg(0, '1. Could go for'), seg(2, '2. Could really go for'), seg(4, '3. Could seriously go for'), ...FIVE.slice(0, 3).map((s, i) => seg(10 + i, `${i + 1}. ${s}`))]),
    );
    expect(r.sentences.map((s) => s.text)).toEqual(FIVE.slice(0, 3));
    expect(r.otherLists).toBe(1);
  });

  it('could use · could seriously use 같은 짧은 표현은 번호가 붙어도 핵심 문장이 아니다', () => {
    const r = extractNumberedSentences(t([seg(0, '1. could use'), seg(2, '2. could seriously use'), seg(4, '3. could really use')]));
    expect(r.sentences).toEqual([]);
    // 표현 목록 뒤에 예문 목록이 오면 예문만
    const r2 = extractNumberedSentences(t([seg(0, '1. could use'), seg(2, '2. could seriously use'), ...FIVE.map((s, i) => seg(10 + i, `${i + 1}. ${s}`))]));
    expect(r2.sentences.map((s) => s.text)).toEqual(FIVE);
    expect(r2.sentences.some((s) => /^could (seriously )?use$/i.test(s.text))).toBe(false);
  });

  it('숫자로 시작한다는 이유만으로 뽑지 않는다: 1번부터 이어지지 않거나 혼자 있는 번호, 문장 속 숫자', () => {
    expect(extractNumberedSentences(t([seg(0, '3. I could go for some help with this.'), seg(2, '4. We could go for a bigger table.')])).sentences).toEqual([]);
    expect(extractNumberedSentences(t([seg(0, '1. I could really go for a bowl of hot noodles tonight.'), seg(2, 'That is all for today.')])).sentences).toEqual([]);
    expect(extractNumberedSentences(t([seg(0, 'Welcome to Day 11. I have 2 cats.'), seg(2, '5 minutes later we left the house.')])).sentences).toEqual([]);
    expect(extractNumberedSentences(t([seg(0, '1. 첫 번째 예문입니다'), seg(2, '2. 두 번째 예문입니다')])).sentences).toEqual([]);
  });

  it('번호 하나에 두 문장(마침표 여러 개)이어도 전체를 하나로, 한국어 설명·시간 정보는 섞지 않는다', () => {
    const r = extractNumberedSentences(
      t([
        seg(0, "00:01:05 1. It's so cold in here. I could go for a warm cup of tea. 여기 너무 추워서 차가 당기네."),
        seg(4, '[00:01:09] 2. Wow, the line is so long! I could go for a shorter wait. - 와 줄이 진짜 길다'),
      ]),
    );
    expect(texts(r)).toEqual(["1. It's so cold in here. I could go for a warm cup of tea.", '2. Wow, the line is so long! I could go for a shorter wait.']);
  });

  it('한 줄에 번호 문장이 여러 개 있어도 번호와 문장을 정확히 나눈다', () => {
    const r = extractNumberedSentences(t([seg(0, `1. ${FIVE[0]} 2. ${FIVE[1]} 3. ${FIVE[2]}`)]));
    expect(texts(r)).toEqual(FIVE.slice(0, 3).map((s, i) => `${i + 1}. ${s}`));
  });

  it('자막 줄이 문장 중간에서 끊겨도 번호 하나의 문장으로 이어 붙인다 (다음 번호·한국어 앞에서 멈춤)', () => {
    const r = extractNumberedSentences(
      t([seg(0, '1. I could really go for'), seg(1, 'a bowl of hot noodles tonight.'), seg(3, '2. We could go for a short walk'), seg(4, 'after the meeting.'), seg(6, '좋아요, 다음으로 넘어가 볼게요.')]),
    );
    expect(texts(r)).toEqual(['1. I could really go for a bowl of hot noodles tonight.', '2. We could go for a short walk after the meeting.']);
  });

  it('반복 중 한 번이 잘렸으면 더 온전한 문장을 쓴다', () => {
    const r = extractNumberedSentences(
      t([
        seg(0, '1. I could really go for a bowl of hot noodles tonight.'),
        seg(2, "2. It's so cold in here."),
        seg(10, '1. I could really go for a bowl of hot noodles tonight.'),
        seg(12, "2. It's so cold in here. I could go for a warm cup of tea."),
      ]),
    );
    expect(r.sentences.map((s) => s.text)).toEqual(['I could really go for a bowl of hot noodles tonight.', "It's so cold in here. I could go for a warm cup of tea."]);
  });

  it('[4] 두 목록이 모두 문장처럼 보여 구분하기 어려우면 자동으로 고르지 않고 보류 (길이로 고르지 않음)', () => {
    const r = extractNumberedSentences(
      t([
        seg(0, '1. Thank you so much for watching.'),
        seg(2, '2. Please subscribe to my channel.'),
        ...FIVE.map((s, i) => seg(10 + i, `${i + 1}. ${s}`)),
      ]),
    );
    expect(r.sentences).toEqual([]);
    expect(r.heldReason).toBe('multiple_lists');
    expect(r.held.map((l) => l.map((x) => x.text))).toEqual([['Thank you so much for watching.', 'Please subscribe to my channel.'], FIVE]);
  });

  it('[1] 번호 문장 다음의 번호 없는 영어 지시문은 붙이지 않고, 끊긴 번호 문장은 확인 필요로 표시', () => {
    const r = extractNumberedSentences(
      t([seg(0, '1. I could use a break'), seg(2, 'Now repeat after me.'), seg(4, '2. We could use a hand.'), seg(6, '3. They could use more time.'), seg(8, 'Great, keep going.')]),
    );
    expect(texts(r)).toEqual(['1. I could use a break', '2. We could use a hand.', '3. They could use more time.']);
    expect(r.sentences.every((s) => !/repeat after me|keep going/i.test(s.text))).toBe(true);
    expect(r.sentences.map((s) => !!s.needsReview)).toEqual([true, false, false]);
    // 끝맺음이 하나도 없어 예문인지 표현인지 알 수 없는 목록은 보류 (지시문도 붙이지 않음)
    const r2 = extractNumberedSentences(t([seg(0, '1. I could use a break'), seg(2, 'Now repeat after me.'), seg(4, '2. We could use a hand'), seg(6, 'Great, keep going.')]));
    expect(r2.sentences).toEqual([]);
    expect(r2.heldReason).toBe('not_sentences');
    expect(r2.held[0].map((x) => x.text)).toEqual(['I could use a break', 'We could use a hand']);
  });

  it('[1] 반복 중 한 번이라도 끝맺은 형태가 있으면 확인 필요가 아님', () => {
    const r = extractNumberedSentences(
      t([seg(0, '1. I could use a break'), seg(2, 'Now repeat after me.'), seg(4, '2. We could use a hand.'), seg(10, '1. I could use a break.'), seg(12, '2. We could use a hand.')]),
    );
    expect(r.sentences.map((s) => [s.text, !!s.needsReview])).toEqual([['I could use a break.', false], ['We could use a hand.', false]]);
  });

  it('[2] 줄바꿈으로 나뉜 하나의 문장은 그대로 이어 붙인다 (소문자로 이어짐 · 앞 줄이 쉼표로 끝남)', () => {
    const r = extractNumberedSentences(
      t([seg(0, '1. My brother could go for'), seg(1, 'a quiet weekend at the beach.'), seg(3, '2. Honestly,'), seg(4, 'I could go for a nap.'), seg(6, '3. We could go for a short walk'), seg(7, 'after the meeting.')]),
    );
    expect(texts(r)).toEqual(['1. My brother could go for a quiet weekend at the beach.', '2. Honestly, I could go for a nap.', '3. We could go for a short walk after the meeting.']);
    expect(r.sentences.some((s) => s.needsReview)).toBe(false);
  });

  it('[3] Chunk 목록이 예문 목록보다 길어도 길이만으로 고르지 않는다 — 문장으로 끝맺는 예문 목록', () => {
    const r = extractNumberedSentences(
      t([seg(0, '1. Could use'), seg(2, '2. Could really use'), seg(4, '3. Could seriously use'), seg(10, '1. I could use a nap.'), seg(12, '2. We could use some help.')]),
    );
    expect(texts(r)).toEqual(['1. I could use a nap.', '2. We could use some help.']);
    expect(r.otherLists).toBe(1);
    // 번호가 붙은 Chunk 목록만 있으면 원문 문장으로 확정하지 않음 (보류)
    const only = extractNumberedSentences(t([seg(0, '1. Could use'), seg(2, '2. Could really use'), seg(4, '3. Could seriously use')]));
    expect(only.sentences).toEqual([]);
    expect(only.heldReason).toBe('not_sentences');
  });

  it('[5] 기존 정상 목록은 그대로: 1~3 · 1~4 · 1~5, 반복·번호 없는 반복 줄이 있어도', () => {
    for (const n of [3, 4, 5]) {
      const list = FIVE.slice(0, n);
      const r = extractNumberedSentences(t([...list.map((s, i) => seg(i * 3, `${i + 1}. ${s}`)), ...list.flatMap((s, i) => [seg(40 + i * 6, `${i + 1}. ${s}`), seg(43 + i * 6, s)])]));
      expect(texts(r), `1~${n}번`).toEqual(list.map((s, i) => `${i + 1}. ${s}`));
      expect(r.held).toEqual([]);
      expect(r.sentences.some((s) => s.needsReview)).toBe(false);
    }
  });

  it('구간 없는 붙여넣기 자막(원문 줄)도 읽는다', () => {
    const r = extractNumberedSentences({ segments: [], rawText: FIVE.map((s, i) => `${i + 1}. ${s}`).join('\n') });
    expect(r.sentences).toHaveLength(5);
    expect(r.sentences[0].startSec).toBeNull();
  });

  it('번호 목록이 없으면 빈 결과 (지어내지 않음)', () => {
    expect(extractNumberedSentences(t([seg(0, 'I could really go for a bowl of hot noodles tonight.')])).sentences).toEqual([]);
    expect(extractNumberedSentences(null).sentences).toEqual([]);
  });

  it('영어 문장 판별 / 현재 자막 선택', () => {
    expect(isEnglishSentence('could use')).toBe(false);
    expect(isEnglishSentence('Sounds good.')).toBe(true);
    expect(isEnglishSentence('Really?')).toBe(true);
    expect(isEnglishSentence('see you soon.')).toBe(true);
    expect(isEnglishSentence('We could go for a walk.')).toBe(true);
    expect(isEnglishSentence('추워 보여 It looks cold')).toBe(false);
    const ok = { status: 'success' as const, segments: [seg(0, 'x')], rawText: '' };
    expect(currentTranscriptOf([{ status: 'failed' as const, segments: [], rawText: '' }, ok])).toBe(ok);
  });
});
