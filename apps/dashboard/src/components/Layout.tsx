import React, { useEffect, useState } from 'react';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  Target,
  Zap,
  History,
  CalendarClock,
  ScrollText,
  Settings,
  LogOut,
  Menu,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth.js';
import { LoadSentryMark } from './Logo.js';
import { DRAWER_LEFT_VARIANTS, MODAL_BACKDROP_VARIANTS, MOTION_SPRING } from '../lib/motion.js';
import { cn } from '../lib/utils.js';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/overview', label: 'Overview', icon: Activity },
  { to: '/targets', label: 'Targets', icon: Target },
  { to: '/tests/new', label: 'New Test', icon: Zap },
  { to: '/runs', label: 'Run History', icon: History },
  { to: '/schedules', label: 'Schedules', icon: CalendarClock },
  { to: '/audit', label: 'Audit Log', icon: ScrollText },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function Layout(): React.ReactElement {
  const { user, logout, isLoggingOut } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileMenuOpen]);

  const handleLogout = async () => {
    try {
      await logout();
      window.location.href = '/login';
    } catch {
      window.location.href = '/login';
    }
  };

  const activeLabel =
    NAV_ITEMS.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`))?.label ??
    'LoadSentry';

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex h-full flex-col bg-[#0b1120] text-slate-300">
      <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
        <Link to="/overview" className="flex items-center gap-3 text-white no-underline hover:no-underline">
          <LoadSentryMark size={32} />
          <div className="flex flex-col">
            <span className="text-[15px] font-bold tracking-tight text-white">LoadSentry</span>
            <span className="text-[11px] font-medium text-slate-400">Resilience Console</span>
          </div>
        </Link>
        {isMobile && (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Main navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.to || pathname.startsWith(`${item.to}/`);

          return (
            <Link
              key={item.to}
              to={item.to}
              className={cn(
                'relative flex min-h-[40px] items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] font-medium transition-colors no-underline hover:no-underline',
                isActive
                  ? 'text-white'
                  : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
              )}
            >
              {isActive && (
                <motion.span
                  layoutId={isMobile ? 'nav-active-pill-mobile' : 'nav-active-pill'}
                  transition={MOTION_SPRING.snappy}
                  className="absolute inset-0 rounded-lg bg-blue-600/95 shadow-sm"
                  aria-hidden="true"
                />
              )}
              <Icon className={cn('relative z-10 h-4 w-4 shrink-0', isActive ? 'text-white' : 'text-slate-400')} />
              <span className="relative z-10">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-white/[0.08] p-3.5 space-y-2.5">
        {user && (
          <div className="rounded-lg border border-white/[0.06] bg-white/[0.04] px-3 py-2">
            <div className="truncate text-xs font-medium text-white" title={user.email}>
              {user.email}
            </div>
            <div className="mt-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
              {user.role || 'operator'}
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={handleLogout}
          disabled={isLoggingOut}
          className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg border border-white/10 bg-transparent px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.07] hover:text-white disabled:opacity-50 cursor-pointer"
        >
          <LogOut className="h-4 w-4 shrink-0 text-slate-400" />
          <span>{isLoggingOut ? 'Signing out...' : 'Sign Out'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:sticky lg:top-0 lg:block lg:h-screen lg:w-[248px] lg:shrink-0 lg:border-r lg:border-slate-800/70">
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <motion.div
              variants={MODAL_BACKDROP_VARIANTS}
              initial="hidden"
              animate="visible"
              exit="exit"
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]"
              aria-hidden="true"
            />
            <motion.aside
              variants={DRAWER_LEFT_VARIANTS}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="fixed inset-y-0 left-0 w-[272px] max-w-[82vw] shadow-2xl"
              aria-label="Mobile navigation"
            >
              {renderSidebarContent(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Top Bar */}
        <header
          className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur-sm lg:hidden"
          style={{ paddingTop: 'env(safe-area-inset-top)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <LoadSentryMark size={26} />
              <span className="truncate text-sm font-semibold text-slate-900">{activeLabel}</span>
            </div>
          </div>
          {user && (
            <span className="hidden sm:inline-block truncate max-w-[160px] rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
              {user.email}
            </span>
          )}
        </header>

        <main className="mx-auto w-full max-w-[1380px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
