import { useRef, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react';

/**
 * 문장 속 '누를 수 있는 글자' (빈칸·틀림 표시 단어·✨ 표현)
 *
 * <button>으로 만들면 크롬·사파리에서 그 단어 위에서 시작한 드래그가 글자 선택이 아니라
 * '누름'으로 처리돼서, 드래그만 했는데 단어가 ✗ 표시되거나 북마크 선택이 시작되지 않았다.
 * 그래서 글자는 그대로 선택할 수 있는 <span>으로 두고, 진짜 '톡 누름'일 때만 onTap을 부른다.
 * - 누른 자리에서 8px 넘게 움직였으면(드래그) 무시
 * - 누름이 끝났을 때 글자가 선택돼 있으면(드래그·길게 눌러 선택) 무시
 *
 * 주의: tabIndex를 주면(=포커스를 받을 수 있으면) 크롬은 그 글자에서 드래그 선택을 시작하지 않는다.
 * <button>이 드래그를 막던 것도 같은 이유라서, 여기서는 일부러 tabIndex를 두지 않는다.
 */

const MOVE_PX = 8;

export function hasTextSelection(): boolean {
  if (typeof window === 'undefined') return false;
  const sel = window.getSelection();
  return !!sel && !sel.isCollapsed && sel.toString().trim().length > 0;
}

export function TapText({
  onTap,
  children,
  className = '',
  style,
  title,
  ariaLabel,
  ariaPressed,
  testId,
}: {
  onTap: () => void;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  title?: string;
  ariaLabel?: string;
  ariaPressed?: boolean;
  testId?: string;
}) {
  const down = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: PointerEvent) => {
    down.current = { x: e.clientX, y: e.clientY };
  };
  const onClick = (e: MouseEvent) => {
    const start = down.current;
    down.current = null;
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_PX) return;
    if (hasTextSelection()) return;
    onTap();
  };
  return (
    <span
      role="button"
      className={`cursor-pointer select-text ${className}`}
      style={style}
      title={title}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      data-testid={testId}
      onPointerDown={onPointerDown}
      onClick={onClick}
    >
      {children}
    </span>
  );
}
