import type { AiMemoEnRequest, AiKoPracticeRequest, AiBmExamplesRequest, AiContentRequest, AiDayPackRequest, AiDialogueRequest, AiPackRequest, AiSentCheckRequest, AiAskRequest, AiGameRequest, AiGameCheckRequest, AiChatRequest, AiNotesDialogueRequest, AiSituDialogueRequest, AiSituCheckRequest, AiDrillSetRequest, AiDrillCheckRequest, AiChatDialogueRequest } from '../../src/types/aiApi.ts';
import type { GeminiClient, GeminiGetResult } from './gemini.ts';

const MOCK_CHUNKS = ['could use', 'a little break', 'right now', 'sounds like', 'a good idea', 'figure out', 'get back to', 'running late', 'catch up', 'no big deal', 'make it'];

/** 가짜 문장·Chunk: 자막에서 "1. …" 처럼 번호 붙은 영어 문장(Day) 또는 영어 문장 몇 개(일반)를 고르고, 아는 표현을 Chunk로 */
export function mockContentResult(r: AiContentRequest) {
  const lines = r.transcript.split('\n').map((l) => {
    const m = /^(\d+):(\d{2})\s+(.*)$/.exec(l.trim());
    return m ? { t: Number(m[1]) * 60 + Number(m[2]), text: m[3] } : { t: -1, text: l.trim() };
  });
  const picked: { number: number; t: number; text: string }[] = [];
  for (const l of lines) {
    const n = /^(\d+)[.)]\s+(.+)$/.exec(l.text);
    if (r.seriesKind === 'day' && n) picked.push({ number: Number(n[1]), t: l.t, text: n[2] });
    if (r.seriesKind === 'general' && /[A-Za-z]{3,}.*[A-Za-z]{3,}/.test(l.text) && MOCK_CHUNKS.some((c) => l.text.toLowerCase().includes(c))) picked.push({ number: picked.length + 1, t: l.t, text: l.text });
  }
  // Day 영상인데 번호 붙은 줄이 없으면(가짜 자막 등) 아는 표현이 든 줄을 순서대로
  if (r.seriesKind === 'day' && picked.length === 0)
    for (const l of lines) if (MOCK_CHUNKS.some((c) => l.text.toLowerCase().includes(c))) picked.push({ number: picked.length + 1, t: l.t, text: l.text });
  return {
    sentences: picked.map((p) => ({
      number: p.number,
      text: p.text,
      meaningKo: `(뜻) ${p.text}`,
      timestampSec: p.t,
      chunks: MOCK_CHUNKS.filter((c) => p.text.toLowerCase().includes(c)).map((c) => ({
        text: c, meaningKo: `${c}의 뜻`, meaningInSentence: `이 문장에서 ${c}`, nuance: '부드럽고 자연스러운 말투', usage: '친구·동료와 일상 대화', comparison: '비슷한 표현보다 가볍게 들림',
        examples: [{ en: `I really ${c} today.`, ko: `오늘은 정말 ${c}.` }, { en: `Do you ${c}?`, ko: `${c} 할래?` }],
      })),
    })),
    notes: '',
  };
}

/** 가짜 Day 번호 문장 (영상에서 찾았다고 가정) — 'mockNoNum…'은 번호 문장 없음 */
export function mockDaySentencesResult(videoId: string, durationSec: number) {
  if (videoId.startsWith('mockNoNum')) return { sentences: [], notes: '번호를 붙여 가르친 문장이 없어요.' };
  const texts = ['I could use a little break right now.', 'Sounds like a good idea.', "Let's figure out what to do.", "I'm running late, sorry!", 'No big deal, take your time.'];
  return {
    sentences: texts.map((text, i) => ({ number: i + 1, text, meaningKo: `(뜻) ${text}`, timestampSec: Math.min(durationSec, 30 + i * 20) })),
    notes: '',
  };
}

/** 가짜 기본형 규칙: 'look super tired' → 기본 Chunk 'look tired' (정도만 강조하는 말 제거) + 바꿔 쓰기 틀 */
function mockBaseExtras(sentence: string) {
  const m = /\b(look|looks|feel|feels|seem|seems|sound|sounds)\s+(super|really|so|very)\s+([a-z]+)/i.exec(sentence);
  if (!m) return [];
    const base = `${m[1]} ${m[3]}`;
  return [{
    text: base, parts: [m[1], m[3]], surface: m[0], pattern: `${m[1]} + 형용사`, slotNote: '형용사 자리: 겉으로 보이는 상태',
    swapExamples: [
      { en: `${m[1]} happy`, ko: '행복해 보이다', note: '' },
      { en: `${m[1]} busy`, ko: '바빠 보이다', note: '' },
      { en: `${m[1]}s sad`, ko: '(고정 부분이 달라 패턴에 안 맞는 예 — 앱이 빼야 함)', note: '' },
      { en: `${m[1]} familiar`, ko: '', note: '' },
    ],
    meaningKo: `${base}의 뜻`, meaningInSentence: `이 문장에서 ${base}`, nuance: '상태를 보고 느낀 그대로 말함', usage: '상대 모습을 보고 말할 때', comparison: '강조 말을 넣으면 정도가 커짐',
    examples: [{ en: `You ${base} today.`, ko: '오늘 그래 보여.' }],
  }];
}

/** parts가 순서대로(사이 단어 2개까지) 문장에 있으면 그 실제 형태 */
function findForm(sentence: string, parts: string[]): string | null {
  const words = sentence.split(/\s+/);
  const clean = (w: string) => w.toLowerCase().replace(/[^a-z']/g, '');
  for (let i = 0; i < words.length; i++) {
    if (clean(words[i]) !== parts[0]) continue;
    let j = i;
    let ok = true;
    for (const p of parts.slice(1)) {
      let k = j + 1;
      while (k < words.length && k - j <= 3 && clean(words[k]) !== p) k++;
      if (k >= words.length || k - j > 3) {
        ok = false;
        break;
      }
      j = k;
    }
    if (ok) return words.slice(i, j + 1).join(' ').replace(/[.,!?]+$/, '');
  }
  return null;
}

/** 가짜 공통 Chunk + Day 대화문: 문장들에 가장 많이 나오는 아는 표현(사이 부사 허용)을 공통 Chunk로, 원문 문장을 그대로 쓴 줄 + 연결 문장 */
function mockDayPack(sentences: { number: number; text: string }[], dayLabel: string, transcript = '') {
  const counts = MOCK_CHUNKS.map((c) => ({ c, parts: c.split(' '), hits: sentences.filter((s) => findForm(s.text, c.split(' '))) }));
  const best = counts.filter((x) => x.hits.length > 0).sort((a, b) => b.hits.length - a.hits.length)[0];
  const core = best
    ? [{ text: best.c, parts: best.parts, meaningKo: `${best.c}의 뜻`, nuance: '부드럽게 바람을 말하는 느낌', usage: '지칠 때·도움이 필요할 때', comparison: 'need보다 덜 직접적', examples: [{ en: `I ${best.c} a hand.`, ko: '도움이 좀 필요해.' }, { en: `You ${best.c} some sleep.`, ko: '너 좀 자야겠다.' }], sentenceNumbers: best.hits.map((s) => s.number), taughtEvidence: transcript.split('\n').find((l) => /expression is|오늘 배울 표현/i.test(l))?.replace(/^\d+:\d{2}\s*/, '') ?? '' }]
    : [];
  // 추가 덩어리 표현: 핵심 Chunk가 아닌 아는 표현 (활용형 제외)
  const extraChunks = sentences.flatMap((s) =>
    [
      ...MOCK_CHUNKS.filter((c) => c !== best?.c && s.text.toLowerCase().includes(c) && !(best && findForm(c, best.parts))).map((c) => ({
        sentenceNumber: s.number, text: c, parts: [c], surface: c, pattern: '', slotNote: '', swapExamples: [] as { en: string; ko: string; note: string }[], meaningKo: `${c}의 뜻`, meaningInSentence: `이 문장에서 ${c}`, nuance: '자연스러운 구어', usage: '일상 대화', comparison: '비슷한 표현보다 가벼움',
        examples: [{ en: `Let's ${c}.`, ko: `${c} 하자.` }],
      })),
      ...mockBaseExtras(s.text).map((x) => ({ sentenceNumber: s.number, ...x })),
    ],
  );
  const lines: { speaker: 'A' | 'B'; en: string; ko: string; sourceSentenceNumber: number; chunkTexts: string[] }[] = [];
  sentences.forEach((s, i) => {
    lines.push({ speaker: i % 2 === 0 ? 'A' : 'B', en: s.text, ko: `(번역) ${s.text}`, sourceSentenceNumber: s.number, chunkTexts: core.length && findForm(s.text, core[0].parts) ? [core[0].text] : [] });
    if (i === 0) lines.push({ speaker: 'B', en: 'Same here, honestly.', ko: '나도 그래, 솔직히.', sourceSentenceNumber: 0, chunkTexts: [] });
    if (i === 1) lines.push({ speaker: 'A', en: 'I know what you mean.', ko: '무슨 말인지 알아.', sourceSentenceNumber: 0, chunkTexts: [] });
  });
  // 실제 대화문처럼 8줄 이상 (✨ 상한은 줄 수의 40%)
  lines.push({ speaker: lines.length % 2 === 0 ? 'A' : 'B', en: "Let's figure it out after lunch.", ko: '점심 먹고 해결해 보자.', sourceSentenceNumber: 0, chunkTexts: [] });
  lines.push({ speaker: lines.length % 2 === 0 ? 'A' : 'B', en: 'Sure, no big deal.', ko: '그래, 별일 아니야.', sourceSentenceNumber: 0, chunkTexts: [] });
  const usedAs = core.length ? [...new Set(sentences.map((s) => findForm(s.text, core[0].parts)).filter((x): x is string => !!x))] : [];
  return {
    coreChunks: core,
    extraChunks,
    dialogue: {
      title: `${dayLabel} 카페에서`,
      situation: '퇴근 후 지친 두 동료가 카페에서 이야기합니다.',
      lines,
      chunkNotes: core.map((c) => ({ text: c.text, kind: 'core', usedAs, meaningInContext: `여기서는 ${c.meaningKo}`, nuance: '편한 사이의 말투', whyUsed: '피곤함을 부드럽게 말하려고', example: { en: `I ${c.text} a break.`, ko: '좀 쉬고 싶다.' } })),
      usefulPhrases: mockUsefulPhrases(lines.map((l) => l.en), core.map((c) => c.text)),
    },
    notes: '',
  };
}

export function mockPackResult(r: AiPackRequest) {
  const c = mockContentResult({ ...r, task: 'content' });
  const day = mockDayPack(c.sentences, r.dayNumber ? `Day ${r.dayNumber}` : '영상', r.transcript);
  // 문장별 chunks = 추가 덩어리 표현 (핵심 Chunk·활용형 제외) — 실제 Gemini처럼 가끔 활용형을 섞어 앱의 걸러내기도 확인
  const sentences = c.sentences.map((s) => ({ ...s, chunks: [...s.chunks.map((k) => ({ ...k, parts: [k.text], surface: k.text, pattern: '', slotNote: '', swapExamples: [] as { en: string; ko: string; note: string }[] })), ...mockBaseExtras(s.text)] }));
  const { extraChunks: _e, ...rest } = day;
  void _e;
  return { sentences, ...rest, notes: '' };
}

export function mockDayPackResult(r: AiDayPackRequest) {
  const out = mockDayPack(r.sentences, r.dayNumber ? `Day ${r.dayNumber}` : '영상', r.transcript ?? '');
  // 시험용: 첫 생성(variant 없음)에서 규칙을 어기는 결과 — mockDrop: 3번째 문장부터 대화에서 빠뜨림, mockAlter: 3번째 문장 원문을 바꿔 씀
  if (!r.variant && r.videoId.startsWith('mockDrop')) out.dialogue.lines = out.dialogue.lines.filter((l) => l.sourceSentenceNumber === 0 || l.sourceSentenceNumber <= 2);
  if (!r.variant && r.videoId.startsWith('mockAlter'))
    out.dialogue.lines = out.dialogue.lines.map((l) => (l.sourceSentenceNumber === 3 ? { ...l, en: l.en.replace(/\b(could|really|use|sounds|plan)\b/i, 'might') } : l));
  return out;
}

/** 가짜 ✨ 유용한 회화 표현: 알려진 회화 표현이 대화문에 있으면 (핵심 Chunk 제외), 일부러 문제 있는 항목도 섞어 앱의 걸러내기를 확인 */
const MOCK_USEFUL: { base: string; forms: string[]; category: string; meaningKo: string; pattern?: string; slotNote?: string; swapExamples?: { en: string; ko: string; note: string }[] }[] = [
  { base: 'I know what you mean', forms: ['I know what you mean'], category: 'reaction', meaningKo: '무슨 말인지 알아' },
  { base: 'Same here', forms: ['Same here'], category: 'reaction', meaningKo: '나도 그래' },
  { base: 'take someone up on something', forms: ['take you up on'], category: 'phrasal', meaningKo: '(제안을) 받아들이다' },
  { base: 'figure out', forms: ['figure it out', 'figure out'], category: 'phrasal', meaningKo: '알아내다, 해결하다' },
  { base: "I'm so ready for", forms: ["I'm so ready for"], category: 'pattern', meaningKo: '~할 준비가 완전히 됐어', pattern: "I'm so ready for + 명사", slotNote: '명사 자리: 기다리던 것', swapExamples: [{ en: "I'm so ready for the weekend", ko: '주말이 너무 기다려져', note: '' }, { en: "I'm so ready for", ko: '(패턴에 안 맞는 예)', note: '' }] },
  { base: 'no big deal', forms: ['no big deal', 'No big deal'], category: 'idiom', meaningKo: '별일 아니야' },
];
/** 북마크 상황 예문 — 고른 표현을 넣은 예문 2개씩 */
export function mockBmExamples(r: AiBmExamplesRequest) {
  return {
    items: r.items.map((x) => ({
      ref: x.ref,
      chunks: ((x.hints ?? []).filter((h) => x.text.toLowerCase().includes(h.toLowerCase().split(' ').at(-1)!)).concat(x.text.split(' ').slice(0, 3).join(' ')).slice(0, 2)).map((t) => ({ text: t, meaningKo: `${t}의 뜻`, tip: '편하게 말할 때' })),
      examples: [
        { situationKo: '회사에서 동료에게', en: `At work, I said "${x.text}" to my coworker.`, ko: '회사에서 동료에게 그렇게 말했어.' },
        { situationKo: '친구와 주말 약속을 잡으며', en: `My friend told me, "${x.text}."`, ko: '친구가 나한테 그렇게 말했어.' },
        { situationKo: '가게에서 점원에게', en: `I told the clerk, "${x.text}."`, ko: '점원에게 그렇게 말했어.' },
      ],
    })),
  };
}

/** 내 문장 봐 주기 — 'i '로 시작하면 대문자로 고쳐 주고, 표현이 들어 있으면 usesExpression */
export function mockSentCheck(r: AiSentCheckRequest) {
  const fixed = r.sentence.replace(/^i /, 'I ');
  const uses = r.sentence.toLowerCase().includes(r.expression.toLowerCase().split(' ')[0] ?? '');
  return { natural: fixed === r.sentence, usesExpression: uses, corrected: fixed, feedbackKo: fixed === r.sentence ? '자연스러워요. 표현을 잘 살렸어요.' : '문장 첫 글자 I는 대문자로 써요.' };
}

/** 문장 질문 — 질문 속 영어(4글자 이상 단어가 든 부분)를 내 문장으로 보고, 'gonna'가 있으면 ok, 'i '로 시작하면 awkward */
export function mockAsk(r: AiAskRequest) {
  const mine = (r.question.match(/[A-Za-z][A-Za-z' ,.?!-]{3,}[A-Za-z.?!]/)?.[0] ?? '').trim();
  const verdict = !mine ? 'ok' : /^i /.test(mine) ? 'awkward' : /gonna/i.test(mine) ? 'ok' : 'common';
  return {
    answerKo: mine ? `'${mine}'도 쓸 수 있어요. 원래 문장 '${r.sentenceEn}'과 뜻은 비슷해요.` : `'${r.sentenceEn}'은 친구 사이에 자주 쓰는 편한 말이에요.`,
    mine: { en: mine, verdict, noteKo: mine ? (verdict === 'awkward' ? '문장 첫 글자 I는 대문자로 써요.' : '조금 더 가벼운 느낌이에요.') : '' },
    alternatives: [
      { en: 'I could go for a coffee.', ko: '커피 한잔하고 싶다.', noteKo: '가볍게 원할 때' },
      { en: r.sentenceEn, ko: '원래 문장 (앱이 빼야 함)', noteKo: '' },
    ],
  };
}

/** 복습 게임 재료 — 상황은 뜻으로, 미션은 핵심 표현 + 바꾼 말, 첫마디는 고정 문장. 핵심 표현이 없으면 첫 세 단어 */
export function mockGame(r: AiGameRequest) {
  const chunkOf = (x: AiGameRequest['items'][number]) => x.chunk || x.en.split(/\s+/).slice(0, 3).join(' ');
  const focus = r.items.find((x) => x.ref === r.focusRef)!;
  const fc = chunkOf(focus).replace(/\s*~\s*$/, '');
  const tails = [['볼링 치러 가기', 'bowling tonight'], ['점심 먹고 산책하기', 'a walk after lunch'], ['이번 주말에 피자 먹기', 'pizza this weekend']];
  return {
    items: r.items.map((x) => ({ ref: x.ref, chunk: chunkOf(x), situation_kr: `[상황] ${x.ko || x.en.length + '글자 문장'}을 말하고 싶을 때` })),
    slot_missions: { ref: focus.ref, chunk: chunkOf(focus), missions: tails.map(([ko, en]) => ({ ko: `${ko} — 핵심 표현으로 말해 보세요`, answer_en: `${fc} ${en}?` })) },
    ai_opener: { en: "Hey! It's been a crazy week. What are you up to these days?", ko: '야! 정신없는 한 주였어. 요즘 뭐 하고 지내?', target_chunks: r.items.filter((x) => r.bossRefs.includes(x.ref)).map(chunkOf) },
  };
}

const firstWord = (c: string) => c.toLowerCase().replace(/[~.?!,]/g, ' ').split(/\s+/).find((w) => w.length >= 2) ?? '';

/** 게임 채점 — 핵심 표현의 첫 단어가 답에 있으면 맞음 */
/** 가짜 오늘의 수다 — 표현의 첫 단어가 들어 있으면 쓴 것으로 · 마지막 차례면 마무리 인사 */
export function mockChat(r: AiChatRequest) {
  const msg = r.message.toLowerCase();
  const used = r.chunks.filter((c) => {
    const w = c.toLowerCase().replace(/[~.?!]/g, ' ').trim().split(/\s+/)[0];
    return !!w && msg.includes(w);
  });
  const last = r.turn >= r.maxTurns;
  return {
    reply_en: last ? '[친구] That sounds like a great day. Talk to you tomorrow!' : `[친구] Oh nice! Tell me more — what else happened today? (${r.turn})`,
    reply_ko: last ? '좋은 하루였네. 내일 또 얘기하자!' : '오 좋다! 더 얘기해 줘 — 오늘 또 무슨 일 있었어?',
    used_chunks: used,
    natural: used.length ? 'great' : 'ok',
    corrected: used.length ? '' : r.message.trim(),
    tip_ko: used.length ? '오늘 표현을 자연스럽게 썼어요!' : '오늘의 표현을 하나 넣어 보세요.',
  };
}

/** 표현 기본형 → 대사에 넣을 글자 (~·대안 표기 정리) */
const cleanChunk = (t: string) => t.split(/\s+\/\s+/)[0].replace(/\s*~\s*/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.?!,]+$/, '');

/** 가짜 표현 모음 → 대화문 — 메모의 '- 표현 (뜻)' 줄에서 표현을 골라 한 줄씩 넣는다 */
export function mockNotesDialogue(r: AiNotesDialogueRequest) {
  const picked: { text: string; meaningKo: string }[] = [];
  for (const raw of r.notes.split('\n')) {
    const m = raw.match(/^\s*[-•*]\s*([A-Za-z][^()（]*?)\s*[(（]([^)）]*)[)）]\s*$/);
    if (!m) continue;
    const text = m[1].trim();
    if (text.split(/\s+/).length > 8 || picked.some((p) => p.text.toLowerCase() === text.toLowerCase())) continue;
    picked.push({ text, meaningKo: m[2].trim() });
    if (picked.length >= 6) break;
  }
  const chunks = picked.map((p) => ({ ...p, nuance: `${p.text}의 뉘앙스`, example: { en: `[예문] ${cleanChunk(p.text)}.`, ko: '[예문]' } }));
  const lines = [
    { speaker: 'A', en: 'Hey, what are you up to tonight?', ko: '야, 오늘 밤에 뭐 해?', chunks: [] as { text: string; usedAs: string }[] },
    ...picked.map((p, i) => ({ speaker: i % 2 ? 'A' : 'B', en: `Well, ${cleanChunk(p.text)}, you know?`, ko: `음, ${p.meaningKo}, 알잖아?`, chunks: [{ text: p.text, usedAs: cleanChunk(p.text) }] })),
    { speaker: picked.length % 2 ? 'A' : 'B', en: 'Sounds good. See you later!', ko: '좋아. 나중에 봐!', chunks: [] },
  ];
  return { title: '[가짜] 표현 모음 대화', situation: r.situationHint || '퇴근 후 친구와의 대화', chunks, lines, notes: `표현 ${picked.length}개를 넣었어요.` };
}

/** 가짜 메모 → 영어: 아는 말은 고정 답, 모르는 말은 '[가짜] …' 한 문장 */
const MEMO_EN: Record<string, string> = {
  '오늘은 여기까지 하자': "Let's call it a day.",
  '나 완전 녹초야': "I'm totally wiped out.",
  '그거 진짜 기대돼': "I'm really looking forward to it.",
};
export function mockMemoEn(r: AiMemoEnRequest) {
  return {
    items: r.memos.map((ko, i) => {
      const key = ko.replace(/[.!?。\s]+$/u, '').trim();
      const en = MEMO_EN[key] ?? `[Mock] This is memo number ${i + 1}.`;
      return { ko, en, noteKo: MEMO_EN[key] ? '원어민이 자주 쓰는 표현이에요.' : '[가짜] 테스트용 번역' };
    }),
  };
}

/** 가짜 연습 문장: 고른 Chunk(없으면 기본 표현)로 한국어·영어 3개 — round마다 다른 문장 */
export function mockKoPractice(r: AiKoPracticeRequest) {
  const base = r.chunks[0]?.en ?? 'look forward to';
  return {
    items: Array.from({ length: r.count }, (_, i) => ({
      ko: `[연습 ${r.round}-${i + 1}] ${r.chunks[i % Math.max(1, r.chunks.length)]?.ko || '기대된다'} 상황의 한국어 말.`,
      en: `[Mock ${r.round}-${i + 1}] I'm using ${r.chunks[i % Math.max(1, r.chunks.length)]?.en ?? base} here.`,
      chunk: r.chunks[i % Math.max(1, r.chunks.length)]?.en ?? base,
    })),
  };
}

/** 가짜 수다 → 원어민 대화문 — 학습자 말을 B 줄로, 고정 Chunk 3개를 넣는다 */
export function mockChatDialogue(r: AiChatDialogueRequest) {
  const mine = r.messages.filter((m) => m.role === 'me').map((m) => m.text.replace(/\[[^\]]*\]/g, '').trim());
  const chunks = [
    { text: 'call it a day', meaningKo: '그만 마무리하다', nuance: '하던 일을 오늘은 여기까지 할 때', example: { en: "Let's call it a day.", ko: '오늘은 여기까지 하자.' } },
    { text: 'be up for ~', meaningKo: '~할 마음이 있다', nuance: '제안에 응할 때 가볍게', example: { en: "I'm up for pizza.", ko: '피자 좋아.' } },
    { text: 'end up ~ing', meaningKo: '결국 ~하게 되다', nuance: '계획과 다르게 흘러간 결과', example: { en: 'I ended up staying home.', ko: '결국 집에 있었어.' } },
  ];
  const lines = [
    { speaker: 'A', en: r.topic.en || 'Hey, how was your day?', ko: `[친구] ${r.topic.ko}`, chunks: [] as { text: string; usedAs: string }[] },
    { speaker: 'B', en: `Honestly, I was ready to call it a day. ${mine[0] ?? ''}`.trim(), ko: '솔직히 오늘은 그만 마무리하고 싶었어.', chunks: [{ text: 'call it a day', usedAs: 'call it a day' }] },
    { speaker: 'A', en: 'Ha, I feel you. Are you up for a walk later?', ko: '하하, 알지. 이따 산책 갈래?', chunks: [{ text: 'be up for ~', usedAs: 'up for a walk' }] },
    { speaker: 'B', en: `Maybe! Last time I ended up sleeping on the couch. ${mine[1] ?? ''}`.trim(), ko: '아마도! 지난번엔 결국 소파에서 잠들었거든.', chunks: [{ text: 'end up ~ing', usedAs: 'ended up sleeping' }] },
    { speaker: 'A', en: 'Haha, that happens to everyone.', ko: '하하, 다들 그래.', chunks: [] },
    { speaker: 'B', en: `${mine[2] ?? 'Okay, let us go together.'}`, ko: '[나] 마지막 말', chunks: [] },
  ];
  return { title: '[가짜] 수다 대화문', situation: `[가짜] ${r.topic.ko}`, chunks, lines, notes: '[가짜] 학습자 말을 자연스럽게 다듬었어요.' };
}

/** 가짜 다른 상황 대화 — 3번째 줄(0부터 2)이 빈칸 */
export function mockSituDialogue(r: AiSituDialogueRequest) {
  const c = cleanChunk(r.chunk);
  const place = r.avoid.length ? `상황 ${r.avoid.length + 1}` : '이삿날 친구 집';
  return {
    situationKo: `[가짜] ${place}에서 나누는 대화`,
    lines: [
      { speaker: 'A', en: 'Wow, you finally moved in!', ko: '와, 드디어 이사했구나!' },
      { speaker: 'B', en: 'Yeah, but the boxes are everywhere.', ko: '응, 근데 상자가 사방에 있어.' },
      { speaker: 'A', en: `Honestly, ${c} this weekend.`, ko: `솔직히 이번 주말엔 (${r.meaningKo || '그 표현'}).` },
      { speaker: 'B', en: 'Haha, I totally get it.', ko: '하하, 완전 이해해.' },
    ],
    blankIndex: 2,
    hintKo: `솔직히 이번 주말엔 (${r.meaningKo || '그 표현'})`,
  };
}

/** 가짜 첨삭 — 표현의 첫 단어가 있으면 씀, 첫 글자가 소문자면 고침 */
export function mockSituCheck(r: AiSituCheckRequest) {
  const used = r.answer.toLowerCase().includes(firstWord(r.chunk));
  const a = r.answer.trim();
  const lower = /^[a-z]/.test(a);
  const corrected = lower ? a[0].toUpperCase() + a.slice(1) : a;
  const fixes = lower ? [{ wrong: a.split(/\s+/)[0], right: corrected.split(/\s+/)[0], whyKo: '문장 첫 글자는 대문자로 써요.' }] : [];
  return { verdict: used ? (lower ? 'ok' : 'great') : 'wrong', usedChunk: used, corrected, fixes, better: r.modelAnswer, commentKo: used ? '표현을 상황에 맞게 잘 썼어요.' : `'${r.chunk}'을 넣어 말해 보세요.` };
}

/** 가짜 마무리 훈련 미션 — 턴마다 친구 말·힌트·모범 답 (태그를 그대로 보여 줌) */
export function mockDrillSet(r: AiDrillSetRequest) {
  return {
    topicKo: '[가짜] 퇴근 후 계획 이야기',
    turns: r.turns.map((t, i) => {
      const c = cleanChunk(t.chunk);
      const conn = (t.connector ?? '').split('/')[0];
      if (t.role === 'connect') return { friendEn: `[친구] So what's your plan for tonight? (${i + 1})`, friendKo: '그래서 오늘 밤 계획은 뭐야?', hintKo: `[${t.structure} + ${t.connector}] 힌트 ${i + 1}`, modelEn: `I'll ${c} ${conn} I don't have time on weekends.` };
      if (t.role === 'ask') return { friendEn: `[친구] I'm thinking of trying something new. (${i + 1})`, friendKo: '뭔가 새로운 걸 해 볼까 해.', hintKo: `[${t.tense} · ${t.form}] 친구에게 물어보기 ${i + 1}`, modelEn: `${t.form === 'wh' ? 'When' : 'Do'} you ${c}?` };
      return { friendEn: `[친구] How was your day? (${i + 1})`, friendKo: '오늘 어땠어?', hintKo: `[${t.tense} · ${t.form}] 대답하기 ${i + 1}`, modelEn: `I ${t.form === 'negative' ? "didn't " : ''}${c}.` };
    }),
  };
}

/** 가짜 마무리 채점 — 표현 첫 단어가 있으면 씀 · 질문 턴은 ?, 연결 턴은 연결고리 */
export function mockDrillCheck(r: AiDrillCheckRequest) {
  return {
    results: r.turns.map((t) => {
      const a = t.answer.trim();
      const low = a.toLowerCase();
      const used = !!a && low.includes(firstWord(t.chunk));
      const mission = t.role === 'ask' ? a.endsWith('?') : t.role === 'connect' ? (t.connector ?? '').split('/').some((w) => new RegExp(`\\b${w.trim()}\\b`).test(low)) : !!a;
      const fixed = a ? a[0].toUpperCase() + a.slice(1) : `[모범] ${t.chunk}`;
      return { usedChunk: used, missionOk: mission, natural: used && mission ? 'great' : a ? 'ok' : 'awkward', corrected: fixed, native: `[원어민] ${fixed}`, noteKo: used ? '표현을 잘 살렸어요.' : `'${t.chunk}'를 넣어 보세요.` };
    }),
    summaryKo: '[가짜] 오늘 표현을 여러 형태로 잘 바꿔 썼어요!',
  };
}

export function mockGameCheck(r: AiGameCheckRequest) {
  if (r.mode === 'slot') {
    const w = firstWord(r.chunk);
    return { results: r.answers.map((a) => {
      const ok = a.answer.trim().length >= 3 && a.answer.toLowerCase().includes(w);
      return { ok, corrected: a.answer.trim() || `${r.chunk} (모범 답)`, noteKo: ok ? '핵심 표현을 잘 살렸어요.' : `핵심 표현 '${r.chunk}'을 넣어 보세요.` };
    }) };
  }
  const used = r.chunks.filter((c) => r.answer.toLowerCase().includes(firstWord(c)));
  return { pass: used.length >= 1, used_chunks: used, natural: used.length ? 'great' : 'awkward', corrected: r.answer.replace(/^i /, 'I '), feedbackKo: used.length ? '표현을 자연스럽게 썼어요!' : '오늘 배운 표현을 넣어 대답해 보세요.', reply_en: used.length ? 'Haha, that sounds awesome!' : 'Oh really? Tell me more.' };
}

export function mockUsefulPhrases(lines: string[], exclude: string[]) {
  const text = lines.join('\n').toLowerCase();
  const out = MOCK_USEFUL.filter((p) => p.forms.some((f) => text.includes(f.toLowerCase())) && !exclude.some((x) => p.base.toLowerCase().includes(x.toLowerCase())))
    .map((p) => ({ base: p.base, usedAs: p.forms.filter((f) => text.includes(f.toLowerCase())), category: p.category, meaningKo: p.meaningKo, nuance: `${p.base}의 이 대화 속 뉘앙스`, usage: '친구와의 일상 대화', pattern: p.pattern ?? '', slotNote: p.slotNote ?? '', swapExamples: p.swapExamples ?? [] }));
  // 대화문에 없는 표현 · 핵심 Chunk와 같은 표현 · 한 단어 — 앱이 빼야 함
  out.push({ base: 'hit the road', usedAs: ['hit the road'], category: 'idiom', meaningKo: '출발하다', nuance: '', usage: '', pattern: '', slotNote: '', swapExamples: [] });
  if (exclude[0]) out.push({ base: exclude[0], usedAs: [exclude[0]], category: 'chunk', meaningKo: '핵심과 중복', nuance: '', usage: '', pattern: '', slotNote: '', swapExamples: [] });
  out.push({ base: 'honestly', usedAs: ['honestly'], category: 'chunk', meaningKo: '솔직히', nuance: '', usage: '', pattern: '', slotNote: '', swapExamples: [] });
  return out;
}

/** 가짜 통합 대화문: Chunk마다 한 줄씩, 마지막 하나는 쓰지 않음(unusedRefs 확인용) */
export function mockDialogueResult(r: AiDialogueRequest) {
  const used = r.chunks.slice(0, Math.max(2, r.chunks.length - 1));
  const lines = used.map((c, i) => ({ speaker: i % 2 === 0 ? 'A' : 'B', en: `Well, ${c.text} is exactly what I mean.`, ko: `음, 그게 바로 '${c.meaningKo}'라는 뜻이야.`, chunkRefs: [c.ref] }));
  lines.push({ speaker: lines.length % 2 === 0 ? 'A' : 'B', en: 'Sounds good to me. I know what you mean.', ko: '나도 좋아. 무슨 말인지 알아.', chunkRefs: [] });
  return {
    title: '퇴근 후 카페에서',
    situation: '퇴근한 두 친구가 카페에서 오늘 있었던 일을 이야기합니다.',
    lines,
    chunkNotes: used.map((c) => ({ ref: c.ref, usedAs: c.text, meaningInContext: `여기서는 ${c.meaningKo}`, nuance: '편한 사이의 말투', whyUsed: '상대의 말에 자연스럽게 이어 가려고', example: { en: `${c.text} again.`, ko: `다시 ${c.meaningKo}.` } })),
    unusedRefs: r.chunks.slice(used.length).map((c) => c.ref),
    usefulPhrases: mockUsefulPhrases(lines.map((l) => l.en), r.chunks.map((c) => c.text)),
    notes: '',
  };
}

/**
 * 테스트·개발용 가짜 Gemini (실제 Google 호출 없음). AI_GEMINI_MOCK=1일 때 개발 서버가 쓴다.
 * 영상 ID로 결과를 고른다:
 * - 'mockQuota…' → 생성 시 429 (무료 한도)
 * - 'mockBad…'   → 생성 시 400 (거부)
 * - 'mockFail…'  → 처리 후 failed
 * - 'mockExhaus…' → 접수 후 작업이 한도 초과(RESOURCE_EXHAUSTED)로 실패 (자막·문장 작업 모두)
 * - 'mockOver…'  → 영상 길이를 넘는 타임스탬프가 섞인 결과 (경고, 자동 적용)
 * - 'mockLow…'   → 앞부분만 전사된 결과 (전사 비율 낮음 → 확인 필요)
 * - 'mockSlow…'  → 조회 3번까지 진행 중
 * - 그 밖       → 조회 1번 진행 중, 다음 조회에 완료
 */
export function createMockGemini(): GeminiClient & { createCalls: string[]; getCalls: string[] } {
  const jobs = new Map<string, { videoId: string; durationSec: number; polls: number; text?: string }>();
  const createCalls: string[] = [];
  const getCalls: string[] = [];
  let seq = 0;
  return {
    createCalls,
    getCalls,
    async create(input) {
      if (input.task === 'daysentences') {
        // 'mockNoNum…' → 번호 문장 없음, 'mockFail…' → 처리 후 실패, 'mockBad…' → 거부, 그 밖 → 번호 문장 5개
        createCalls.push(`daysentences:${input.videoId}`);
        if (input.videoId.startsWith('mockBad')) return { kind: 'rejected', httpStatus: 400, reason: 'invalid', message: '영상을 처리할 수 없어요(비공개 등).' };
        const id = `mock-interaction-${++seq}-daysentences`;
        if (input.videoId.startsWith('mockFail')) jobs.set(id, { videoId: 'mockFail', durationSec: 0, polls: 0 });
        else jobs.set(id, { videoId: 'daysentences', durationSec: 0, polls: 0, text: JSON.stringify(mockDaySentencesResult(input.videoId, input.durationSec)) });
        return { kind: 'created', interactionId: id, status: 'in_progress' };
      }
      if (input.task === 'bmexamples' || input.task === 'sentcheck' || input.task === 'ask') {
        createCalls.push(input.task);
        const id = `mock-interaction-${++seq}-${input.task}`;
        const text = JSON.stringify(input.task === 'bmexamples' ? mockBmExamples(input) : input.task === 'ask' ? mockAsk(input) : mockSentCheck(input));
        jobs.set(id, { videoId: input.task, durationSec: 0, polls: 0, text });
        return { kind: 'created', interactionId: id, status: 'in_progress' };
      }
      if (input.task === 'game' || input.task === 'gamecheck') {
        // 가벼운 모델은 바로 받기 — '[한도]'가 든 문장이면 429 (가벼운 모델 몫만 막히는지 확인용)
        createCalls.push(input.task === 'game' ? 'game' : `gamecheck:${input.mode}`);
        if (input.task === 'game' && input.items.some((x) => x.en.includes('[한도]'))) return { kind: 'rejected', httpStatus: 429, reason: 'quota', message: 'Gemini 무료 사용 한도에 도달했어요.' };
        const text = JSON.stringify(input.task === 'game' ? mockGame(input) : mockGameCheck(input));
        return { kind: 'completed', text, model: 'gemini-4-hydrogen', usage: { inputTokens: 600, outputTokens: 400, videoTokens: null } };
      }
      if (input.task === 'chat') {
        // '[한도]'가 든 말이면 429 (AI 없이 이어 가기 확인용)
        createCalls.push(`chat:${input.turn}`);
        if (input.message.includes('[한도]')) return { kind: 'rejected', httpStatus: 429, reason: 'quota', message: 'Gemini 무료 사용 한도에 도달했어요.' };
        return { kind: 'completed', text: JSON.stringify(mockChat(input)), model: 'gemini-4-hydrogen', usage: { inputTokens: 300, outputTokens: 120, videoTokens: null } };
      }
      if (input.task === 'notesdlg' || input.task === 'situdlg' || input.task === 'situcheck') {
        // '[한도]'가 들어 있으면 429 (가벼운 모델 몫이 막혔을 때 확인용)
        createCalls.push(input.task);
        const probe = input.task === 'notesdlg' ? input.notes : input.task === 'situdlg' ? input.chunk : input.answer;
        if (probe.includes('[한도]')) return { kind: 'rejected', httpStatus: 429, reason: 'quota', message: 'Gemini 무료 사용 한도에 도달했어요.' };
        const out = input.task === 'notesdlg' ? mockNotesDialogue(input) : input.task === 'situdlg' ? mockSituDialogue(input) : mockSituCheck(input);
        return { kind: 'completed', text: JSON.stringify(out), model: 'gemini-4-hydrogen', usage: { inputTokens: 500, outputTokens: 400, videoTokens: null } };
      }
      if (input.task === 'memoen' || input.task === 'kopractice') {
        // '[한도]'가 들어 있으면 429 (AI를 못 쓸 때 메모·연습이 그대로 남는지 확인용)
        createCalls.push(input.task);
        const probe = input.task === 'memoen' ? input.memos.join(' ') : input.context + input.chunks.map((c) => c.en).join(' ');
        if (probe.includes('[한도]')) return { kind: 'rejected', httpStatus: 429, reason: 'quota', message: 'Gemini 무료 사용 한도에 도달했어요.' };
        const out = input.task === 'memoen' ? mockMemoEn(input) : mockKoPractice(input);
        return { kind: 'completed', text: JSON.stringify(out), model: 'gemini-4-hydrogen', usage: { inputTokens: 200, outputTokens: 150, videoTokens: null } };
      }
      if (input.task === 'chatdlg') {
        // 학습자 말에 '[한도]'가 있으면 429 (다듬기를 못 했을 때 확인용)
        createCalls.push('chatdlg');
        if (input.messages.some((m) => m.text.includes('[다듬기한도]'))) return { kind: 'rejected', httpStatus: 429, reason: 'quota', message: 'Gemini 무료 사용 한도에 도달했어요.' };
        return { kind: 'completed', text: JSON.stringify(mockChatDialogue(input)), model: 'gemini-4-hydrogen', usage: { inputTokens: 500, outputTokens: 400, videoTokens: null } };
      }
      if (input.task === 'drillset' || input.task === 'drillcheck') {
        // '[한도]'가 든 표현(세트)·답(채점)이면 429 (앱 기본 미션·앱 확인으로 이어 가는지 확인용)
        createCalls.push(input.task);
        const probe = input.task === 'drillset' ? input.chunks.map((c) => c.text).join(' ') : input.turns.map((t) => t.answer).join(' ');
        if (probe.includes('[한도]')) return { kind: 'rejected', httpStatus: 429, reason: 'quota', message: 'Gemini 무료 사용 한도에 도달했어요.' };
        const out = input.task === 'drillset' ? mockDrillSet(input) : mockDrillCheck(input);
        return { kind: 'completed', text: JSON.stringify(out), model: 'gemini-4-hydrogen', usage: { inputTokens: 600, outputTokens: 500, videoTokens: null } };
      }
      if (input.task === 'phrases') {
        // '[실패]'가 든 줄이 있으면 처리 후 실패 (실패 기록 확인용)
        createCalls.push(`phrases:${input.dialogueId}`);
        const id = `mock-interaction-${++seq}-phrases`;
        const fail = input.lines.some((l) => l.en.includes('[실패]'));
        jobs.set(id, fail ? { videoId: 'mockFail', durationSec: 0, polls: 0 } : { videoId: 'phrases', durationSec: 0, polls: 0, text: JSON.stringify({ usefulPhrases: mockUsefulPhrases(input.lines.map((l) => l.en), input.exclude) }) });
        return { kind: 'created', interactionId: id, status: 'in_progress' };
      }
      if (input.task === 'content' || input.task === 'dialogue' || input.task === 'pack' || input.task === 'daypack') {
        const tag = input.task === 'dialogue' ? 'dialogue' : `${input.task}:${input.videoId}`;
        createCalls.push(tag);
        if (input.task !== 'dialogue' && input.videoId.startsWith('mockBad')) return { kind: 'rejected', httpStatus: 400, reason: 'invalid', message: '가짜 거부' };
        if (input.task !== 'dialogue' && input.videoId.startsWith('mockExhaus')) {
          const id = `mock-interaction-${++seq}-${tag}`;
          jobs.set(id, { videoId: 'mockExhaus', durationSec: 0, polls: 0 });
          return { kind: 'created', interactionId: id, status: 'in_progress' };
        }
        if (input.task !== 'dialogue' && input.videoId.startsWith('mockFail')) {
          const id = `mock-interaction-${++seq}-${tag}`;
          jobs.set(id, { videoId: 'mockFail', durationSec: 0, polls: 0 });
          return { kind: 'created', interactionId: id, status: 'in_progress' };
        }
        const text =
          input.task === 'content' ? mockContentResult(input) : input.task === 'dialogue' ? mockDialogueResult(input) : input.task === 'pack' ? mockPackResult(input) : mockDayPackResult(input);
        const id = `mock-interaction-${++seq}-${tag}`;
        jobs.set(id, { videoId: tag, durationSec: 0, polls: 0, text: JSON.stringify(text) });
        return { kind: 'created', interactionId: id, status: 'in_progress' };
      }
      const { videoId, durationSec } = input;
      createCalls.push(videoId);
      if (videoId.startsWith('mockQuota')) return { kind: 'rejected', httpStatus: 429, reason: 'quota', message: 'Gemini 무료 사용 한도에 도달했어요.' };
      if (videoId.startsWith('mockBad')) return { kind: 'rejected', httpStatus: 400, reason: 'invalid', message: '영상을 처리할 수 없어요(비공개 등).' };
      const id = `mock-interaction-${++seq}-${videoId}`;
      jobs.set(id, { videoId, durationSec, polls: 0 });
      return { kind: 'created', interactionId: id, status: 'in_progress' };
    },
    async get(id): Promise<GeminiGetResult> {
      getCalls.push(id);
      const job = jobs.get(id);
      if (!job) return { kind: 'gone' };
      job.polls++;
      const wait = job.videoId.startsWith('mockSlow') ? 3 : 1;
      if (job.polls <= wait) return { kind: 'running', status: 'in_progress' };
      if (job.text) return { kind: 'completed', text: job.text, model: 'gemini-3.6-flash', usage: { inputTokens: 900, outputTokens: 700, videoTokens: null } };
      if (job.videoId.startsWith('mockExhaus'))
        return { kind: 'failed', status: 'failed', message: 'You exceeded your current quota. Please retry later.', detail: { status: 'failed', errors: [{ code: 'RESOURCE_EXHAUSTED/429', message: 'You exceeded your current quota. Please retry later.' }], usage: null } };
      if (job.videoId.startsWith('mockFail')) return { kind: 'failed', status: 'failed', message: '가짜 실패', detail: { status: 'failed', errors: [{ code: 'INTERNAL/13', message: '가짜 실패' }], usage: null } };
      const d = job.durationSec;
      const over = job.videoId.startsWith('mockOver');
      const low = job.videoId.startsWith('mockLow');
      // 보통: 영상 전체를 10초 단위로 덮는 전사. mockLow: 앞부분만(전사 비율 낮음 → 확인 필요). mockOver: 길이를 넘는 구간 하나 섞임
      const transcript: { start: number; end: number; text: string }[] = [];
      const until = low ? Math.min(60, d) : d;
      for (let t = 0; t < until; t += 10) transcript.push({ start: t, end: Math.min(t + 10, d), text: t === 40 ? "Today's expression is could use." : `line at ${t}s` });
      if (!transcript.some((x) => x.text.includes('could use'))) transcript.push({ start: Math.min(41, d - 1), end: Math.min(43, d), text: "Today's expression is could use." });
      transcript.sort((a, b) => a.start - b.start);
      if (over) transcript.push({ start: d + 100, end: d + 110, text: '영상 길이를 넘는 구간' });
      const result = {
        language: 'mixed',
        dayNumber: 0,
        transcript,
        keyExpressions: [{ text: 'could use', meaningKo: '~가 필요하다', sourceSentence: "Today's expression is could use.", timestampSec: 41, onScreen: false, confidence: 1 }],
        introChunks: [{ text: 'a cup of coffee', meaningKo: '커피 한 잔', timestampSec: 30 }],
        notes: '',
      };
      return { kind: 'completed', text: JSON.stringify(result), model: 'gemini-3.6-flash', usage: { inputTokens: d * 91 + 300, outputTokens: 1500, videoTokens: d * 91 } };
    },
  };
}
