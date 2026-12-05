import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet } from 'react-router-dom';
import { en } from '@painradar/shared';
import { apiFetch } from '../api/client';
import {
  Bell,
  Brain,
  Compass,
  Database,
  FlaskConical,
  Kanban,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Radar,
  Search,
  Settings,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../store/auth';

const navItems = [
  { to: '/', label: en.nav.dashboard, icon: LayoutDashboard },
  { to: '/explore', label: en.nav.explore, icon: Compass },
  { to: '/clusters', label: en.nav.clusters, icon: Layers },
  { to: '/brain', label: 'Brain', icon: Brain },
  { to: '/problem-log', label: en.nav.problemLog, icon: Kanban },
  { to: '/notifications', label: en.nav.notifications, icon: Bell },
  { to: '/sources', label: en.nav.sources, icon: Database },
  { to: '/import', label: en.nav.manualImport, icon: Upload },
  { to: '/golden-set', label: 'Golden Set', icon: FlaskConical },
  { to: '/settings', label: en.nav.settings, icon: Settings },
];

export function Layout() {
  const { user, logout } = useAuth();
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const [mobileOpen, setMobileOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const notifBadgeQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<{ unreadCount: number }>('/notifications'),
    refetchInterval: 60_000,
  });
  const unreadCount = notifBadgeQuery.data?.unreadCount ?? 0;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const renderLinks = (onNavigate?: () => void) =>
    navItems.map((item) => {
      const Icon = item.icon;
      return (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === '/'}
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
              isActive
                ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/60'
            }`
          }
        >
          <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">{item.label}</span>
          {item.to === '/notifications' && unreadCount > 0 && (
            <span className="rounded-full bg-indigo-600 text-white px-1.5 py-0.5 text-[10px] font-semibold">
              {unreadCount}
            </span>
          )}
        </NavLink>
      );
    });

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-slate-50 dark:bg-slate-950">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-60 md:flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex items-center gap-2.5 px-2 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="p-1.5 rounded-lg bg-indigo-600 text-white">
            <Radar className="w-5 h-5" aria-hidden="true" />
          </div>
          <span className="font-semibold text-slate-900 dark:text-slate-100">{en.app.name}</span>
        </div>

        <nav aria-label="Main navigation" className="mt-4 flex-1 space-y-1">
          {renderLinks()}
        </nav>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="px-2 text-xs text-slate-500 dark:text-slate-400 truncate">
            {user?.email}
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>{en.app.logout}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-full bg-white dark:bg-slate-900 p-4 flex flex-col">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {en.app.name}
              </span>
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setMobileOpen(false)}
                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav aria-label="Mobile navigation" className="mt-4 flex-1 space-y-1">
              {renderLinks(() => setMobileOpen(false))}
            </nav>
            <button
              type="button"
              onClick={() => void logout()}
              className="mt-4 flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>{en.app.logout}</span>
            </button>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur px-4 py-2.5">
          <button
            type="button"
            aria-label="Open navigation menu"
            onClick={() => setMobileOpen(true)}
            className="md:hidden p-1.5 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="relative flex-1 max-w-xl">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              aria-label="Global search"
              placeholder={en.app.searchPlaceholder}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <button
            type="button"
            aria-label={dark ? en.app.themeLight : en.app.themeDark}
            onClick={() => setDark((d) => !d)}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </header>

        <main className="flex-1 p-4 md:p-6 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
