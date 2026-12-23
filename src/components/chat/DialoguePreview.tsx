import type { Dialogue } from '@/types/models';

/** 대화문 미리 보기 (외우기에 저장 전) — 핵심 Chunk는 노란 표시 · 오늘의 수다 원어민 버전 / 내 표현 대화문 */
export function DialoguePreview({ d, testid = 'chat-polished', label = '✨ 원어민 버전' }: { d: Dialogue; testid?: string; label?: string }) {
  return (
    <div className="space-y-3 rounded-2xl border-2 border-brand/30 bg-brand-soft/20 p-4" data-testid={testid}>
      <div>
        <p className="text-xs font-bold text-brand">{label}</p>
        <p className="text-lg font-extrabold" data-testid={`${testid}-title`}>
          {d.title}
        </p>
        {d.situation && <p className="text-sm text-muted">{d.situation}</p>}
      </div>
      <ol className="space-y-2.5" data-testid={`${testid}-lines`}>
        {d.lines.map((l) => (
          <li key={l.id} className="flex items-start gap-2.5">
            <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold text-white ${l.speaker === 'A' ? 'bg-ink/80' : 'bg-brand'}`}>{l.speaker === 'A' ? '친' : '나'}</span>
            <div className="min-w-0">
              <p className="en text-[16px] leading-relaxed">
                {l.segments.map((s, i) => (
                  <span key={i} className={s.kind === 'key' ? 'rounded bg-key px-0.5 font-semibold text-key-ink' : ''}>
                    {i > 0 && !/^[.,!?;:]/.test(s.text) ? ' ' : ''}
                    {s.text}
                  </span>
                ))}
              </p>
              <p className="text-sm text-muted">{l.korean}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="space-y-1.5" data-testid={`${testid}-chunks`}>
        <p className="text-xs font-bold text-subtle">핵심 표현 {d.chunkUsages?.length ?? 0}개</p>
        <ul className="flex flex-wrap gap-1.5">
          {(d.chunkUsages ?? []).map((u) => (
            <li key={u.learningItemId} className="rounded-full bg-key px-3 py-1 text-sm">
              <span className="en font-semibold text-key-ink">{u.text}</span>
              {u.meaningInContext && <span className="ml-1 text-muted">{u.meaningInContext}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
