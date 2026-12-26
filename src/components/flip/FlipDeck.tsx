import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { MISSIONS, missionExamples } from '@/services/notebook/notebook';

export interface FlipDeckCard {
  id: string;
  en: string;
  ko: string;
  /** 앞면 뜻이 그 표현이 들어 있던 줄의 해석 */
  koIsLine?: boolean;
  /** 카드 아래 작은 출처 표시 (예: 내 청크) */
  tag?: string;
  /** 저장된 원문 예문 (있을 때만 '예문 보기'에 함께) */
  example?: { en: string; ko?: string };
}

const randomMission = (not = -1) => {
  const pool = MISSIONS.map((_, i) => i).filter((i) => i !== not);
  return pool[Math.floor(Math.random() * pool.length)];
};

const shuffled = (ids: string[]) => {
  const a = [...ids];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/**
 * 🃏 한→영 뒤집어 보기 (AI 없음) — 한국어 뜻만 보이는 카드, 탭하면 영어.
 * limit가 있으면 섞은 순서에서 그만큼만 보여 주고 🔀 섞기로 다른 카드를 뽑는다.
 */
export function FlipDeck({
  cards,
  skipped = 0,
  skippedLabel = '뜻을 안 적은 표현',
  limit,
  prefix = 'flip',
  onComplete,
}: {
  cards: FlipDeckCard[];
  skipped?: number;
  skippedLabel?: string;
  limit?: number;
  prefix?: string;
  /** 보이는 카드를 모두 한 번씩 뒤집으면 (한 번만) */
  onComplete?: () => void;
}) {
  const [order, setOrder] = useState<string[]>(() => shuffled(cards.map((c) => c.id)));
  const [opened, setOpened] = useState<string[]>([]);
  // 정답을 본 카드마다 변형 미션 1개 (↻로 바꾸기) · 예문 펼침
  const [mission, setMission] = useState<Record<string, number>>({});
  const [exOpen, setExOpen] = useState<string[]>([]);
  const shown = useMemo(() => {
    const rank = new Map(order.map((id, i) => [id, i]));
    const all = [...cards].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
    return limit ? all.slice(0, limit) : all;
  }, [cards, order, limit]);
  const reshuffle = () => {
    setOrder(shuffled(cards.map((c) => c.id)));
    setOpened([]);
    setMission({});
    setExOpen([]);
  };
  const flipCard = (id: string, on: boolean) => {
    setOpened((o) => (on ? o.filter((x) => x !== id) : [...o, id]));
    if (!on) setSeen((x) => (x.includes(id) ? x : [...x, id]));
    if (!on && mission[id] === undefined) setMission((m) => ({ ...m, [id]: randomMission() }));
    if (on) setExOpen((e) => e.filter((x) => x !== id));
  };
  const more = !!limit && cards.length > limit;
  // 한 번이라도 뒤집어 본 카드 — 다 보면 onComplete
  const [seen, setSeen] = useState<string[]>([]);
  const completed = useRef(false);
  const allSeen = shown.length > 0 && shown.every((c) => seen.includes(c.id));
  useEffect(() => {
    if (allSeen && !completed.current) {
      completed.current = true;
      onComplete?.();
    }
  }, [allSeen, onComplete]);

  if (!cards.length)
    return (
      <p className="rounded-xl bg-canvas px-4 py-3 text-sm text-muted" data-testid={`${prefix}-empty`}>
        뜻이 있는 표현이 아직 없어요. 표현에 한국어 뜻을 적어 두면 카드로 나와요.
        {skipped > 0 && (
          <span data-testid={`${prefix}-skipped`}>
            {' '}
            ({skippedLabel} {skipped}개)
          </span>
        )}
      </p>
    );

  return (
    <div className="space-y-2" data-testid={prefix}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-xs text-subtle">
          한국어 뜻을 보고 영어를 떠올린 뒤 카드를 탭해요 · 뒤집은 카드 <b data-testid={`${prefix}-count`}>{opened.length}</b>/{shown.length}
          {more && <span> (전체 {cards.length}장 중)</span>}
          {allSeen && (
            <b className="text-ok" data-testid={`${prefix}-complete`}>
              {' '}
              · ✓ 다 봤어요
            </b>
          )}
          {skipped > 0 && (
            <span data-testid={`${prefix}-skipped`}>
              {' '}
              · {skippedLabel} {skipped}개는 빠져요
            </span>
          )}
        </p>
        <Button size="sm" variant="ghost" onClick={reshuffle} data-testid={`${prefix}-shuffle`}>
          {more ? `🔀 다른 ${limit}장` : '🔀 섞기'}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setOpened([]);
            setExOpen([]);
          }}
          data-testid={`${prefix}-reset`}
        >
          모두 가리기
        </Button>
      </div>
      <ul className="grid items-start gap-2 sm:grid-cols-2">
        {shown.map((c) => {
          const on = opened.includes(c.id);
          const mi = mission[c.id];
          const m = mi === undefined ? null : MISSIONS[mi];
          const ex = exOpen.includes(c.id);
          return (
            <li key={c.id} className={`overflow-hidden rounded-2xl border transition ${on ? 'border-brand bg-brand-soft/50' : 'border-line bg-surface hover:border-brand'}`}>
              <button
                type="button"
                onClick={() => flipCard(c.id, on)}
                className="flex min-h-[76px] w-full flex-col items-start justify-center px-4 py-3 text-left"
                data-testid={`${prefix}-card`}
                data-open={on ? '1' : '0'}
                aria-label={on ? `${c.ko} — ${c.en}` : `${c.ko} — 탭해서 영어 보기`}
              >
                <span className={on ? 'text-sm text-muted' : 'text-[16px] font-semibold'}>{c.ko}</span>
                {c.koIsLine && !on && <span className="text-[11px] text-subtle">(이 문장 속 표현)</span>}
                {on ? <span className="en mt-0.5 text-[17px] font-bold text-brand">{c.en}</span> : <span className="mt-0.5 text-xs text-subtle">탭해서 영어 보기{c.tag ? ` · ${c.tag}` : ''}</span>}
              </button>
              {on && m && (
                <div className="space-y-1.5 border-t border-brand/20 px-4 py-2.5" data-testid={`${prefix}-mission`} data-kind={m.kind}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full bg-butter px-2.5 py-1 text-xs font-bold text-butter-ink" data-testid={`${prefix}-mission-label`}>
                      🎯 {m.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setMission((x) => ({ ...x, [c.id]: randomMission(mi) }));
                      }}
                      className="grid size-8 place-items-center rounded-full text-base text-subtle hover:bg-surface hover:text-ink"
                      aria-label="다른 미션으로 바꾸기"
                      title="다른 미션"
                      data-testid={`${prefix}-mission-next`}
                    >
                      ↻
                    </button>
                    <button
                      type="button"
                      onClick={() => setExOpen((e) => (ex ? e.filter((x) => x !== c.id) : [...e, c.id]))}
                      className="ml-auto rounded-full px-2.5 py-1 text-xs font-bold text-brand hover:bg-surface"
                      aria-expanded={ex}
                      data-testid={`${prefix}-example-toggle`}
                    >
                      {ex ? '예문 접기' : '예문 보기'}
                    </button>
                  </div>
                  {ex && (
                    <div className="space-y-1 text-sm" data-testid={`${prefix}-example`}>
                      <ul className="space-y-0.5">
                        {missionExamples(m.kind, c.en).map((t) => (
                          <li key={t} className="en text-ink" data-testid={`${prefix}-example-pattern`}>
                            {t}
                          </li>
                        ))}
                      </ul>
                      <p className="text-[11px] text-subtle">(패턴 예시 — 동사 모양·어순은 표현에 맞게 바꿔 말해요)</p>
                      {c.example && (
                        <p className="rounded-lg bg-surface px-2.5 py-1.5 text-xs" data-testid={`${prefix}-example-source`}>
                          <span className="font-semibold text-subtle">원문 예문 · </span>
                          <span className="en text-ink">{c.example.en}</span>
                          {c.example.ko && <span className="text-muted"> — {c.example.ko}</span>}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
