import { useState } from 'react';
import { Link } from 'react-router-dom';
import { mistakeStore } from '@/repositories';
import type { MistakeItem } from '@/repositories/mistakeStore';
import { useLiveData } from '@/hooks/useLiveData';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, SectionTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button, LinkButton } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';
import { EmptyState } from '@/components/ui/EmptyState';

const KIND_LABEL: Record<MistakeItem['kind'], string> = { chunk: '★ Chunk', phrase: '✨ 표현', word: '단어', line: '문장 전체' };

/** 틀린 표현 보관함 — 암기 5단계·실전 영작에서 틀린 표현 */
export function MistakesPage() {
  const items = useLiveData(() => mistakeStore.list(), []);
  const [showDone, setShowDone] = useState(false);
  if (!items) return <Loading />;
  const open = items.filter((i) => !i.resolvedAt);
  const done = items.filter((i) => i.resolvedAt);

  return (
    <div className="space-y-6" data-testid="mistakes-page">
      <PageHeader title="틀린 표현 보관함" description="암기할 때 ✗ 표시한 표현과 실전 영작에서 틀린 표현이 모여요. 영작으로 다시 써 보며 복습해요." />

      <Card className="flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <p className="font-extrabold">보관함 표현으로 실전 영작 5문제</p>
          <p className="text-sm text-muted">많이 틀리고 아직 못 맞힌 표현부터 새 문장으로 나와요. 두 번 연속 맞히면 ‘다 외웠어요’로 옮길 수 있어요.</p>
        </div>
        {open.length > 0 ? (
          <LinkButton to="/practice?from=box" data-testid="box-practice">
            영작 시작
          </LinkButton>
        ) : (
          <Button disabled>영작 시작</Button>
        )}
      </Card>

      <section>
        <SectionTitle action={<span className="text-sm text-muted">{open.length}개</span>}>복습할 표현</SectionTitle>
        {open.length === 0 ? (
          <Card>
            <EmptyState icon="inbox" title="보관함이 비어 있어요">
              5단계 암기에서 정답을 본 뒤 틀린 곳을 한 번 더 누르면 여기에 담겨요.
            </EmptyState>
          </Card>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2" data-testid="mistake-list">
            {open.map((m) => (
              <MistakeCard key={m.id} item={m} />
            ))}
          </ul>
        )}
      </section>

      {done.length > 0 && (
        <section>
          <SectionTitle action={<Button size="sm" variant="ghost" onClick={() => setShowDone((v) => !v)}>{showDone ? '접기' : '펼치기'}</Button>}>다 외운 표현 {done.length}</SectionTitle>
          {showDone && (
            <ul className="grid gap-3 md:grid-cols-2" data-testid="mistake-done-list">
              {done.map((m) => (
                <MistakeCard key={m.id} item={m} />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function MistakeCard({ item: m }: { item: MistakeItem }) {
  const toast = useToast();
  const confirm = useConfirm();
  const where = [...m.steps.map((s) => `${s}단계`), ...(m.fromComposition ? ['영작'] : [])].join(' · ');
  return (
    <li>
      <Card className="flex h-full flex-col gap-2 p-4" data-testid="mistake-card">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={m.kind === 'chunk' ? 'key' : m.kind === 'phrase' ? 'info' : 'neutral'}>{KIND_LABEL[m.kind]}</Badge>
          <Badge tone="danger">틀림 {m.wrongCount}회</Badge>
          {m.rightStreak > 0 && <Badge tone="ok">영작 연속 정답 {m.rightStreak}</Badge>}
          {m.resolvedAt && <Badge tone="ok">다 외웠어요</Badge>}
        </div>
        {m.kind !== 'line' && (
          <p className="en text-lg leading-snug font-extrabold" data-testid="mistake-text">
            {m.text}
          </p>
        )}
        {m.meaningKo && m.kind !== 'line' && <p className="text-sm text-muted">{m.meaningKo}</p>}
        {m.sentenceEn && (
          <div className="rounded-xl bg-canvas p-2.5 text-sm">
            <p className="en leading-relaxed">{m.sentenceEn}</p>
            <p className="mt-0.5 text-muted">{m.sentenceKo}</p>
          </div>
        )}
        <p className="text-xs text-subtle">
          <Link to={`/dialogues/${m.dialogueId}/memorize`} className="underline decoration-dotted">
            {m.dialogueTitle}
          </Link>
          {where && ` · ${where}`}
        </p>
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          {m.resolvedAt ? (
            <Button size="sm" variant="secondary" onClick={() => void mistakeStore.setResolved(m.id, false)}>
              다시 복습하기
            </Button>
          ) : (
            <Button
              size="sm"
              variant={m.rightStreak >= 2 ? 'primary' : 'secondary'}
              onClick={async () => {
                await mistakeStore.setResolved(m.id, true);
                toast('다 외운 표현으로 옮겼어요');
              }}
              data-testid="mistake-resolve"
            >
              다 외웠어요
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              const ok = await confirm({ title: '보관함에서 지울까요?', message: `‘${m.kind === 'line' ? m.sentenceEn : m.text}’을(를) 보관함에서 지워요. 학습 기록은 그대로예요.`, confirmLabel: '지우기' });
              if (ok) await mistakeStore.remove(m.id);
            }}
          >
            지우기
          </Button>
        </div>
      </Card>
    </li>
  );
}
