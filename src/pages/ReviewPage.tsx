import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { syncMistakeLines } from '@/services/bookmarks';
import { bookmarkStore, contentStore, mistakeStore, reviewItemStore } from '@/repositories';
import { missingExamples } from '@/services/bookmarks/bookmarkCoach';
import { ExamplesMaker } from '@/components/review/ExamplesMaker';
import { Button, LinkButton } from '@/components/ui/Button';
import { ReviewItemList } from '@/components/review/ReviewItemList';
import { dueReviewItems } from '@/services/reviewItems';
import { useLiveData } from '@/hooks/useLiveData';
import { dialogueReviewSchedule, reviewDateLabel, todaySentence, type DialogueReviewItem } from '@/services/dialogueReview';
import { RECOMMENDED_INTERVAL_DAYS } from '@/services/scheduler';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, SectionTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Loading } from '@/components/ui/Loading';
import { Icon } from '@/components/ui/Icon';

/**
 * 복습 탭 (복습 · 북마크 문장 · 틀린 표현 보관함을 하나로)
 * - 대화문: 암기를 마친 날부터 1·3·7·14·30일 뒤 (평가·기록은 대화문 암기 화면에서)
 * - 오늘의 복습 게임(4라운드) · 실전 영작 · 내 문장 보관함(북마크 + 틀린 표현)
 */
export function ReviewPage() {
  const sched = useLiveData(async () => dialogueReviewSchedule(await contentStore.readReviewInput()), []);
  // 홈 '더 해보기 › 추가 훈련' → #extra 로 열고 그 위치로
  const { hash } = useLocation();
  const extraRef = useRef<HTMLDetailsElement>(null);
  const loadedForExtra = !!sched;
  useEffect(() => {
    if (hash === '#extra' && loadedForExtra && extraRef.current) {
      extraRef.current.open = true;
      extraRef.current.scrollIntoView({ block: 'start' });
    }
  }, [hash, loadedForExtra]);
  const marks = useLiveData(() => bookmarkStore.list(), []);
  const notes = useLiveData(() => bookmarkStore.notes(), []);
  const items = useLiveData(() => reviewItemStore.list(), []);
  const openMistakes = useLiveData(async () => (await mistakeStore.list()).filter((m) => !m.resolvedAt).length, []);
  // 보관함의 '✗ 이 줄 틀렸어요'도 북마크 복습에 + 통합 보관함 맞추기 (AI 호출 없음)
  useEffect(() => {
    void syncMistakeLines().catch(() => undefined);
  }, []);
  if (!sched || !marks || !notes || !items || openMistakes === undefined) return <Loading />;
  const dueItems = dueReviewItems(items);
  const noExamples = missingExamples(marks, notes);
  const { due, upcoming } = sched;
  const canPlay = items.length > 0 || due.length > 0;

  return (
    <div className="space-y-6" data-testid="review-page">
      <PageHeader title="복습" description="외운 대화문과 내가 모은 문장(📌 북마크 · 🔥 틀린 표현)을 망각곡선에 맞춰 다시 꺼내 봐요." />

      <div className="grid grid-cols-3 gap-2" data-testid="review-summary">
        <SummaryTile label="오늘 대화문" value={due.length} />
        <SummaryTile label="오늘 문장" value={dueItems.length} />
        <SummaryTile label="보관함 전체" value={items.length} />
      </div>

      <section>
        <SectionTitle action={<span className="text-sm text-muted">{due.length}개</span>}>오늘 복습할 대화문</SectionTitle>
        {due.length === 0 ? (
          <Card className="p-4 text-sm text-muted">
            {upcoming.length ? (
              <>
                오늘 복습할 대화문은 없어요. 다음 복습: <b className="text-ink">{reviewDateLabel(upcoming[0].dueAt)}</b> · {upcoming[0].label}
              </>
            ) : (
              '아직 복습할 대화문이 없어요. 대화문을 5단계까지 외우면 복습 일정이 자동으로 잡혀요.'
            )}
          </Card>
        ) : (
          <>
            <p className="mb-2 font-semibold">{todaySentence(due)}</p>
            <Card className="divide-y divide-line">
              {due.map((x) => (
                <ReviewRow key={x.dialogue.id} x={x} />
              ))}
            </Card>
          </>
        )}
      </section>

      <section data-testid="review-items">
        <SectionTitle action={<span className="text-sm text-muted">{items.length}개</span>}>내 문장 보관함</SectionTitle>
        <p className="mb-3 text-sm text-muted">북마크한 문장과 틀린 문장이 한곳에 모여요. 같은 줄은 하나로 합쳐 📌 북마크와 🔥 틀린 횟수를 함께 보여 줘요.</p>
        {noExamples.length > 0 && <ExamplesMaker count={noExamples.length} />}
        <ReviewItemList items={items} />
      </section>

      {upcoming.length > 0 && (
        <section>
          <SectionTitle action={<span className="text-sm text-muted">{upcoming.length}개</span>}>다가오는 복습 일정</SectionTitle>
          <Card className="divide-y divide-line" data-testid="review-upcoming">
            {upcoming.slice(0, 30).map((x) => (
              <ReviewRow key={x.dialogue.id} x={x} upcoming />
            ))}
          </Card>
        </section>
      )}

      <details ref={extraRef} id="extra" className="group" data-testid="extra-training">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-2xl border border-line bg-surface px-4 py-3 text-sm font-bold text-muted hover:text-ink" data-testid="extra-training-toggle">
          <span className="transition-transform group-open:rotate-90">▸</span> ➕ 추가 훈련 <span className="font-semibold text-subtle">· 복습 게임 · 실전 영작</span>
        </summary>
        <div className="mt-3 space-y-3">
        <Card className="space-y-3 border-brand/40 bg-brand-soft/40 p-5" data-testid="review-game">
          <div>
            <p className="text-lg font-extrabold">🎮 오늘의 복습 게임</p>
            <p className="text-sm text-muted">
              대화문 스피드 체크 → 속마음 트리거 퀴즈(5초) → 핵심 Chunk 3연타 → AI 친구와 보스전. 통과하면 숙련도가 오르고 다음 복습일이 자동으로 정해져요.
            </p>
            <p className="mt-1 text-sm font-semibold" data-testid="review-game-counts">
              오늘 대화문 {due.length}개 · 오늘 문장 {dueItems.length}개{dueItems.length < 3 && items.length > dueItems.length ? ' (부족하면 보관함 문장으로 채워요)' : ''}
            </p>
          </div>
          {canPlay ? (
            <LinkButton to="/review/game" size="lg" className="w-full" data-testid="review-game-start">
              오늘의 복습 게임 시작
            </LinkButton>
          ) : (
            <>
              <Button size="lg" className="w-full" disabled data-testid="review-game-start">
                오늘의 복습 게임 시작
              </Button>
              <p className="text-xs text-muted">대화문에서 영어를 드래그해 📌 북마크하거나, 암기할 때 ✗ 틀린 곳을 표시하면 게임을 시작할 수 있어요.</p>
            </>
          )}
        </Card>
          <Card className="flex flex-wrap items-center gap-3 p-4">
            <div className="min-w-0 flex-1">
              <p className="font-bold">틀린 표현으로 실전 영작 5문제</p>
              <p className="text-sm text-muted">많이 틀리고 아직 못 맞힌 표현부터 새 문장으로 나와요.</p>
            </div>
            {openMistakes > 0 ? (
              <LinkButton to="/practice?from=box" size="sm" variant="secondary" data-testid="box-practice">
                영작 시작
              </LinkButton>
            ) : (
              <Button size="sm" disabled>
                영작 시작
              </Button>
            )}
          </Card>
        </div>
      </details>

      <details className="group">
        <summary className="cursor-pointer text-sm font-bold text-muted">복습 간격 규칙 보기</summary>
        <Card className="mt-2 p-4 text-sm text-muted">
          <div className="flex flex-wrap items-center gap-1.5">
            {RECOMMENDED_INTERVAL_DAYS.map((d, i) => (
              <span key={d} className="flex items-center gap-1.5">
                <span className="rounded-lg bg-canvas px-2.5 py-1 font-semibold text-ink ring-1 ring-line">{d === 0 ? '암기 완료' : `${d}일 후`}</span>
                {i < RECOMMENDED_INTERVAL_DAYS.length - 1 && <Icon name="chevronRight" className="size-3.5 text-subtle" />}
              </span>
            ))}
          </div>
          <ul className="mt-3 list-disc space-y-1 pl-5">
            <li>
              복습 단위는 <b className="text-ink">통합 대화문 전체</b>예요. 대화문 암기 화면의 5단계 ‘보지 않고 말하기’로 떠올려 본 뒤 평가해요.
            </li>
            <li>
              <b className="text-ink">잘 기억했어요</b> → 다음 간격으로 (30일 뒤부터는 최대 180일까지 늘어나요)
            </li>
            <li>
              <b className="text-ink">헷갈렸어요</b> → 간격을 줄여 조금 일찍 다시 복습
            </li>
            <li>
              <b className="text-ink">다시 외워야 해요</b> → 처음 간격부터, 오늘 한 번 더 복습
            </li>
          </ul>
        </Card>
      </details>
    </div>
  );
}

function SummaryTile({ label, value }: { label: string; value: number }) {
  return (
    <Card className="px-3 py-3 text-center">
      <p className="text-2xl font-extrabold tabular-nums">{value}</p>
      <p className="text-xs font-semibold text-muted">{label}</p>
    </Card>
  );
}

function ReviewRow({ x, upcoming = false }: { x: DialogueReviewItem; upcoming?: boolean }) {
  return (
    <Link to={`/dialogues/${x.dialogue.id}/memorize`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas" data-testid={upcoming ? 'review-upcoming-row' : 'review-due-row'}>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{x.label}</p>
        <p className="truncate text-xs text-muted">{x.dialogue.title}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <Badge tone={upcoming ? 'neutral' : 'brand'}>{x.reviewNo}번째 복습</Badge>
        <span className="text-[11px] text-subtle">{upcoming ? reviewDateLabel(x.dueAt) : x.overdueDays > 0 ? `${x.overdueDays}일 지남` : '오늘'}</span>
      </div>
    </Link>
  );
}
