import { useState } from 'react';
import { fetchMissingExamples } from '@/services/bookmarks/bookmarkCoach';
import { coachDeps } from '@/services/bookmarks';
import { useToast } from '@/hooks/useToast';
import { Button } from '@/components/ui/Button';

/** Chunk 설명·상황 예문이 없는 북마크 문장 → 사용자가 누를 때만 Gemini 요청 1회 (최대 10문장 묶음) */
export function ExamplesMaker({ count }: { count: number }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetchMissingExamples(coachDeps);
      if (r.ok) toast(r.count ? `Chunk 설명·상황 예문을 만들었어요 (${r.count}문장)` : '이미 만들어 두었어요', 'success');
      else setErr(r.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-line-strong px-3 py-2.5 text-sm" data-testid="examples-maker">
      <p className="min-w-0 flex-1 text-muted">
        Chunk 설명·상황 예문이 없는 북마크 문장 {count}개 <span className="text-subtle">· Gemini 무료 한도 안에서 요청 1회 (한 번에 최대 10문장)</span>
        {err && (
          <span className="mt-1 block text-danger" data-testid="examples-error">
            {err}
          </span>
        )}
      </p>
      <Button size="sm" variant="soft" disabled={busy} onClick={() => void run()} data-testid="examples-make">
        {busy ? '만드는 중… (보통 30초~2분)' : '✨ Chunk·예문 만들기'}
      </Button>
    </div>
  );
}
