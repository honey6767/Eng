import { useEffect, useState } from 'react';
import { loadTodayChunks, usedChunk, type TodayChunks } from '@/services/speak';
import { randomSituation } from '@/services/mission/mission';

/**
 * 오늘의 수다 위 고정 띠 (AI 없음)
 * 📌 오늘 꼭 써먹을 청크 1~2개(눌러서 입력칸에 끼우기 · 보낸 말에 쓰면 ✓) + 🎭 한 줄 상황극 태그(↻)
 */
export function TodayChunkStrip({ said, onUse }: { said: string; onUse?: (chunk: string) => void }) {
  const [data, setData] = useState<TodayChunks | null>(null);
  const [situation, setSituation] = useState(() => randomSituation());
  useEffect(() => {
    let alive = true;
    void loadTodayChunks().then((d) => alive && setData(d));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="sticky top-14 z-20 space-y-2 rounded-2xl border border-line bg-surface/95 px-4 py-3 shadow-sm backdrop-blur lg:top-2" data-testid="chat-today">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-bold text-subtle">📌 오늘 꼭 써먹을 청크</span>
        {data === null ? (
          <span className="text-xs text-subtle">불러오는 중…</span>
        ) : data.chunks.length ? (
          data.chunks.map((c) => {
            const used = usedChunk(said, c.chunk);
            return (
              <button
                key={c.chunk}
                type="button"
                onClick={() => onUse?.(c.chunk)}
                disabled={!onUse}
                title={onUse ? '눌러서 입력칸에 넣기' : '주제를 고르면 눌러서 입력칸에 넣을 수 있어요'}
                className={`rounded-full px-3 py-1 text-sm transition ${used ? 'bg-ok-soft text-ok' : 'bg-key/60 text-ink hover:bg-key'} disabled:cursor-default`}
                data-testid="chat-today-chunk"
                data-used={used ? '1' : '0'}
              >
                {used && '✓ '}
                <span className="en font-semibold">{c.chunk}</span>
                {c.ko && <span className="ml-1 text-xs text-muted">{c.ko}</span>}
              </button>
            );
          })
        ) : (
          <span className="text-xs text-subtle" data-testid="chat-today-empty">
            대화문을 5단계로 외우면 그 표현이 여기 떠요
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className="rounded-full bg-butter px-3 py-1 font-bold text-butter-ink" data-testid="chat-situation">
          🎭 {situation}
        </span>
        <button type="button" onClick={() => setSituation((s) => randomSituation(Math.random, s))} className="rounded-full px-2 py-1 text-xs font-bold text-brand hover:bg-brand-soft" aria-label="다른 상황극" data-testid="chat-situation-next">
          ↻
        </button>
        {data?.dialogueTitle && data.chunks.length > 0 && <span className="text-xs text-subtle">· {data.dialogueTitle}에서</span>}
      </div>
    </div>
  );
}
