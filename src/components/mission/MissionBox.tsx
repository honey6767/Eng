import { useState, type ReactNode } from 'react';
import { formLabel, parseMarks, patternOf, plainOf, randomMission, randomSituation, type Mission } from '@/services/mission/mission';
import { speakEnglish, ttsSupported } from '@/hooks/useSpeech';

/**
 * 3단 랜덤 변형 미션 (뒤집기 카드 · 바로 말하기 ② 공용, AI 없음)
 * 배지 3개(시제·형태 / 필수 패턴 / 연결고리) + ↻ 다른 조합 + 몰입 안내 · 상황극 태그 + 힌트 예문 보기.
 * testid: `${prefix}-mission`(data-pattern·data-link·data-form) · `-mission-next` · `-situation` · `-example-toggle` · `-example` · `-example-fixed` · `-example-slot` · `-example-ko`
 */
export function MissionBox({ prefix, initial, compact = false, children }: { prefix: string; initial?: Mission; compact?: boolean; children?: ReactNode }) {
  const [mission, setMission] = useState<Mission>(() => initial ?? randomMission());
  const [situation, setSituation] = useState(() => randomSituation());
  const [open, setOpen] = useState(false);
  const p = patternOf(mission.example.pattern);
  const chip = `rounded-full font-bold ${compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm'}`;
  const again = () => {
    setMission(randomMission(Math.random, { exampleId: mission.example.id, patterns: [mission.example.pattern] }));
    setSituation((s) => randomSituation(Math.random, s));
    setOpen(false);
  };

  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'}>
      <div className="flex flex-wrap items-center gap-1.5" data-testid={`${prefix}-mission`} data-pattern={mission.example.pattern} data-link={mission.example.link} data-form={mission.form} data-tense={mission.tense}>
        <span className={`${chip} bg-info-soft text-info`} data-testid={`${prefix}-mission-form`}>
          🕐 {formLabel(mission)}
        </span>
        <span className={`${chip} bg-butter text-butter-ink`} title={p.hint} data-testid={`${prefix}-mission-pattern`}>
          🧩 <span className="en">{p.label}</span>
        </span>
        <span className={`${chip} bg-ok-soft text-ok`} data-testid={`${prefix}-mission-link`}>
          🔗 <span className="en">{mission.example.link}</span> · {mission.example.combo}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            again();
          }}
          className="rounded-full px-2 py-1 text-xs font-bold text-brand hover:bg-brand-soft"
          aria-label="다른 조합으로 바꾸기"
          data-testid={`${prefix}-mission-next`}
        >
          ↻ 다른 조합
        </button>
      </div>
      <p className={`${compact ? 'text-xs' : 'text-sm'} text-muted`}>
        <span className="text-subtle">{p.hint}</span>
        <br />
        오늘의 일기처럼, 실제로 나에게 있었던 일로 한 문장만 말해 보세요.{' '}
        <span className="rounded-full border border-line bg-surface px-2 py-0.5 font-semibold whitespace-nowrap text-ink" data-testid={`${prefix}-situation`}>
          🎭 {situation}
        </span>
      </p>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        aria-expanded={open}
        className={`font-bold text-brand ${compact ? 'text-xs' : 'text-sm'}`}
        data-testid={`${prefix}-example-toggle`}
      >
        {open ? '힌트 예문 접기' : '💡 힌트 예문 보기'}
      </button>
      {open && (
        <div className="space-y-1.5 rounded-xl bg-surface px-3 py-2.5" data-testid={`${prefix}-example`} onClick={(e) => e.stopPropagation()}>
          <p className={`en leading-relaxed ${compact ? 'text-[15px]' : 'text-[17px]'}`}>
            <MarkedSentence en={mission.example.en} prefix={prefix} />
            {ttsSupported() && (
              <button type="button" className="ml-1.5 align-middle text-sm" onClick={() => speakEnglish(plainOf(mission.example.en))} aria-label="예문 듣기">
                🔊
              </button>
            )}
          </p>
          <p className="text-sm text-muted" data-testid={`${prefix}-example-ko`}>
            {mission.example.ko}
          </p>
          <p className="text-xs text-subtle">강조된 틀은 그대로 두고, [ ] 부분을 방금 본 청크와 내 이야기로 바꿔 말해 보세요!</p>
          {children}
        </div>
      )}
    </div>
  );
}

/** {뼈대}는 굵은 빨간 글씨, [바꿔 끼울 부분]은 [ ]로 묶은 기본 글씨 */
export function MarkedSentence({ en, prefix }: { en: string; prefix: string }) {
  return (
    <>
      {parseMarks(en).map((part, i) =>
        part.kind === 'fixed' ? (
          <b key={i} className="font-extrabold text-[#d92d20]" data-testid={`${prefix}-example-fixed`}>
            {part.text}
          </b>
        ) : part.kind === 'slot' ? (
          <span key={i} className="font-normal text-ink" data-testid={`${prefix}-example-slot`}>
            [{part.text}]
          </span>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}
