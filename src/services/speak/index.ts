import { isRecallKey } from '@/services/recall/recall';
import { mistakeStore, practiceSources, repos, speakStore } from '@/repositories';
import { qaStore } from '@/services/qa';
import { usefulModelOf, type UsefulModel } from '@/services/phrases/usefulPhrases';
import { buildDialoguePractice } from '@/services/mistakes/practice';
import { createId } from '@/utils/id';
import { toDateKey } from '@/utils/date';
import { buildSpeakCards, cardOfQuestion, cardsOfLines, type SpeakCard, type SpeakStat } from './speak';

export * from './speak';

/** 대화문을 고르지 않았을 때 쓰는 최근에 외운 대화문 수 */
export const SPEAK_RECENT_DIALOGUES = 3;

export interface SpeakSession {
  cards: SpeakCard[];
  stats: Record<string, SpeakStat>;
  /** 문제를 뽑은 대화문 제목 */
  titles: string[];
  dueCount: number;
}

/**
 * 오늘의 말하기 카드 (AI 없음)
 * - ?dialogue=<id>: 그 대화문 표현으로
 * - 없으면: 최근에 외운 대화문(최대 3개)의 표현 + 기한이 된 말하기 기록
 */
export async function loadSpeakSession(dialogueId?: string | null, now = new Date()): Promise<SpeakSession> {
  let ids: string[];
  if (dialogueId) ids = [dialogueId];
  else {
    const progress = await repos.dialogueProgress.list();
    ids = progress
      .filter((p) => p.highestCompletedStep >= 1)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, SPEAK_RECENT_DIALOGUES)
      .map((p) => p.dialogueId);
  }
  const [mistakes, allStats, src] = await Promise.all([mistakeStore.list(), speakStore.stats(), practiceSources(ids)]);
  // 🗣 내 문장 복습 기록(rv|)은 바로 말하기와 따로
  const stats = Object.fromEntries(Object.entries(allStats).filter(([k]) => !isRecallKey(k)));
  const useful = new Map<string, UsefulModel>();
  for (const d of src.dialogues) useful.set(d.id, usefulModelOf(d, (await qaStore.getPhraseSet(d.id).catch(() => undefined))?.phrases ?? null));
  const ctx = { ...src, useful };
  // 예전(영상 핵심 문장) 대화문: 핵심 문장 → 그 문장의 표현
  const sentenceIds = [...new Set(src.dialogues.flatMap((d) => d.lines.flatMap((l) => l.segments.flatMap((s) => (s.kind === 'key' && s.keySentenceId ? [s.keySentenceId] : [])))))];
  const sentences = sentenceIds.length ? await repos.keySentences.getMany(sentenceIds) : [];
  const exprs = await repos.expressions.getMany([...new Set(sentences.flatMap((x) => x.expressionIds))]);
  const exprOf = new Map(sentences.map((x) => [x.id, exprs.filter((e) => x.expressionIds.includes(e.id)).map((e) => ({ text: e.text, meaningKo: e.meaningKo }))]));
  const perDialogue = ids
    .map((id) => src.dialogues.find((d) => d.id === id))
    .filter((d): d is NonNullable<typeof d> => !!d)
    .map((d) => {
      const qs = buildDialoguePractice(d, ctx, mistakes, 8)
        .map((q) => cardOfQuestion(q, d.id))
        .filter((c): c is SpeakCard => !!c);
      return qs.some((c) => !c.whole) ? qs : cardsOfLines(d, (id) => exprOf.get(id) ?? []);
    });
  // 대화문마다 번갈아 한 장씩
  const fresh: SpeakCard[] = [];
  for (let i = 0; perDialogue.some((p) => p.length > i); i++) for (const p of perDialogue) if (p[i]) fresh.push(p[i]);
  const cards = buildSpeakCards(fresh, stats, now);
  return {
    cards,
    stats,
    titles: src.dialogues.map((d) => d.title),
    dueCount: cards.filter((c) => c.due).length,
  };
}

/** 말하기 한 판 끝 — 학습 기록 1번 + 오늘의 코스 '바로 말하기' 완료 */
export async function finishSpeak(cardCount: number, dialogueId: string | null, now = new Date()) {
  const date = toDateKey(now);
  await repos.studyLogs.add({
    id: createId(),
    timestamp: now.toISOString(),
    date,
    activity: 'speaking',
    itemType: 'dialogue',
    itemId: dialogueId ?? 'speak',
    isReview: false,
    accuracy: cardCount ? 1 : 0,
  });
  await speakStore.mark(date, 'speak', 'done');
}

export interface TodayChunks {
  dialogueTitle: string | null;
  /** examples: 이 청크에 이미 저장된 예문 (대화문 분석 때 받은 것 — 연습 모드에서 준비 예문이 없을 때 씀) */
  chunks: { chunk: string; ko: string; examples?: { en: string; ko: string }[] }[];
}

/**
 * 오늘의 수다에서 '오늘 꼭 써먹을 청크' (AI 없음)
 * 오늘 5단계로 공부한 대화문(가장 최근) → 없으면 최근에 외운 대화문에서 표현 최대 max개.
 */
export async function loadTodayChunks(max = 2, now = new Date()): Promise<TodayChunks> {
  const today = toDateKey(now);
  const logs = (await repos.studyLogs.listSince(today)).filter((l) => l.date === today && l.activity === 'dialogue_step');
  let id = [...logs].sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0]?.itemId ?? null;
  if (!id) {
    const progress = await repos.dialogueProgress.list();
    id = progress.filter((p) => p.highestCompletedStep >= 1).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.dialogueId ?? null;
  }
  if (!id) return { dialogueTitle: null, chunks: [] };
  const s = await loadSpeakSession(id, now);
  const seen = new Set<string>();
  const chunks = s.cards
    .filter((c) => c.dialogueId === id && !c.whole && !seen.has(c.key) && seen.add(c.key))
    .slice(0, max)
    .map((c) => ({ chunk: c.chunk, ko: c.chunkKo }));
  const usages = (await repos.dialogues.get(id).catch(() => undefined))?.chunkUsages ?? [];
  const low = (x: string) => x.trim().toLowerCase();
  const withEx = chunks.map((c) => {
    const examples = usages.filter((u) => [u.text, u.usedAs].some((t) => t && low(t) === low(c.chunk)) && u.example?.en?.trim() && u.example?.ko?.trim()).map((u) => ({ en: u.example.en.trim(), ko: u.example.ko.trim() }));
    return examples.length ? { ...c, examples } : c;
  });
  return { dialogueTitle: s.titles[0] ?? null, chunks: withEx };
}
