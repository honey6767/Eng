import { useState } from 'react';
import { bookmarkStore, poolStore } from '@/repositories';
import { quickAdd } from '@/repositories/quickAdd';
import { useToast } from '@/hooks/useToast';
import { Button } from '@/components/ui/Button';

/**
 * + 내 문장으로 저장 — 영어 + 한국어 뜻을 내 문장(내 청크 리스트 · 누적 복습함)에 바로 저장 (AI 없음)
 * 내 청크·북마크에 이미 있으면 저장하지 않고 알려 주고, 두 문장 이상이면 나눠 달라고 한다.
 */
export function SaveMineButton({
  en,
  ko,
  label = '+ 내 문장으로 저장',
  size = 'sm',
  variant = 'soft',
  className = '',
  testId = 'save-mine',
  onSaved,
}: {
  en: string;
  ko: string;
  label?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'primary' | 'secondary' | 'soft';
  className?: string;
  testId?: string;
  onSaved?: (en: string) => void;
}) {
  const toast = useToast();
  const [state, setState] = useState<{ for: string; how: 'saved' | 'exists' } | null>(null);
  const [busy, setBusy] = useState(false);
  const mine = state && state.for === `${en}|${ko}` ? state.how : null;

  const save = async () => {
    if (busy || mine) return;
    if (!en.trim()) return toast('영어 문장을 적어 주세요');
    if (!ko.trim()) return toast('한국어 뜻이 있어야 복습할 수 있어요 — 뜻을 적어 주세요');
    setBusy(true);
    const r = await quickAdd({ pool: poolStore, bookmarks: () => bookmarkStore.list() }, en, ko).finally(() => setBusy(false));
    if (r.ok) {
      setState({ for: `${en}|${ko}`, how: 'saved' });
      toast(`내 문장에 저장했어요 · 내일부터 복습에 나와요`);
      onSaved?.(r.en);
    } else if (r.reason === 'in_chunks' || r.reason === 'in_bookmarks') {
      setState({ for: `${en}|${ko}`, how: 'exists' });
      toast(`이미 ${r.reason === 'in_chunks' ? '내 문장' : '북마크'}에 있어요 (${r.text}) — 따로 저장하지 않았어요`);
    } else
      toast(r.reason === 'multi' ? '한 카드에는 한 문장만 — 문장을 나눠서 하나씩 저장해 주세요' : r.reason === 'too_long' ? '문장이 너무 길어요 — 짧게 줄여 주세요' : '영어 문장을 적어 주세요');
  };

  return (
    <Button size={size} variant={mine ? 'secondary' : variant} className={className} onClick={() => void save()} disabled={busy || !!mine} data-testid={testId} data-state={mine ?? 'idle'}>
      {mine === 'saved' ? '✓ 내 문장에 저장됨' : mine === 'exists' ? '이미 있어요' : label}
    </Button>
  );
}
