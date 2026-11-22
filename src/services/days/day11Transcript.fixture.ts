import type { TranscriptSegment } from '@/types/models';

/**
 * Day 영상 구조를 재현한 자체 제작 자막 (실제 영상 자막이 아님 — 문장은 모두 테스트용으로 새로 쓴 가상의 문장)
 *
 * 실제 Day 11에서 확인한 구조만 그대로 따라 했다:
 * - 인사·표현 소개(영어) → 한국어 설명 → "1. … 5." 번호 예문
 * - 같은 번호 목록이 여러 번 반복 (따라 말하기 구간)
 * - 번호 없는 반복 줄 (번호 문장 바로 뒤에 같은 문장을 번호 없이 다시 말함)
 * - 번호 하나에 두 문장 (3번 · 5번)
 * - 번호 문장 뒤에 한국어 설명이 같은 줄에 이어짐
 * - 자막 줄바꿈으로 번호 문장이 두 줄로 나뉨 (두 번째 목록의 4번)
 * - 대소문자·끝 마침표만 다른 반복 (두 번째 목록의 2번: SHORT · 마침표 없음)
 * - "Day 11", "100-day" 같은 문장 속 숫자
 */
export const FIXTURE_NUMBERED = [
  'I could really go for a bowl of hot noodles tonight.',
  'We could go for a short walk after the meeting.',
  "It's so cold in here. I could go for a warm cup of tea.",
  'My brother could go for a quiet weekend at the beach.',
  'I skipped breakfast this morning. I could seriously go for a sandwich.',
];

const [N1, N2, N3, N4, N5] = FIXTURE_NUMBERED;

export const DAY11_TRANSCRIPT_SEGMENTS: TranscriptSegment[] = [
  { startSec: 0, endSec: 5, text: 'Hello everyone. This is Mina, and welcome to Day 11 of our 100-day challenge.' },
  { startSec: 5, endSec: 10, text: "In this lesson, we'll practice one handy expression together." },
  { startSec: 10, endSec: 16, text: 'If you just found this channel, check out the first video to see how it works.' },
  { startSec: 16, endSec: 20, text: "Today's expression is could go for." },
  { startSec: 20, endSec: 30, text: "이 표현은 '~가 당기다, ~하면 좋겠다'라는 느낌으로 한 덩어리로 기억하시면 돼요." },
  { startSec: 30, endSec: 40, text: 'want보다 조금 더 가볍고 부드럽게 말하는 느낌이에요. 설명은 여기까지!' },
  { startSec: 40, endSec: 45, text: "Okay, let's practice some examples." },
  // 첫 번째 목록 (기준)
  { startSec: 45, endSec: 49, text: `1. ${N1}` },
  { startSec: 49, endSec: 53, text: `2. ${N2}` },
  { startSec: 53, endSec: 57, text: `3. ${N3}` },
  { startSec: 57, endSec: 61, text: `4. ${N4}` },
  { startSec: 61, endSec: 66, text: `5. ${N5}` },
  // 두 번째 목록: 대소문자·마침표 차이, 한국어 설명이 뒤따름, 줄바꿈으로 나뉜 문장
  { startSec: 70, endSec: 75, text: `1. ${N1}` },
  { startSec: 75, endSec: 80, text: '2. We could go for a SHORT walk after the meeting' },
  { startSec: 80, endSec: 86, text: `3. ${N3} 여기 너무 추워서 따뜻한 차가 당기네요.` },
  { startSec: 86, endSec: 88, text: '4. My brother could go for' },
  { startSec: 88, endSec: 92, text: 'a quiet weekend at the beach.' },
  { startSec: 92, endSec: 98, text: `5. ${N5}` },
  // 세 번째 목록: 번호 문장 뒤에 번호 없는 반복 줄
  { startSec: 100, endSec: 103, text: `1. ${N1}` },
  { startSec: 103, endSec: 106, text: N1 },
  { startSec: 106, endSec: 109, text: `2. ${N2}` },
  { startSec: 109, endSec: 112, text: N2 },
  { startSec: 112, endSec: 116, text: `3. ${N3}` },
  { startSec: 116, endSec: 120, text: N3 },
  { startSec: 120, endSec: 124, text: `4. ${N4}` },
  { startSec: 124, endSec: 128, text: N4 },
  { startSec: 128, endSec: 133, text: `5. ${N5}` },
  { startSec: 133, endSec: 138, text: N5 },
  { startSec: 140, endSec: 144, text: "Great job, everyone. Here is today's question for you." },
  { startSec: 144, endSec: 149, text: "Leave your answer in the comments, and I'll see you tomorrow. Bye!" },
];
