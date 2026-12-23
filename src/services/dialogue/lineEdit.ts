import type {
  Dialogue,
  DialogueChunkUsage,
  DialogueLine,
} from "@/types/models";
import { segmentLine } from "./combinedDialogue";
import { buildBlankPlan } from "@/services/prep/packService";

/**
 * ✏️ 대화문 줄 직접 수정 (순수 함수 · AI 없음)
 * 영어·한국어·빈칸(핵심 Chunk)·비슷한 표현을 고치면 → 줄 조각(segments)·Chunk 목록·빈칸 자료(blankPlan)를 다시 계산한다.
 * 줄 id는 그대로라서 암기 진도·복습 일정은 이어진다.
 */

export const LINE_EN_MAX = 400;
export const LINE_KO_MAX = 400;
export const LINE_SIMILAR_MAX = 300;
export const LINE_CHUNK_MAX = 6;

/** 고칠 수 있는 대화문 — 외우기 › 수다 대화문 (오늘의 수다 · 내 표현) */
export const canEditLines = (d: Pick<Dialogue, "origin">) =>
  d.origin === "chat" || d.origin === "pool";

export interface LineChunkDraft {
  /** 원래 있던 Chunk면 그 학습 항목 id */
  id?: string;
  /** 문장 안에 있는 그대로의 글자 (빈칸이 될 부분) */
  text: string;
  meaningKo: string;
}

export interface LineEditInput {
  en: string;
  ko: string;
  similar: string;
  chunks: LineChunkDraft[];
}

const loose = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”″]/g, '"');
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const stripTail = (s: string) => s.replace(/[.,!?;:…"'”’)]+$/, "").trim();
export const lineEnglish = (l: DialogueLine) =>
  l.segments.map((s) => s.text).join(" ");

/** 지금 이 줄의 빈칸(핵심 Chunk) — 문장 속 글자 + 뜻 */
export function lineChunks(d: Dialogue, lineId: string): LineChunkDraft[] {
  const line = d.lines.find((l) => l.id === lineId);
  if (!line) return [];
  const byId = new Map((d.chunkUsages ?? []).map((u) => [u.learningItemId, u]));
  return line.segments
    .filter((s) => s.kind === "key" && s.learningItemId)
    .map((s) => ({
      id: s.learningItemId!,
      text: stripTail(s.text),
      meaningKo: byId.get(s.learningItemId!)?.meaningInContext ?? "",
    }));
}

/** 빈칸 표현이 문장에 있는지 (대소문자·따옴표 모양 무시) */
export const chunkInSentence = (en: string, text: string) =>
  !!clean(text) && loose(en).includes(loose(clean(text)));

export type LineEditResult =
  | { ok: true; dialogue: Dialogue }
  | { ok: false; error: string };

export function editDialogueLine(
  d: Dialogue,
  lineId: string,
  input: LineEditInput,
  now: string,
): LineEditResult {
  const idx = d.lines.findIndex((l) => l.id === lineId);
  if (idx < 0) return { ok: false, error: "고칠 줄을 찾지 못했어요." };
  const en = clean(input.en);
  const ko = clean(input.ko);
  const similar = clean(input.similar);
  if (!en) return { ok: false, error: "영어 문장을 적어 주세요." };
  if (en.length > LINE_EN_MAX)
    return {
      ok: false,
      error: `영어 문장은 ${LINE_EN_MAX}자 이내로 적어 주세요.`,
    };
  if (ko.length > LINE_KO_MAX)
    return {
      ok: false,
      error: `한국어 해석은 ${LINE_KO_MAX}자 이내로 적어 주세요.`,
    };
  if (similar.length > LINE_SIMILAR_MAX)
    return {
      ok: false,
      error: `비슷한 표현은 ${LINE_SIMILAR_MAX}자 이내로 적어 주세요.`,
    };

  const rows = input.chunks
    .map((c) => ({
      ...c,
      text: stripTail(clean(c.text)),
      meaningKo: clean(c.meaningKo).slice(0, 200),
    }))
    .filter((c) => c.text);
  if (rows.length > LINE_CHUNK_MAX)
    return {
      ok: false,
      error: `빈칸 표현은 한 줄에 ${LINE_CHUNK_MAX}개까지예요.`,
    };
  const missing = rows.filter((c) => !chunkInSentence(en, c.text));
  if (missing.length)
    return {
      ok: false,
      error: `문장에 없는 빈칸 표현이 있어요: ${missing.map((c) => `“${c.text}”`).join(", ")} — 문장 속 글자 그대로 적어 주세요.`,
    };
  // 겹치는 빈칸 (같은 부분을 두 번)
  const spans = rows.map((c) => {
    const s = loose(en).indexOf(loose(c.text));
    return { c, s, e: s + c.text.length };
  });
  for (let i = 0; i < spans.length; i++)
    for (let j = i + 1; j < spans.length; j++)
      if (spans[i].s < spans[j].e && spans[j].s < spans[i].e)
        return {
          ok: false,
          error: `빈칸 표현이 서로 겹쳐요: “${spans[i].c.text}” · “${spans[j].c.text}”`,
        };

  const before = lineChunks(d, lineId);
  const usages = [...(d.chunkUsages ?? [])];
  const used: { learningItemId: string; usedAs: string }[] = [];
  let seq = 0;
  const newId = () => {
    let id: string;
    do id = `edit-${lineId}-${Date.parse(now) || 0}-${++seq}`;
    while (usages.some((u) => u.learningItemId === id));
    return id;
  };
  for (const r of rows) {
    const old = r.id ? before.find((b) => b.id === r.id) : undefined;
    const usage = old
      ? usages.find((u) => u.learningItemId === old.id)
      : undefined;
    if (old && usage && loose(old.text) === loose(r.text)) {
      // 같은 표현 — 뜻만 바뀌었으면 고친다
      if (r.meaningKo && r.meaningKo !== usage.meaningInContext)
        usages[usages.indexOf(usage)] = {
          ...usage,
          meaningInContext: r.meaningKo,
        };
      used.push({ learningItemId: usage.learningItemId, usedAs: r.text });
      continue;
    }
    // 새 표현 (또는 글자를 바꾼 표현) → 새 핵심 Chunk
    const id = newId();
    const u: DialogueChunkUsage = {
      learningItemId: id,
      kind: "core",
      expressionId: id,
      text: r.text,
      usedAs: r.text,
      dayNumber: null,
      videoId: null,
      meaningInContext: r.meaningKo,
      nuance: "",
      whyUsed: "",
      example: { en: "", ko: "" },
    };
    usages.push(u);
    used.push({ learningItemId: id, usedAs: r.text });
  }

  const line = d.lines[idx];
  const nextLine: DialogueLine = {
    ...line,
    segments: segmentLine(en, used),
    korean: ko,
    editedAt: now,
  };
  if (similar) nextLine.similar = similar;
  else delete nextLine.similar;
  const lines = d.lines.map((l, i) => (i === idx ? nextLine : l));

  // 이 줄에서 빠졌고 다른 줄에도 없는 Chunk는 목록에서 뺀다 (원래 다른 줄에만 쓰이던 것은 그대로)
  const onLines = new Set(
    lines.flatMap((l) =>
      l.segments
        .filter((s) => s.kind === "key" && s.learningItemId)
        .map((s) => s.learningItemId!),
    ),
  );
  const dropped = new Set(
    before
      .map((b) => b.id)
      .filter((id): id is string => !!id && !onLines.has(id)),
  );
  const chunkUsages = usages.filter((u) => !dropped.has(u.learningItemId));
  // 대표 형태(usedAs)가 이 줄에서 바뀐 경우 맞춰 둔다
  for (const x of used) {
    const k = chunkUsages.findIndex(
      (u) => u.learningItemId === x.learningItemId,
    );
    if (
      k >= 0 &&
      !lines.some(
        (l) =>
          l.id !== lineId &&
          chunkInSentence(lineEnglish(l), chunkUsages[k].usedAs),
      )
    )
      chunkUsages[k] = { ...chunkUsages[k], usedAs: x.usedAs };
  }

  const coreIds = new Set(
    chunkUsages.filter((u) => u.kind !== "extra").map((u) => u.learningItemId),
  );
  return {
    ok: true,
    dialogue: {
      ...d,
      lines,
      chunkUsages,
      blankPlan: buildBlankPlan(lines, coreIds),
      updatedAt: now,
    },
  };
}
