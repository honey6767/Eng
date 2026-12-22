import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { bookmarkStore, mistakeStore, questionStore } from '@/repositories';
import { bookmarkIdOf, type BookmarkNote } from '@/repositories/bookmarkStore';
import { questionsForBookmark } from '@/repositories/questionStore';
import { MASTERY_LABEL, MASTERY_MAX, type MasteryLevel, type ReviewItem } from '@/repositories/reviewItemStore';
import { syncReviewItems } from '@/services/reviewItems';
import { VERDICT_LABEL } from '@/services/questions';
import { reviewDateLabel } from '@/services/dialogueReview';
import { useLiveData } from '@/hooks/useLiveData';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button, LinkButton } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';

/**
 * 통합 보관함 목록 — 북마크한 문장과 틀린 문장을 한곳에서 (services/reviewItems가 맞춘 appMeta 'reviewItems')
 * 필터: 전체 · 자주 틀린 표현(틀린 횟수 많은 순) · 기억하고 싶은 표현(📌) · 마스터 완료
 */

export type ReviewFilter = 'all' | 'wrong' | 'bookmark' | 'master';
const FILTERS: { key: ReviewFilter; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'wrong', label: '자주 틀린 표현' },
  { key: 'bookmark', label: '기억하고 싶은 표현' },
  { key: 'master', label: '마스터 완료' },
];
const PAGE = 30;

const ts = (s: string) => Date.parse(s);

/** 필터별 목록 (순수 함수) */
export function filterReviewItems(items: ReviewItem[], f: ReviewFilter): ReviewItem[] {
  const live = items.filter((x) => !x.removedAt);
  if (f === 'wrong') return live.filter((x) => x.wrongCount > 0).sort((a, b) => b.wrongCount - a.wrongCount || (b.lastWrongAt ?? '').localeCompare(a.lastWrongAt ?? ''));
  if (f === 'bookmark') return live.filter((x) => x.isBookmarked).sort((a, b) => a.nextReviewDate.localeCompare(b.nextReviewDate));
  if (f === 'master') return live.filter((x) => x.masteryLevel === MASTERY_MAX).sort((a, b) => (b.masteredAt ?? '').localeCompare(a.masteredAt ?? ''));
  // 전체: 복습할 차례인 것 먼저(예정일 이른 순), 그다음 마스터 완료는 맨 뒤
  return live.sort((a, b) => Number(a.masteryLevel === MASTERY_MAX) - Number(b.masteryLevel === MASTERY_MAX) || a.nextReviewDate.localeCompare(b.nextReviewDate));
}

export function ReviewItemList({ items }: { items: ReviewItem[] }) {
  const [params, setParams] = useSearchParams();
  const raw = params.get('filter');
  const filter: ReviewFilter = raw === 'wrong' || raw === 'bookmark' || raw === 'master' ? raw : 'all';
  const [shown, setShown] = useState(PAGE);
  const notes = useLiveData(() => bookmarkStore.notes(), []);
  const questions = useLiveData(() => questionStore.list(), []);
  const list = filterReviewItems(items, filter);
  const count = (f: ReviewFilter) => filterReviewItems(items, f).length;
  const now = Date.now();

  return (
    <div className="space-y-3">
      <div className="flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="보관함 필터">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => {
              setShown(PAGE);
              setParams(f.key === 'all' ? {} : { filter: f.key }, { replace: true });
            }}
            className={`shrink-0 rounded-full px-3.5 py-2 text-sm font-semibold transition-colors ${filter === f.key ? 'bg-brand text-white' : 'border border-line bg-surface text-muted hover:text-ink'}`}
            data-testid={`ri-filter-${f.key}`}
          >
            {f.label} <span className={filter === f.key ? 'text-white/80' : 'text-subtle'}>{count(f.key)}</span>
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <Card>
          <EmptyState icon={filter === 'bookmark' ? 'bookmark' : 'inbox'} title={EMPTY[filter].title}>
            {EMPTY[filter].body}
          </EmptyState>
        </Card>
      ) : (
        <>
          <ul className="grid gap-3 md:grid-cols-2" data-testid="ri-list">
            {list.slice(0, shown).map((x) => (
              <ReviewItemCard key={x.id} item={x} due={ts(x.nextReviewDate) <= now} notes={notes ?? {}} confused={questionsForBookmark(questions ?? [], { id: bookmarkIdOf(x.sentence), dialogueId: x.dialogueId, lineIds: x.lineIds }).filter((q) => q.saved)} />
            ))}
          </ul>
          {list.length > shown && (
            <div className="text-center">
              <Button variant="secondary" size="sm" onClick={() => setShown((n) => n + PAGE)} data-testid="ri-more">
                더 보기 ({list.length - shown}개 남음)
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

const EMPTY: Record<ReviewFilter, { title: string; body: string }> = {
  all: { title: '보관함이 비어 있어요', body: '대화문에서 영어를 드래그해 📌 북마크하거나, 암기할 때 틀린 곳을 ✗ 표시하면 여기에 모여요.' },
  wrong: { title: '틀린 표현이 없어요', body: '암기 2~5단계에서 정답을 본 뒤 틀린 곳을 한 번 더 누르거나 ‘✗ 이 줄 틀렸어요’를 누르면 담겨요.' },
  bookmark: { title: '북마크한 문장이 없어요', body: '대화문에서 기억하고 싶은 영어를 드래그(아이패드는 길게 눌러 선택)해 📌 북마크하세요.' },
  master: { title: '아직 마스터한 표현이 없어요', body: '복습에서 연속으로 통과하면 숙련도가 올라가고, 3단계가 되면 여기에 모여요.' },
};

function MasteryDots({ level }: { level: MasteryLevel }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-subtle" data-testid="ri-mastery" data-level={level} title={`숙련도 ${level}/3`}>
      <span className="inline-flex gap-0.5" aria-hidden>
        {[1, 2, 3].map((n) => (
          <span key={n} className={`size-1.5 rounded-full ${n <= level ? 'bg-brand' : 'bg-line-strong'}`} />
        ))}
      </span>
      {MASTERY_LABEL[level]}
    </span>
  );
}

function ReviewItemCard({ item: x, due, notes, confused }: { item: ReviewItem; due: boolean; notes: Record<string, BookmarkNote>; confused: ReturnType<typeof questionsForBookmark> }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  /** 다른 상황·실전 변형은 작은 버튼 뒤로 (화면을 가볍게) */
  const [extra, setExtra] = useState(false);
  const note = x.sources.bookmarkIds.map((id) => notes[id]).find((n) => n && (n.chunks.length || n.examples.length));
  const others = x.chunks.filter((c) => c !== x.coreChunk);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await syncReviewItems();
    } finally {
      setBusy(false);
    }
  };
  const toggleBookmark = () =>
    run(async () => {
      if (!x.isBookmarked) {
        await bookmarkStore.add({ text: x.sentence, contextEn: x.sentence, contextKo: x.meaning, start: 0, dialogueId: x.dialogueId, dialogueTitle: x.dialogueTitle, lineIds: x.lineIds });
        toast('📌 기억하고 싶은 표현으로 북마크했어요');
        return;
      }
      // 틀린 기록도 없으면 북마크를 풀면 보관함에서 빠진다 → 확인
      if (x.wrongCount === 0) {
        const ok = await confirm({ title: '북마크를 해제할까요?', message: `“${x.sentence}” — 틀린 기록이 없어서 보관함에서도 빠져요. 대화문·학습 기록은 그대로예요.`, confirmLabel: '해제하기', danger: true });
        if (!ok) return;
      }
      // 내가 고른 북마크만 해제 (틀린 줄에서 자동으로 들어온 것은 틀린 기록과 함께 남김)
      for (const id of x.sources.bookmarkIds) if ((await bookmarkStore.get(id))?.autoFromMistake !== true) await bookmarkStore.remove(id);
      toast('북마크를 해제했어요');
    });
  const remove = () =>
    run(async () => {
      const ok = await confirm({ title: '보관함에서 지울까요?', message: `“${x.sentence}” — 이 문장의 북마크와 틀린 기록, 복습 기록이 함께 지워져요. 대화문·학습 기록은 그대로예요.`, confirmLabel: '지우기', danger: true });
      if (!ok) return;
      for (const id of x.sources.bookmarkIds) await bookmarkStore.remove(id);
      for (const id of x.sources.mistakeIds) await mistakeStore.remove(id);
      toast('보관함에서 지웠어요');
    });

  return (
    <li>
      <Card className="flex h-full flex-col gap-2 p-4" data-testid="ri-card" data-id={x.id}>
        <div className="flex flex-wrap items-center gap-1.5">
          {x.wrongCount > 0 && <Badge tone="danger">🔥 {x.wrongCount}회 틀림</Badge>}
          {x.isBookmarked && <Badge tone="brand">📌 북마크</Badge>}
          {x.masteryLevel === MASTERY_MAX ? <Badge tone="ok">🏆 마스터 완료</Badge> : due ? <Badge tone="peach">오늘 복습</Badge> : null}
          <span className="ml-auto">
            <MasteryDots level={x.masteryLevel} />
          </span>
        </div>
        <p className="en text-[17px] leading-relaxed font-bold" data-testid="ri-sentence">
          {x.sentence}
        </p>
        {x.meaning && <p className="text-sm text-muted">{x.meaning}</p>}
        {x.coreChunk && (
          <p className="text-sm">
            <span className="mr-1 text-xs font-bold text-subtle">핵심 표현</span>
            <span className="en rounded-md bg-key px-1.5 py-0.5 font-semibold text-key-ink" data-testid="ri-core">
              {x.coreChunk}
            </span>
            {others.length > 0 && <span className="en ml-1.5 text-xs text-subtle">+ {others.join(' · ')}</span>}
          </p>
        )}
        {x.focus && <p className="text-xs text-subtle">고른 부분: <span className="en">{x.focus}</span></p>}
        {(note || confused.length > 0) && (
          <details className="text-sm" data-testid="ri-details">
            <summary className="cursor-pointer text-xs font-semibold text-brand">
              {[note?.chunks.length ? `Chunk ${note.chunks.length}개` : '', note?.examples.length ? `상황 예문 ${note.examples.length}개` : '', confused.length ? `💭 헷갈렸던 표현 ${confused.length}개` : ''].filter(Boolean).join(' · ')}
            </summary>
            <div className="mt-2 space-y-2">
              {note?.chunks.map((c) => (
                <p key={c.text} className="rounded-lg bg-ok-soft/50 px-2.5 py-1.5">
                  <b className="en">{c.text}</b> <span className="text-muted">· {c.meaningKo}</span>
                  {c.tip && <span className="block text-xs text-subtle">{c.tip}</span>}
                </p>
              ))}
              {note?.examples.map((e) => (
                <p key={e.en} className="rounded-lg bg-canvas px-2.5 py-1.5">
                  {e.situationKo && <span className="block text-[11px] font-bold text-subtle">{e.situationKo}</span>}
                  <span className="en font-semibold">{e.en}</span> <span className="text-muted">{e.ko}</span>
                </p>
              ))}
              {confused.map((q) => (
                <p key={q.id} className="rounded-lg border border-dashed border-line px-2.5 py-1.5 text-xs text-muted">
                  💭 {q.mine ? (
                    <>
                      <span className="en font-semibold text-ink">{q.mine.en}</span> · {VERDICT_LABEL[q.mine.verdict]}
                      {q.mine.noteKo && <span className="block">{q.mine.noteKo}</span>}
                    </>
                  ) : (
                    <span className="font-semibold text-ink">Q. {q.question}</span>
                  )}
                </p>
              ))}
            </div>
          </details>
        )}
        <p className="text-xs text-subtle">
          {x.sourceDay !== null && <b className="mr-1 text-brand">Day {x.sourceDay}</b>}
          {x.dialogueId ? (
            <Link to={`/dialogues/${x.dialogueId}/memorize`} className="underline decoration-dotted">
              {x.dialogueTitle || '대화문'}
            </Link>
          ) : (
            x.dialogueTitle
          )}
          {x.masteryLevel !== MASTERY_MAX && ` · 다음 복습 ${reviewDateLabel(x.nextReviewDate)}`}
        </p>
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          <Button size="sm" variant={x.isBookmarked ? 'soft' : 'secondary'} disabled={busy} onClick={() => void toggleBookmark()} aria-pressed={x.isBookmarked} data-testid="ri-bookmark">
            {x.isBookmarked ? '📌 북마크 해제' : '📌 북마크'}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove()} data-testid="ri-remove">
            지우기
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setExtra((v) => !v)} aria-expanded={extra} data-testid="ri-extra">
            추가 훈련 {extra ? '▾' : '▸'}
          </Button>
        </div>
        {extra && (
          <div className="flex flex-wrap gap-2" data-testid="ri-extra-panel">
            <LinkButton to={`/review/situ/${encodeURIComponent(x.id)}`} size="sm" variant="soft" data-testid="ri-situ">
              🎬 다른 상황에서 써 보기
            </LinkButton>
            <LinkButton to={`/drill?item=${encodeURIComponent(x.id)}`} size="sm" variant="soft" data-testid="ri-drill">
              🎯 실전 변형
            </LinkButton>
          </div>
        )}
      </Card>
    </li>
  );
}
