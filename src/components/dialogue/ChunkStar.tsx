import { bookmarkStore, collectedMerge, poolStore, repos } from '@/repositories';
import { normKey } from '@/repositories/mistakeStore';
import { useLiveData } from '@/hooks/useLiveData';
import { useToast } from '@/hooks/useToast';
import { chunkSaveText, collectedKeys } from '@/services/notebook/notebook';
import { Icon } from '@/components/ui/Icon';
import type { DialogueChunkUsage } from '@/types/models';

/** 내가 모은 표현 (내 청크 · 북마크 · 즐겨찾기) — 바뀌면 자동으로 다시 읽는다 */
export function useCollected() {
  return useLiveData(async () => {
    const [mine, bookmarks, favorites] = await Promise.all([poolStore.listChunks(), bookmarkStore.list(), repos.expressions.list()]);
    return { keys: collectedKeys({ mine, bookmarks, favorites }), mineIdByKey: new Map(mine.map((c) => [normKey(c.en), c.id])) };
  }, []);
}

/**
 * 사용한 Chunk ☆ (AI 없음) — 누르면 그 Chunk(배운 뼈대 우선)와 뜻을 내 청크 리스트에 저장, ★를 다시 누르면 뺀다.
 * 북마크·즐겨찾기에 이미 있는 표현도 ★로 보여 겹쳐 저장하지 않는다.
 */
export function ChunkStar({ usage, collected }: { usage: Pick<DialogueChunkUsage, 'text' | 'usedAs' | 'meaningInContext'>; collected: ReturnType<typeof useCollected> }) {
  const toast = useToast();
  const text = chunkSaveText(usage);
  const keys = [normKey(text), normKey(chunkSaveText({ text: '', usedAs: usage.usedAs }))].filter(Boolean);
  const mineId = keys.map((k) => collected?.mineIdByKey.get(k)).find(Boolean);
  const saved = !!mineId || keys.some((k) => collected?.keys.has(k));
  if (!text || !collected) return null;

  const toggle = async () => {
    if (mineId) {
      await poolStore.removeChunk(mineId);
      toast('내 청크 리스트에서 뺐어요 (사용 기록은 그대로)');
      return;
    }
    if (saved) {
      toast('이미 북마크·즐겨찾기에 있는 표현이에요 — 표현 노트에서 고칠 수 있어요');
      return;
    }
    const r = await poolStore.addChunk(text, usage.meaningInContext ?? '');
    await collectedMerge.reconcile();
    toast(r.ok ? `내 청크 리스트에 저장했어요 · ${text}` : r.reason === 'exists' ? '이미 내 청크 리스트에 있어요' : '저장할 수 없는 표현이에요');
  };

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      aria-pressed={saved}
      aria-label={saved ? `${text} — 저장됨${mineId ? ', 누르면 내 청크에서 빼기' : ''}` : `${text} 내 청크에 저장`}
      title={saved ? (mineId ? '내 청크에서 빼기' : '이미 모아 둔 표현') : '내 청크에 저장'}
      className={`ml-auto grid size-9 shrink-0 place-items-center rounded-full transition-colors hover:bg-black/5 ${saved ? 'text-[#e0a92a]' : 'text-subtle'}`}
      data-testid="chunk-star"
      data-saved={saved ? '1' : '0'}
      data-text={text}
    >
      <Icon name="star" className="size-5" fill={saved ? 'currentColor' : 'none'} />
    </button>
  );
}
