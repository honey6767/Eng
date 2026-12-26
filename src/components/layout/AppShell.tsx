import { lineFix } from '@/repositories';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { Icon } from '@/components/ui/Icon';
import { Toki } from '@/components/brand/Toki';
import { QuickAddButton } from '@/components/layout/QuickAdd';
import { MOBILE_TABS, MORE_PATHS, NAV_ITEMS, REVIEW_PATHS, SECONDARY_NAV } from './navItems';
import { Link } from 'react-router-dom';
import { startAutoSync } from '@/services/sync';
import { relativeSyncLabel, useSyncView } from '@/components/settings/SyncPanel';
import { SelectionSaver } from '@/components/bookmarks/SelectionSaver';

/** 사이드바 아래: 학습 기록이 어디에 저장되는지 */
function SyncNote() {
  const { meta, running } = useSyncView();
  const on = !!meta?.joined && !meta.needsRejoin;
  return (
    <Link to="/settings#sync" className="mt-auto block rounded-2xl bg-canvas p-3 text-xs leading-relaxed text-muted hover:text-ink" data-testid="sync-note">
      {on
        ? meta.lastError
          ? '동기화하지 못했어요 · 눌러서 확인'
          : `학습 기록을 다른 기기와 동기화해요 · ${running ? '동기화 중…' : relativeSyncLabel(meta.lastSyncAt)}`
        : meta?.needsRejoin
          ? '동기화를 다시 연결해야 해요 · 눌러서 확인'
          : '학습 기록은 이 기기의 브라우저에만 저장돼요 · 기기 간 동기화 켜기'}
    </Link>
  );
}

function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <Toki stage="kid" size={36} />
      <div className="leading-tight">
        <p className="en text-[15px] font-extrabold tracking-tight text-ink">My English Study</p>
        <p className="text-[11px] text-subtle">대화문으로 외우는 영어 회화</p>
      </div>
    </div>
  );
}

const navClass = (active: boolean, size: 'lg' | 'sm' = 'lg') =>
  `flex items-center gap-3 rounded-2xl px-3.5 transition-colors ${size === 'lg' ? 'h-12 text-[15px] font-bold' : 'h-10 text-sm font-semibold'} ${
    active ? 'bg-brand-soft text-brand-strong' : 'text-muted hover:bg-canvas hover:text-ink'
  }`;

export function AppShell() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    // #위치가 있으면 그 화면이 직접 스크롤한다 (예: 홈 → 영상 목록)
    if (!hash) window.scrollTo(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  // 앱 준비가 끝난 뒤(이 화면이 보일 때) 자동 동기화 시작 — 켜지 않은 기기는 아무것도 보내지 않는다
  useEffect(() => startAutoSync(), []);
  // 알려 준 잘못된 해석 바로잡기 (정확히 같은 문장만 · 이미 고쳤으면 아무것도 안 함)
  useEffect(() => {
    void lineFix.applyKnownFixes().catch(() => undefined);
  }, []);

  const isActive = (to: string) => (to === '/' ? pathname === '/' : to === '/review' ? REVIEW_PATHS.some((p) => pathname.startsWith(p)) : pathname.startsWith(to));

  return (
    <div className="min-h-dvh lg:flex">
      {/* 넓은 화면(iPad 가로·PC) 사이드바 */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col overflow-y-auto border-r border-line bg-surface px-4 py-6 lg:flex">
        <div className="flex items-center justify-between gap-2">
          <Logo />
          <QuickAddButton testId="quick-add-side" />
        </div>
        <nav className="mt-7 flex flex-col gap-4" aria-label="주 메뉴">
          <div className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.to === '/'} className={({ isActive: a }) => navClass(item.to === '/review' ? isActive(item.to) : a)}>
                <Icon name={item.icon} className="size-5" />
                {item.label}
              </NavLink>
            ))}
          </div>
          {SECONDARY_NAV.map((group) => (
            <div key={group.title} className="flex flex-col gap-0.5 border-t border-line pt-3">
              <p className="px-3.5 pb-1 text-xs font-bold text-subtle">{group.title}</p>
              {group.items.map((item) => (
                <NavLink key={item.to} to={item.to} className={({ isActive: a }) => navClass(a, 'sm')}>
                  <Icon name={item.icon} className="size-4.5" />
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <SyncNote />
      </aside>

      <div className="min-w-0 flex-1">
        {/* 좁은 화면 상단 바 */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-canvas/90 px-4 backdrop-blur sm:px-6 lg:hidden">
          <Logo />
          <QuickAddButton />
        </header>

        <main className="mx-auto w-full max-w-5xl px-4 pt-5 pb-32 sm:px-6 sm:pt-7 lg:px-10 lg:pt-10 lg:pb-16">
          <Outlet />
        </main>
        <SelectionSaver />
      </div>

      {/* 좁은 화면(iPad 세로 포함) 하단 탭 */}
      <nav aria-label="하단 메뉴" className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur lg:hidden">
        <ul className="mx-auto flex max-w-2xl">
          {MOBILE_TABS.map((tab) => {
            const active = tab.to === '/more' ? MORE_PATHS.some((p) => pathname.startsWith(p)) : isActive(tab.to);
            return (
              <li key={tab.to} className="flex-1">
                {/* NavLink는 자기 주소일 때만 aria-current를 붙이므로, 묶인 경로(복습·더보기)까지 맞게 표시하려고 Link */}
                <Link
                  to={tab.to}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-14 flex-col items-center justify-center gap-0.5 pt-2 pb-1 text-xs font-bold ${
                    active ? 'text-brand' : 'text-subtle'
                  }`}
                >
                  <Icon name={tab.icon} className="size-6" />
                  {tab.short ?? tab.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
