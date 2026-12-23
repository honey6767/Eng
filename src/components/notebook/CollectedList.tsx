import { useMemo, useState } from 'react';
import { bookmarkStore, collectedMerge, poolStore } from '@/repositories';
import type { BookmarkItem } from '@/repositories/bookmarkStore';
import type { MyChunk } from '@/repositories/poolStore';
import { similarMap } from '@/services/notebook/notebook';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';

interface Row {
  id: string;
  source: 'mine' | 'bookmark';
  en: string;
  ko: string;
  /** 북마크: 그 표현이 들어 있던 줄 */
  lineEn?: string;
  lineKo?: string;
  at: string;
}

const inputCls = 'h-11 w-full rounded-xl border border-line bg-surface px-3 text-[15px] outline-none focus:border-brand';

/**
 * 표현 노트 › ✍️ 내가 모은 표현 (내 청크 + 북마크) — ✏️ 고치기 · 지우기(확인 뒤) · 비슷한 표현 알림. AI 없음.
 */
export function CollectedList({ mine, bookmarks, query }: { mine: MyChunk[]; bookmarks: BookmarkItem[]; query: string }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<string | null>(null);
  const [en, setEn] = useState('');
  const [ko, setKo] = useState('');
  const [error, setError] = useState('');

  const rows = useMemo<Row[]>(
    () =>
      [
        ...mine.map((c) => ({ id: c.id, source: 'mine' as const, en: c.en, ko: c.ko, at: c.createdAt })),
        ...bookmarks.filter((b) => !b.autoFromMistake).map((b) => ({ id: b.id, source: 'bookmark' as const, en: b.text, ko: b.meaningKo ?? '', lineEn: b.contextEn, lineKo: b.contextKo, at: b.createdAt })),
      ].sort((a, b) => a.en.toLowerCase().localeCompare(b.en.toLowerCase())),
    [mine, bookmarks],
  );
  const similar = useMemo(() => similarMap(rows.map((r) => ({ id: r.id, text: r.en }))), [rows]);
  const q = query.trim().toLowerCase();
  const shown = rows.filter((r) => !q || r.en.toLowerCase().includes(q) || r.ko.includes(q));
  const similarCount = rows.filter((r) => similar.has(r.id)).length;

  const startEdit = (r: Row) => {
    setEditing(r.id);
    setEn(r.en);
    setKo(r.ko);
    setError('');
  };
  const save = async (r: Row) => {
    if (!en.trim()) return setError('영어 표현을 적어 주세요.');
    let msg: string;
    if (r.source === 'mine') {
      const out = await poolStore.editChunk(r.id, en, ko);
      if (!out.ok) return setError(out.reason === 'too_long' ? '표현이 너무 길어요 (120자까지).' : out.reason === 'empty' ? '영어 표현을 적어 주세요.' : '이미 지워진 표현이에요.');
      msg = out.merged ? '같은 표현이 이미 있어서 하나로 합쳤어요' : '고쳤어요';
    } else {
      const out = await bookmarkStore.edit(r.id, { text: en, meaningKo: ko });
      if (!out.ok) return setError(out.reason === 'empty' ? '영어 표현을 적어 주세요.' : '이미 지워진 북마크예요.');
      msg = out.merged ? '같은 북마크가 이미 있어서 하나로 합쳤어요 (그 북마크의 복습 기록은 그대로)' : '고쳤어요 — 복습 단계와 일정은 그대로예요';
    }
    // 고친 결과가 내 청크 ↔ 북마크 사이에서 같아지면 북마크 하나로
    const merged = await collectedMerge.reconcile();
    toast(merged.length ? '내 청크와 북마크에 같은 표현이 생겨서 북마크 하나로 합쳤어요 (복습 일정은 그대로)' : msg);
    setEditing(null);
  };
  const remove = async (r: Row) => {
    const ok = await confirm({
      title: r.source === 'mine' ? '내 청크에서 지울까요?' : '북마크를 지울까요?',
      message: r.source === 'mine' ? `“${r.en}” — 내 청크 리스트에서만 빠져요. 이 표현으로 만든 대화문과 암기 기록은 그대로예요.` : `“${r.en}” — 북마크와 그 복습 일정이 빠져요. 대화문과 암기 기록은 그대로예요.`,
      confirmLabel: '지우기',
      danger: true,
    });
    if (!ok) return;
    if (r.source === 'mine') await poolStore.removeChunk(r.id);
    else await bookmarkStore.remove(r.id);
    toast('지웠어요');
  };

  if (!rows.length)
    return (
      <Card>
        <EmptyState title="아직 모은 표현이 없어요">대화문에서 드래그해 북마크하거나, 대화문 보기의 ‘사용한 Chunk’ ☆, 오늘의 수다 › 내 표현으로 › 내 청크 리스트에서 모을 수 있어요.</EmptyState>
      </Card>
    );

  return (
    <div className="space-y-2.5" data-testid="collected">
      <p className="text-sm text-muted">
        내 청크 {mine.length} · 북마크 {rows.length - mine.length} — 잘못 저장했거나 겹치는 표현은 ✏️로 고치거나 지워요. 고친 표현이 이미 있는 표현과 같아지면 하나로 합쳐져요.
        {similarCount > 0 && (
          <b className="ml-1 text-peach-ink" data-testid="collected-similar-count">
            비슷한 표현 {similarCount}개
          </b>
        )}
      </p>
      <ul className="grid gap-2.5 md:grid-cols-2">
        {shown.map((r) => (
          <li key={r.id}>
            <Card className="h-full p-4" data-testid="collected-row" data-source={r.source}>
              {editing === r.id ? (
                <div className="space-y-2">
                  <input className={`en ${inputCls}`} value={en} onChange={(e) => setEn(e.target.value)} aria-label="영어 표현" spellCheck={false} data-testid="collected-edit-en" />
                  <input className={inputCls} value={ko} onChange={(e) => setKo(e.target.value)} placeholder="뜻 (선택)" aria-label="한국어 뜻" data-testid="collected-edit-ko" />
                  {r.lineEn && <p className="text-xs text-subtle">들어 있던 줄: <span className="en">{r.lineEn}</span></p>}
                  {error && (
                    <p className="text-sm text-warn" data-testid="collected-edit-error">
                      {error}
                    </p>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setEditing(null)} data-testid="collected-edit-cancel">
                      취소
                    </Button>
                    <Button size="sm" onClick={() => void save(r)} data-testid="collected-edit-save">
                      저장
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="en text-[17px] font-bold" data-testid="collected-en">
                        {r.en}
                      </p>
                      <p className="text-sm text-muted">{r.ko || (r.lineKo ? <span className="text-subtle">줄 해석 · {r.lineKo}</span> : <span className="text-subtle">뜻 없음</span>)}</p>
                    </div>
                    <button type="button" onClick={() => startEdit(r)} className="grid size-9 shrink-0 place-items-center rounded-full text-base hover:bg-brand-soft" aria-label={`${r.en} 고치기`} title="고치기" data-testid="collected-edit">
                      ✏️
                    </button>
                    <button type="button" onClick={() => void remove(r)} className="grid size-9 shrink-0 place-items-center rounded-full text-base hover:bg-peach/60" aria-label={`${r.en} 지우기`} title="지우기" data-testid="collected-del">
                      🗑
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <Badge tone={r.source === 'mine' ? 'brand' : 'info'}>{r.source === 'mine' ? '내 청크' : '북마크'}</Badge>
                    {similar.has(r.id) && (
                      <span className="rounded-full bg-peach/60 px-2 py-0.5 font-semibold text-peach-ink" data-testid="collected-similar">
                        비슷한 표현: <span className="en">{similar.get(r.id)!.join(', ')}</span>
                      </span>
                    )}
                  </div>
                </>
              )}
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
