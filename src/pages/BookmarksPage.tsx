import { useState } from 'react';
import { Link } from 'react-router-dom';
import { bookmarkStore, repos } from '@/repositories';
import type { BookmarkItem } from '@/repositories/bookmarkStore';
import { bookmarkExercise, checkBookmarkAnswer, dueBookmarks, type BookmarkCheck } from '@/services/bookmarks/bookmarkReview';
import { reviewDateLabel } from '@/services/dialogueReview';
import { RATING_LABEL_KO } from '@/services/scheduler';
import { useLiveData } from '@/hooks/useLiveData';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, SectionTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';
import { EmptyState } from '@/components/ui/EmptyState';
import { createId } from '@/utils/id';
import { toDateKey } from '@/utils/date';
import type { Rating } from '@/types/models';

const LEVEL_LABEL = { 1: '빈칸 70%', 2: '전체 영작' } as const;

/**
 * 북마크 문장 — 대화문에서 드래그해 저장한 문장을 복습 주기에 맞춰 영작으로 복습한다.
 * 1단계 빈칸 70% → (확실히 외우면) 2단계 전체 영작(암기). 2단계에서 틀리면 다시 1단계.
 */
export function BookmarksPage() {
  const items = useLiveData(() => bookmarkStore.list(), []);
  const toast = useToast();
  const confirm = useConfirm();
  const [session, setSession] = useState<{ ids: string[]; index: number; ratings: Rating[] } | null>(null);
  if (!items) return <Loading />;
  const due = dueBookmarks(items);
  const next = items
    .filter((x) => !due.includes(x) && x.review.nextReviewAt)
    .sort((a, b) => (a.review.nextReviewAt ?? '').localeCompare(b.review.nextReviewAt ?? ''))[0];

  if (session) {
    const byId = new Map(items.map((x) => [x.id, x]));
    if (session.index >= session.ids.length)
      return (
        <div className="space-y-5" data-testid="bookmarks-page">
          <PageHeader title="북마크 문장 영작 복습" />
          <Card className="space-y-3 p-5" data-testid="bookmark-summary">
            <p className="text-2xl font-extrabold">
              {session.ratings.filter((r) => r === 'easy').length} / {session.ids.length} 확실히 외웠어요
            </p>
            <p className="text-sm text-muted">
              겨우 기억 {session.ratings.filter((r) => r === 'hard').length} · 틀림 {session.ratings.filter((r) => r === 'wrong').length} — 틀린 문장은 10분 뒤, 나머지는 복습 간격에 맞춰 다시 나와요.
            </p>
            <Button onClick={() => setSession(null)} data-testid="bookmark-done">
              목록으로
            </Button>
          </Card>
        </div>
      );
    const item = byId.get(session.ids[session.index]);
    if (!item)
      return (
        <div className="space-y-5" data-testid="bookmarks-page">
          <Card className="space-y-3 p-5">
            <p className="text-sm text-muted">이 문장은 지워졌어요.</p>
            <Button onClick={() => setSession({ ...session, index: session.index + 1, ratings: session.ratings })}>다음 문장</Button>
          </Card>
        </div>
      );
    return (
      <div className="space-y-5" data-testid="bookmarks-page">
        <PageHeader title="북마크 문장 영작 복습" action={<Button size="sm" variant="ghost" onClick={() => setSession(null)}>그만하기</Button>} />
        <BookmarkQuestion
          key={`${item.id}|${session.index}`}
          item={item}
          no={session.index + 1}
          total={session.ids.length}
          onRated={(r) => setSession((s) => (s ? { ...s, index: s.index + 1, ratings: [...s.ratings, r] } : s))}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="bookmarks-page">
      <PageHeader title="북마크 문장" description="대화문에서 드래그해 저장한 문장이에요. 복습 주기에 맞춰 영작으로 나와요 — 빈칸 70%로 시작해서, 확실히 외우면 전체 영작(암기)으로." />

      <Card className="flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <p className="font-bold" data-testid="bookmark-due-count">
            오늘 영작 복습 {due.length}개
          </p>
          <p className="text-sm text-muted">
            {due.length ? `빈칸 70% ${due.filter((x) => x.level === 1).length}개 · 전체 영작 ${due.filter((x) => x.level === 2).length}개` : next ? `다음 복습: ${reviewDateLabel(next.review.nextReviewAt)}` : '저장한 문장이 생기면 바로 오늘 복습에 나와요.'}
          </p>
        </div>
        <Button disabled={!due.length} onClick={() => setSession({ ids: due.map((x) => x.id), index: 0, ratings: [] })} data-testid="bookmark-start">
          영작 복습 시작
        </Button>
      </Card>

      <Card className="p-4 text-sm text-muted">
        <b className="text-ink">저장하는 법</b> · 대화문 화면이나 암기 화면에서 영어를 드래그해 고르면(아이패드는 길게 눌러 선택) 화면 아래에 <b className="text-ink">📌 북마크 문장으로 저장</b> 버튼이 떠요. 한 단어만 걸쳐도 단어 끝까지, 한국어는 빼고 영어만 저장해요.
      </Card>

      <section>
        <SectionTitle action={<span className="text-sm text-muted">{items.length}개</span>}>저장한 문장</SectionTitle>
        {items.length === 0 ? (
          <EmptyState icon="bookmark" title="아직 저장한 문장이 없어요">
            대화문에서 외우고 싶은 영어를 드래그해 저장해 보세요.
          </EmptyState>
        ) : (
          <Card className="divide-y divide-line" data-testid="bookmark-list">
            {items.map((x) => (
              <div key={x.id} className="flex items-start gap-3 px-4 py-3" data-testid="bookmark-row">
                <div className="min-w-0 flex-1">
                  <p className="en font-semibold">{x.text}</p>
                  {x.contextKo && <p className="text-sm text-muted">{x.contextKo}</p>}
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-subtle">
                    <Badge tone={x.level === 2 ? 'brand' : 'info'}>{LEVEL_LABEL[x.level]}</Badge>
                    <span>{due.includes(x) ? '오늘 복습' : `다음 ${reviewDateLabel(x.review.nextReviewAt)}`}</span>
                    {x.review.reviewCount > 0 && <span>· 복습 {x.review.reviewCount}회</span>}
                    {x.dialogueId && (
                      <Link to={`/dialogues/${x.dialogueId}`} className="truncate font-semibold text-brand">
                        · {x.dialogueTitle || '대화문'}
                      </Link>
                    )}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="bookmark-remove"
                  onClick={async () => {
                    const ok = await confirm({ title: '북마크 문장을 지울까요?', message: `“${x.text}” — 이 문장의 영작 복습 기록도 함께 지워져요. 대화문·학습 기록은 그대로예요.`, confirmLabel: '지우기', danger: true });
                    if (!ok) return;
                    await bookmarkStore.remove(x.id);
                    toast('북마크 문장을 지웠어요');
                  }}
                >
                  지우기
                </Button>
              </div>
            ))}
          </Card>
        )}
      </section>
    </div>
  );
}

function BookmarkQuestion({ item, no, total, onRated }: { item: BookmarkItem; no: number; total: number; onRated: (r: Rating) => void }) {
  const ex = bookmarkExercise(item);
  const [mine, setMine] = useState('');
  const [check, setCheck] = useState<BookmarkCheck | null>(null);
  const [saving, setSaving] = useState(false);
  const whole = item.contextEn === item.text || !ex.parts.some((p) => !p.target);

  const rate = async (r: Rating) => {
    setSaving(true);
    try {
      await bookmarkStore.rate(item.id, r);
      const now = new Date();
      await repos.studyLogs.add({ id: createId(), timestamp: now.toISOString(), date: toDateKey(now), activity: 'composition', itemType: 'sentence', itemId: item.id, rating: r, ...(check && mine.trim() ? { accuracy: check.ratio } : {}), isReview: true });
    } finally {
      setSaving(false);
    }
    onRated(r);
  };

  return (
    <Card className="space-y-4 p-5" data-testid="bookmark-question" data-level={item.level}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="brand">
          {no} / {total}
        </Badge>
        <Badge tone={item.level === 2 ? 'brand' : 'info'}>{item.level === 1 ? `빈칸 ${ex.hiddenWords}/${ex.totalWords}` : '전체 영작 (암기)'}</Badge>
      </div>
      <p className="text-xl leading-relaxed font-extrabold" data-testid="bookmark-prompt">
        {ex.promptKo || '(저장할 때 한국어 뜻이 없었어요 — 영어 문맥을 보고 떠올려 보세요)'}
      </p>
      <p className="en text-[17px] leading-loose" data-testid="bookmark-cloze">
        {ex.parts.map((p, i) =>
          !p.target ? (
            <span key={i} className="text-subtle">
              {p.text}
            </span>
          ) : p.hidden && !check ? (
            <span key={i} className="mx-0.5 inline-block rounded-md border-b-2 border-brand bg-brand-soft align-baseline" style={{ width: `${Math.max(2, p.text.length) * 0.62}em` }} data-testid="bookmark-blank">
              &nbsp;
            </span>
          ) : (
            <span key={i} className={`font-semibold ${p.hidden ? 'text-brand' : 'text-ink'}`}>
              {p.text}
            </span>
          ),
        )}
      </p>
      <textarea
        value={mine}
        onChange={(e) => setMine(e.target.value)}
        disabled={!!check}
        rows={3}
        lang="en"
        autoCapitalize="sentences"
        autoCorrect="off"
        spellCheck={false}
        placeholder={whole ? '문장 전체를 영어로 써 보세요 (말로만 해 봐도 돼요)' : '진하게 표시된 부분 전체를 영어로 써 보세요 (말로만 해 봐도 돼요)'}
        className="en w-full rounded-2xl border border-line bg-surface p-3 text-[17px] leading-relaxed outline-none focus:border-brand disabled:bg-canvas"
        data-testid="bookmark-input"
      />
      {!check ? (
        <Button onClick={() => setCheck(checkBookmarkAnswer(item.text, mine))} data-testid="bookmark-check">
          {mine.trim() ? '정답 확인' : '말로 해 봤어요 · 정답 보기'}
        </Button>
      ) : (
        <div className="space-y-3">
          <div className="rounded-2xl bg-ok-soft/60 p-3.5">
            <p className="text-xs font-bold text-ok">정답</p>
            <p className="en mt-1 text-[17px] leading-relaxed" data-testid="bookmark-answer">
              {mine.trim()
                ? check.words.map((w, i) => (
                    <span key={i} className={w.ok ? '' : 'rounded bg-danger-soft px-0.5 text-danger'}>
                      {i ? ' ' : ''}
                      {w.text}
                    </span>
                  ))
                : item.text}
            </p>
          </div>
          {mine.trim() && (
            <p className="text-sm text-muted" data-testid="bookmark-auto">
              정답 단어 {Math.round(check.ratio * 100)}% 맞음{check.words.some((w) => !w.ok) ? ' · 빨간 단어를 놓쳤어요' : ''} — 스스로 평가해 주세요
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {(['wrong', 'hard', 'easy'] as Rating[]).map((r) => (
              <Button key={r} variant={(mine.trim() ? check.suggest : 'easy') === r ? 'primary' : 'secondary'} disabled={saving} onClick={() => void rate(r)} data-testid={`bookmark-rate-${r}`}>
                {RATING_LABEL_KO[r]}
              </Button>
            ))}
          </div>
          <p className="text-xs text-subtle">
            {item.level === 1 ? '확실히 외웠어요 → 다음 복습부터 전체 영작(암기)' : '틀렸어요 → 다시 빈칸 70%부터'} · 틀리면 10분 뒤 다시 나와요
          </p>
        </div>
      )}
    </Card>
  );
}
