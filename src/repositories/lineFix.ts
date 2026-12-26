import type { StudyDatabase } from '@/db/database';
import type { Dialogue } from '@/types/models';
import { splitSentences } from '@/services/notebook/notebook';
import { BOOKMARKS_KEY, type BookmarkBox } from './bookmarkStore';

/**
 * 대화문 줄 해석 고치기 뒤처리 (AI 없음 · DB 구조 그대로)
 * - 북마크는 저장할 때 그 줄의 영어·해석을 복사해 두므로, 줄을 고치면 그 줄에서 저장한 북마크의 원문도 맞춰 준다.
 * - 사용자가 알려 준 잘못된 해석을 한 번 바로잡는다 (정확히 같은 문장만 · 몇 번 실행해도 같음).
 */

/** 사용자가 직접 알려 준 해석 수정 (영어 줄에 en이 있고, 해석에 wrong 문장이 있을 때만 → right) */
export const KNOWN_KO_FIXES: { en: string; wrong: string; right: string }[] = [
  { en: 'drift off really fast once I hit the bed', wrong: '내가 원래 침대에 누워 있는 걸 진짜 좋아하거든.', right: '침대에 눕자마자 진짜 금방 곯아떨어지는 편이라서.' },
];

const loose = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
const bare = (s: string) => s.replace(/[\s.!?…]/g, '');

/** 해석에서 wrong 문장(띄어쓰기·끝 문장부호 무시)만 right로 — 바뀐 게 없으면 null */
export function fixKorean(en: string, ko: string, fixes = KNOWN_KO_FIXES): string | null {
  let out = ko;
  for (const f of fixes) {
    if (!loose(en).includes(loose(f.en))) continue;
    const parts = splitSentences(out);
    const i = parts.findIndex((p) => bare(p) === bare(f.wrong));
    if (i < 0) continue;
    parts[i] = f.right;
    out = parts.join(' ');
  }
  return out === ko ? null : out;
}

const lineEn = (l: Dialogue['lines'][number]) => l.segments.map((s) => s.text).join(' ');

export function createLineFix(db: StudyDatabase) {
  /** 이 대화문에서 저장한 북마크의 원문(영어·해석)을 지금 줄 내용으로 */
  const syncBookmarks = (d: Dialogue, now = new Date().toISOString()) =>
    db.transaction('rw', db.appMeta, async () => {
      const box = (await db.appMeta.get(BOOKMARKS_KEY))?.value as BookmarkBox | undefined;
      if (!box?.items) return 0;
      let changed = 0;
      const items = { ...box.items };
      for (const b of Object.values(items)) {
        if (b.dialogueId !== d.id || !b.lineIds?.length) continue;
        const lines = b.lineIds.map((id) => d.lines.find((l) => l.id === id));
        if (lines.some((l) => !l)) continue;
        const contextEn = lines.map((l) => lineEn(l!)).join(' ').replace(/\s+/g, ' ').trim();
        const contextKo = lines.map((l) => l!.korean).join(' ').replace(/\s+/g, ' ').trim();
        if (contextEn === b.contextEn && contextKo === b.contextKo) continue;
        items[b.id] = { ...b, contextEn, contextKo, start: contextEn.indexOf(b.text), updatedAt: now };
        changed++;
      }
      if (changed) await db.appMeta.put({ key: BOOKMARKS_KEY, value: { ...box, items } });
      return changed;
    });

  return {
    syncBookmarks,
    /** 알려 준 잘못된 해석 바로잡기 — 대화문 줄 + 북마크 원문 */
    async applyKnownFixes(now = new Date().toISOString()): Promise<number> {
      let n = 0;
      const dialogues = await db.dialogues.toArray();
      for (const d of dialogues) {
        let touched = false;
        const lines = d.lines.map((l) => {
          const ko = fixKorean(lineEn(l), l.korean);
          if (ko == null) return l;
          touched = true;
          return { ...l, korean: ko };
        });
        if (!touched) continue;
        await db.dialogues.put({ ...d, lines, updatedAt: now });
        n++;
      }
      // 대화문이 없어도 북마크에 복사된 원문은 따로 고침
      await db.transaction('rw', db.appMeta, async () => {
        const box = (await db.appMeta.get(BOOKMARKS_KEY))?.value as BookmarkBox | undefined;
        if (!box?.items) return;
        const items = { ...box.items };
        let changed = 0;
        for (const b of Object.values(items)) {
          const ko = fixKorean(b.contextEn, b.contextKo);
          if (ko == null) continue;
          items[b.id] = { ...b, contextKo: ko, updatedAt: now };
          changed++;
        }
        if (changed) await db.appMeta.put({ key: BOOKMARKS_KEY, value: { ...box, items } });
        n += changed;
      });
      return n;
    },
  };
}
