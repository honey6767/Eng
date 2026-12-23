import { describe, expect, it } from "vitest";
import { buildNotesDialogue } from "@/services/notesDialogue/notesDialogue";
import { blankIndexes } from "@/services/prep/blanks";
import {
  canEditLines,
  chunkInSentence,
  editDialogueLine,
  lineChunks,
  lineEnglish,
} from "./lineEdit";
import type { Dialogue } from "@/types/models";

const T = "2026-12-23T00:00:00.000Z";
const AI = {
  title: "잠",
  situation: "아침 수다",
  chunks: [
    {
      text: "stay up late",
      meaningKo: "늦게까지 안 자다",
      nuance: "",
      example: { en: "", ko: "" },
    },
    {
      text: "love ~ing",
      meaningKo: "~하는 걸 정말 좋아하다",
      nuance: "",
      example: { en: "", ko: "" },
    },
  ],
  lines: [
    {
      speaker: "A",
      en: "Did you stay up late again?",
      ko: "또 늦게 잤어?",
      chunks: [{ text: "stay up late", usedAs: "stay up late" }],
    },
    {
      speaker: "B",
      en: "No, I went to bed early since I just love staying in bed.",
      ko: "아니, 침대에 있는 걸 너무 좋아해서 일찍 잤어.",
      chunks: [{ text: "love ~ing", usedAs: "love staying" }],
    },
    { speaker: "A", en: "Lucky you.", ko: "좋겠다.", chunks: [] },
  ],
  notes: "",
};
const base = (): Dialogue => {
  const b = buildNotesDialogue(JSON.stringify(AI), { notes: "" }, "r1", T, {
    chatId: "c1",
  });
  if (!b.ok) throw new Error(b.error);
  return b.dialogue;
};
const NOW = "2026-12-23T09:00:00.000Z";

describe("✏️ 대화문 줄 직접 수정", () => {
  it("수다·내 표현 대화문만 고칠 수 있다", () => {
    expect(canEditLines({ origin: "chat" })).toBe(true);
    expect(canEditLines({ origin: "pool" })).toBe(true);
    expect(canEditLines({ origin: "notes" })).toBe(false);
    expect(canEditLines({})).toBe(false);
  });

  it("지금 줄의 빈칸 목록 (문장 속 글자 + 뜻)", () => {
    const d = base();
    expect(lineChunks(d, d.lines[1].id)).toEqual([
      {
        id: expect.any(String),
        text: "love staying",
        meaningKo: "~하는 걸 정말 좋아하다",
      },
    ]);
  });

  it("문장 · 해석 · 빈칸 교체 · 비슷한 표현 → 조각·Chunk·빈칸 자료 다시 계산 (줄 id 그대로)", () => {
    const d = base();
    const line = d.lines[1];
    const r = editDialogueLine(
      d,
      line.id,
      {
        en: "No, I went to bed early since I drift off really fast once I hit the bed.",
        ko: "아니, 침대에 누우면 금방 잠들어서 일찍 잤어.",
        similar: "I knock out as soon as my head hits the pillow.",
        chunks: [
          { text: "drift off", meaningKo: "스르르 잠들다" },
          { text: "once I hit the bed", meaningKo: "침대에 눕자마자" },
        ],
      },
      NOW,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const nl = r.dialogue.lines[1];
    expect(nl.id).toBe(line.id);
    expect(lineEnglish(nl)).toBe(
      "No, I went to bed early since I drift off really fast once I hit the bed.",
    );
    expect(nl).toMatchObject({
      korean: "아니, 침대에 누우면 금방 잠들어서 일찍 잤어.",
      similar: "I knock out as soon as my head hits the pillow.",
      editedAt: NOW,
    });
    expect(
      nl.segments.filter((s) => s.kind === "key").map((s) => s.text),
    ).toEqual(["drift off", "once I hit the bed."]);
    // 'love ~ing'은 이 줄에만 있었으므로 Chunk 목록에서 빠지고, 새 Chunk 2개가 핵심으로
    const texts = r.dialogue.chunkUsages!.map((u) => u.text);
    expect(texts).toEqual(["stay up late", "drift off", "once I hit the bed"]);
    expect(
      r.dialogue.chunkUsages!.find((u) => u.text === "drift off"),
    ).toMatchObject({ kind: "core", meaningInContext: "스르르 잠들다" });
    // 빈칸 자료: 새 줄은 새 Chunk 단어가 1순위 (2단계 빈칸)
    const plan = r.dialogue.blankPlan!.lines[line.id];
    const words = lineEnglish(nl).split(/\s+/);
    expect(plan).toHaveLength(words.length);
    expect(words.filter((_, i) => plan[i] === 1).join(" ")).toBe(
      "drift off once I hit the bed.",
    );
    expect(
      blankIndexes(r.dialogue.blankPlan!.lines[line.id], line.id, 2, 0).size,
    ).toBeGreaterThan(0);
    // 다른 줄은 그대로
    expect(r.dialogue.lines[0]).toEqual(d.lines[0]);
    expect(r.dialogue.blankPlan!.lines[d.lines[0].id]).toEqual(
      d.blankPlan!.lines[d.lines[0].id],
    );
    expect(r.dialogue.updatedAt).toBe(NOW);
  });

  it("같은 빈칸은 id 유지 · 뜻만 고치기 · 비슷한 표현 비우면 지움", () => {
    const d0 = base();
    const id = d0.lines[0].id;
    const first = editDialogueLine(
      d0,
      id,
      {
        en: "Did you stay up late again?",
        ko: "또 늦게 잤어?",
        similar: "Were you up all night?",
        chunks: lineChunks(d0, id),
      },
      NOW,
    );
    if (!first.ok) throw new Error(first.error);
    const [c] = lineChunks(first.dialogue, id);
    const r = editDialogueLine(
      first.dialogue,
      id,
      {
        en: "Did you STAY UP LATE again last night?",
        ko: "어젯밤에 또 늦게 잤어?",
        similar: "",
        chunks: [
          { ...c, text: "stay up late", meaningKo: "밤늦게까지 깨어 있다" },
        ],
      },
      NOW,
    );
    if (!r.ok) throw new Error(r.error);
    expect(lineChunks(r.dialogue, id)).toEqual([
      { id: c.id, text: "STAY UP LATE", meaningKo: "밤늦게까지 깨어 있다" },
    ]);
    expect(r.dialogue.lines[0].similar).toBeUndefined();
    expect(
      r.dialogue.chunkUsages!.find((u) => u.learningItemId === c.id)?.usedAs,
    ).toBe("stay up late");
  });

  it("문장에 없는 빈칸 · 겹치는 빈칸 · 빈 문장은 저장하지 않는다", () => {
    const d = base();
    const id = d.lines[2].id;
    expect(
      editDialogueLine(
        d,
        id,
        {
          en: "Lucky you.",
          ko: "",
          similar: "",
          chunks: [{ text: "hit the sack", meaningKo: "" }],
        },
        NOW,
      ),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("문장에 없는"),
    });
    expect(
      editDialogueLine(
        d,
        id,
        {
          en: "You are so lucky.",
          ko: "",
          similar: "",
          chunks: [
            { text: "so lucky", meaningKo: "" },
            { text: "lucky", meaningKo: "" },
          ],
        },
        NOW,
      ),
    ).toMatchObject({ ok: false, error: expect.stringContaining("겹쳐요") });
    expect(
      editDialogueLine(
        d,
        id,
        { en: "   ", ko: "", similar: "", chunks: [] },
        NOW,
      ),
    ).toMatchObject({ ok: false });
    expect(
      editDialogueLine(
        d,
        "nope",
        { en: "x", ko: "", similar: "", chunks: [] },
        NOW,
      ),
    ).toMatchObject({ ok: false });
    expect(chunkInSentence("I’m beat.", "I'm beat")).toBe(true);
  });

  it("빈칸 없이도 저장 가능 (그 줄은 주요 단어로 빈칸)", () => {
    const d = base();
    const id = d.lines[2].id;
    const r = editDialogueLine(
      d,
      id,
      {
        en: "Lucky you, seriously.",
        ko: "진짜 좋겠다.",
        similar: "",
        chunks: [],
      },
      NOW,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.dialogue.blankPlan!.lines[id]).toHaveLength(3);
  });
});
