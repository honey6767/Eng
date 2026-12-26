import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { bookmarkStore, collectedMerge, poolStore, repos, speakStore } from '@/repositories';
import { toDateKey } from '@/utils/date';
import { LinkButton } from '@/components/ui/Button';
import { normKey } from '@/repositories/mistakeStore';
import { buildFlipCards, FLIP_SOURCE_LABEL, lineWith } from '@/services/notebook/notebook';
import { FlipDeck } from '@/components/flip/FlipDeck';
import { CollectedList } from '@/components/notebook/CollectedList';
import { Button } from '@/components/ui/Button';
import { useLiveData } from '@/hooks/useLiveData';
import { useToast } from '@/hooks/useToast';
import { WEAK_THRESHOLD } from '@/services/statsService';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { FavoriteButton } from '@/components/ui/FavoriteButton';
import { Loading } from '@/components/ui/Loading';
import { EmptyState } from '@/components/ui/EmptyState';
import { relativeDayLabel } from '@/utils/date';
import { weaknessTone } from '@/utils/labels';

type Filter = 'all' | 'weak' | 'favorite' | 'mine';
/** 한 번에 뒤집는 카드 수 (약 1분) */
const FLIP_LIMIT = 10;

export function ExpressionsPage() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>(params.get('tab') === 'mine' ? 'mine' : 'all');
  const [query, setQuery] = useState('');
  const flip = params.get('flip') === '1';
  const [flipDone, setFlipDone] = useState(false);
  const flipRef = useRef<HTMLDivElement>(null);
  const loaded = useLiveData(async () => {
    const [expressions, states, mine, bookmarks] = await Promise.all([repos.expressions.list(), repos.reviewStates.list('expression'), poolStore.listChunks(), bookmarkStore.list()]);
    const stateById = new Map(states.map((s) => [s.itemId, s]));
    const flip = buildFlipCards({ mine, bookmarks, favorites: expressions });
    // 원문 예문 (AI 없음): 즐겨찾기 → 출처 핵심 문장, 내 청크 → 그 표현으로 만든 대화문 속 줄
    const favIds = new Set(flip.cards.filter((c) => c.source === 'favorite').map((c) => c.id));
    const sentIds = expressions.filter((e) => favIds.has(e.id)).flatMap((e) => e.sourceRefs.flatMap((r) => (r.sentenceId ? [r.sentenceId] : [])).slice(0, 1));
    const usage = await poolStore.usage();
    const mineCards = flip.cards.filter((c) => c.source === 'mine');
    const dlgIds = [...new Set(mineCards.flatMap((c) => usage[normKey(c.en)]?.dialogueIds.slice(0, 2) ?? []))];
    const [sentences, dialogues] = await Promise.all([repos.keySentences.getMany(sentIds), Promise.all(dlgIds.map((id) => repos.dialogues.get(id)))]);
    const lines = dialogues.flatMap((d) => (d ? d.lines.map((l) => ({ en: l.segments.map((g) => g.text).join(' '), ko: l.korean })) : []));
    for (const c of flip.cards) {
      if (c.example) continue;
      if (c.source === 'favorite') {
        const e = expressions.find((x) => x.id === c.id);
        const sid = e?.sourceRefs.find((r) => r.sentenceId)?.sentenceId;
        const sen = sentences.find((x) => x.id === sid);
        if (sen) c.example = { en: sen.english, ko: sen.korean };
      } else if (c.source === 'mine') c.example = lineWith(lines, c.en);
    }
    return { rows: expressions.map((e) => ({ expr: e, state: stateById.get(e.id) })), mine, bookmarks, flip };
  }, []);
  // 내 청크 ↔ 북마크 같은 표현은 북마크 하나로 (예전에 겹쳐 들어간 것도 열 때 정리)
  useEffect(() => {
    void collectedMerge.reconcile().then((m) => m.length && toast(`내 청크와 북마크에 함께 있던 표현 ${m.length}개를 북마크 하나로 합쳤어요`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (flip && loaded) flipRef.current?.scrollIntoView({ block: 'start' });
  }, [flip, !!loaded]);
  const setFlip = (on: boolean) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (on) n.set('flip', '1');
        else n.delete('flip');
        return n;
      },
      { replace: true },
    );

  if (!loaded) return <Loading />;
  const data = loaded.rows;
  const collectedCount = loaded.mine.length + loaded.bookmarks.filter((b) => !b.autoFromMistake).length;
  const isWeak = (r: (typeof data)[number]) => r.expr.isMarkedDifficult || (r.state?.weakness ?? 0) >= WEAK_THRESHOLD;
  const q = query.trim().toLowerCase();
  const rows = data
    .filter((r) => (filter === 'weak' ? isWeak(r) : filter === 'favorite' ? r.expr.isFavorite : true))
    .filter((r) => !q || r.expr.text.toLowerCase().includes(q) || r.expr.meaningKo.includes(q))
    .sort((a, b) => (b.state?.weakness ?? 0) - (a.state?.weakness ?? 0));

  return (
    <div>
      <PageHeader title="표현 노트" description="여러 영상에서 배운 표현과 내가 모은 표현(내 청크 · 북마크)을 한곳에서 보고 고쳐요." />

      <div ref={flipRef} className="mb-4 scroll-mt-4">
        <Card className="space-y-3 p-4" data-testid="note-flip-box">
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-auto min-w-0">
              <p className="font-extrabold">🃏 한→영 뒤집어 보기</p>
              <p className="text-xs text-muted">내 청크 · 북마크 · ☆ 즐겨찾기 표현 {loaded.flip.cards.length}장 · 한 번에 {FLIP_LIMIT}장씩 (약 1분)</p>
            </div>
            <Button size="sm" variant={flip ? 'secondary' : 'primary'} onClick={() => setFlip(!flip)} aria-pressed={flip} data-testid="note-flip-toggle">
              {flip ? '닫기' : '🃏 시작'}
            </Button>
          </div>
          {flip && (
            <FlipDeck
              prefix="note-flip"
              limit={FLIP_LIMIT}
              cards={loaded.flip.cards.map((c) => ({ id: c.id, en: c.en, ko: c.ko, koIsLine: c.koIsLine, tag: FLIP_SOURCE_LABEL[c.source], example: c.example }))}
              skipped={loaded.flip.skipped + loaded.flip.tooLong}
              skippedLabel={loaded.flip.tooLong ? (loaded.flip.skipped ? '뜻이 없거나 한 문장씩 나눌 수 없는 표현' : '한 문장씩 나눌 수 없는 긴 대사') : '뜻이 없는 표현'}
              onComplete={() => {
                setFlipDone(true);
                void speakStore.mark(toDateKey(new Date()), 'flip', 'done');
              }}
            />
          )}
          {flip && flipDone && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-ok-soft px-4 py-3" data-testid="note-flip-done">
              <p className="mr-auto text-sm font-semibold text-ok">✓ 오늘의 코스 ‘1분 뒤집기’ 완료!</p>
              <LinkButton to="/" size="sm" data-testid="note-flip-next">
                홈에서 다음 코스 ›
              </LinkButton>
            </div>
          )}
        </Card>
      </div>

      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex gap-1.5" role="tablist">
          {(
            [
              ['all', '전체', data.length],
              ['weak', '취약', data.filter(isWeak).length],
              ['favorite', '즐겨찾기', data.filter((r) => r.expr.isFavorite).length],
              ['mine', '✍️ 내가 모은', collectedCount],
            ] as const
          ).map(([k, label, n]) => (
            <button
              key={k}
              role="tab"
              aria-selected={filter === k}
              onClick={() => setFilter(k)}
              data-testid={`note-tab-${k}`}
              className={`h-9 rounded-full px-3.5 text-sm font-semibold transition-colors ${
                filter === k ? 'bg-ink text-white' : 'border border-line bg-surface text-muted hover:text-ink'
              }`}
            >
              {label} <span className="opacity-70">{n}</span>
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="표현 또는 뜻 검색"
          aria-label="표현 검색"
          className="h-10 rounded-xl border border-line bg-surface px-3 text-[15px] outline-none focus:border-brand sm:ml-auto sm:w-60"
        />
      </div>

      {filter === 'mine' ? (
        <CollectedList mine={loaded.mine} bookmarks={loaded.bookmarks} query={query} />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState title="해당하는 표현이 없어요" />
        </Card>
      ) : (
        <ul className="grid gap-2.5 md:grid-cols-2">
          {rows.map(({ expr, state }) => (
            <li key={expr.id}>
              <Card className="h-full p-4">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="en text-[17px] font-bold">{expr.text}</p>
                    <p className="text-sm text-muted">{expr.meaningKo}</p>
                  </div>
                  <FavoriteButton
                    active={expr.isFavorite}
                    label={expr.text}
                    onToggle={async () => {
                      await repos.expressions.setFavorite(expr.id, !expr.isFavorite);
                      toast(expr.isFavorite ? '즐겨찾기에서 해제했어요' : '즐겨찾기에 추가했어요');
                    }}
                  />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  {state ? (
                    <>
                      <Badge tone={weaknessTone(state.weakness)}>취약도 {state.weakness}</Badge>
                      <span>
                        정답 {state.correctCount} · 오답 {state.wrongCount} · 연속 {state.streak}
                      </span>
                      <span>· 다음 복습 {relativeDayLabel(state.nextReviewAt)}</span>
                    </>
                  ) : (
                    <Badge>학습 기록 없음</Badge>
                  )}
                  <span>· 출처 영상 {new Set(expr.sourceRefs.map((r) => r.videoId)).size}개</span>
                </div>
                <DifficultToggle
                  checked={expr.isMarkedDifficult}
                  onChange={async (checked) => {
                    await repos.expressions.setMarkedDifficult(expr.id, checked);
                    toast(checked ? '어려운 표현으로 표시했어요' : '어려운 표현 표시를 해제했어요');
                  }}
                />
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 저장 완료 전에도 즉시 반영되는(낙관적 업데이트) 체크박스. 저장 실패 시 원래 값으로 되돌린다. */
function DifficultToggle({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => Promise<void> }) {
  const [local, setLocal] = useState(checked);
  useEffect(() => setLocal(checked), [checked]);
  return (
    <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-sm text-muted select-none">
      <input
        type="checkbox"
        checked={local}
        onChange={async (e) => {
          const next = e.target.checked;
          setLocal(next);
          try {
            await onChange(next);
          } catch {
            setLocal(!next);
          }
        }}
        className="size-4 accent-[var(--color-danger)]"
      />
      어렵다고 표시
    </label>
  );
}
