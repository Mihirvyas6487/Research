import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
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
  Skull,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../store/auth';
import { useTheme } from '../store/theme';

const navItems = [
  { to: '/', label: en.nav.dashboard, icon: LayoutDashboard },
  { to: '/explore', label: en.nav.explore, icon: Compass },
  { to: '/clusters', label: en.nav.clusters, icon: Layers },
  { to: '/brain', label: 'Brain', icon: Brain },
  { to: '/kill-log', label: 'Kill Log', icon: Skull },
  { to: '/problem-log', label: en.nav.problemLog, icon: Kanban },
  { to: '/notifications', label: en.nav.notifications, icon: Bell },
  { to: '/sources', label: en.nav.sources, icon: Database },
  { to: '/import', label: en.nav.manualImport, icon: Upload },
  { to: '/golden-set', label: 'Golden Set', icon: FlaskConical },
  { to: '/settings', label: en.nav.settings, icon: Settings },
];

export function Layout() {
  const { user, logout } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  interface GlobalSearchResponse {
    items: Array<{ id: string; title: string; source: string }>;
    painRecords: Array<{ id: string; painStatement: string; painIntensity: number }>;
    clusters: Array<{ id: string; title: string; score: number }>;
    briefs: Array<{ id: string; title: string; verdict: string | null }>;
    logEntries: Array<{ id: string; title: string; status: string }>;
  }

  const globalSearchQuery = useQuery({
    queryKey: ['global-search', debouncedQuery],
    enabled: debouncedQuery.length >= 2,
    queryFn: () =>
      apiFetch<GlobalSearchResponse>(`/search?q=${encodeURIComponent(debouncedQuery)}`),
  });

  const flatResults = useMemo(() => {
    const d = globalSearchQuery.data;
    if (!d) return [] as Array<{ key: string; group: string; label: string; sub: string; to: string }>;
    const list: Array<{ key: string; group: string; label: string; sub: string; to: string }> = [];
    for (const i of d.items) {
      list.push({
        key: `item-${i.id}`,
        group: 'Items',
        label: i.title,
        sub: i.source,
        to: `/explore?q=${encodeURIComponent(debouncedQuery)}`,
      });
    }
    for (const r of d.painRecords) {
      list.push({
        key: `rec-${r.id}`,
        group: 'Pain Records',
        label: r.painStatement,
        sub: `Pain ${r.painIntensity}/5`,
        to: `/explore?q=${encodeURIComponent(debouncedQuery)}`,
      });
    }
    for (const c of d.clusters) {
      list.push({
        key: `cl-${c.id}`,
        group: 'Clusters',
        label: c.title,
        sub: `Score ${c.score.toFixed(1)}`,
        to: `/clusters?q=${encodeURIComponent(debouncedQuery)}`,
      });
    }
    for (const b of d.briefs) {
      list.push({
        key: `br-${b.id}`,
        group: 'Briefs',
        label: b.title,
        sub: b.verdict ?? 'brief',
        to: `/brain/${b.id}`,
      });
    }
    for (const l of d.logEntries) {
      list.push({
        key: `log-${l.id}`,
        group: 'Problem Log',
        label: l.title,
        sub: l.status,
        to: '/problem-log',
      });
    }
    return list;
  }, [globalSearchQuery.data, debouncedQuery]);

  const notifBadgeQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<{ unreadCount: number }>('/notifications'),
    refetchInterval: 60_000,
  });
  const unreadCount = notifBadgeQuery.data?.unreadCount ?? 0;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileOpen) {
        setMobileOpen(false);
        return;
      }
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'SELECT'
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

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
            `flex items-center gap-2.5 min-h-[40px] rounded-lg px-3 py-2 text-sm font-medium transition ${
              isActive
                ? 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/70'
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
    <div className="h-screen overflow-hidden flex flex-col md:flex-row bg-slate-50 dark:bg-slate-950">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-60 md:shrink-0 md:flex-col h-full border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex items-center gap-2.5 px-2 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="p-1.5 rounded-lg bg-indigo-600 text-white">
            <Radar className="w-5 h-5" aria-hidden="true" />
          </div>
          <span className="font-semibold text-slate-900 dark:text-slate-100">{en.app.name}</span>
        </div>

        <nav aria-label="Main navigation" className="mt-4 flex-1 overflow-y-auto space-y-1">
          {renderLinks()}
        </nav>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="px-2 text-xs text-slate-600 dark:text-slate-300 truncate">
            {user?.email}
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full flex items-center gap-2 min-h-[40px] rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 transition"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>{en.app.logout}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div
            className="fixed inset-0 bg-slate-900/60"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-full h-full bg-white dark:bg-slate-900 p-4 flex flex-col shadow-xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {en.app.name}
              </span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileOpen(false)}
                className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <nav aria-label="Mobile navigation" className="mt-4 flex-1 overflow-y-auto space-y-1">
              {renderLinks(() => setMobileOpen(false))}
            </nav>
            <button
              type="button"
              onClick={() => void logout()}
              className="mt-4 flex items-center gap-2 min-h-[40px] rounded-lg px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>{en.app.logout}</span>
            </button>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header className="shrink-0 z-30 flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur px-4 py-2">
          <button
            type="button"
            aria-label="Open navigation menu"
            onClick={() => setMobileOpen(true)}
            className="md:hidden inline-flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>

          <div ref={searchContainerRef} className="relative flex-1 max-w-xl">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              aria-label="Global search"
              value={searchInput}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setSearchInput(e.target.value);
                setSearchOpen(true);
                setActiveIndex(-1);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchOpen(false);
                  searchInputRef.current?.blur();
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveIndex((prev) =>
                    flatResults.length === 0 ? -1 : (prev + 1) % flatResults.length,
                  );
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveIndex((prev) =>
                    flatResults.length === 0
                      ? -1
                      : (prev - 1 + flatResults.length) % flatResults.length,
                  );
                } else if (e.key === 'Enter' && activeIndex >= 0 && flatResults[activeIndex]) {
                  e.preventDefault();
                  navigate(flatResults[activeIndex]!.to);
                  setSearchOpen(false);
                }
              }}
              placeholder={en.app.searchPlaceholder}
              className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-1.5 text-sm text-slate-900 dark:text-slate-100"
            />
            {searchOpen && debouncedQuery.length >= 2 && (
              <div
                role="listbox"
                aria-label="Global search results"
                className="absolute left-0 right-0 mt-1 max-h-96 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg z-50 p-2 text-xs"
              >
                {globalSearchQuery.isLoading ? (
                  <div className="p-3 text-slate-600 dark:text-slate-300">Searching...</div>
                ) : globalSearchQuery.isError ? (
                  <div className="p-3 text-rose-700 dark:text-rose-300">
                    Search failed. Try again.
                  </div>
                ) : flatResults.length === 0 ? (
                  <div className="p-3 text-slate-600 dark:text-slate-300">
                    No results found for &ldquo;{debouncedQuery}&rdquo;.
                  </div>
                ) : (
                  flatResults.map((item, idx) => (
                    <button
                      key={item.key}
                      type="button"
                      role="option"
                      aria-selected={idx === activeIndex}
                      onClick={() => {
                        navigate(item.to);
                        setSearchOpen(false);
                      }}
                      className={`w-full min-h-[40px] text-left flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 ${
                        idx === activeIndex
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200'
                          : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate text-slate-900 dark:text-slate-100">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300">{item.group}</div>
                      </div>
                      <span className="shrink-0 text-[11px] text-slate-600 dark:text-slate-300">{item.sub}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            aria-label={isDark ? en.app.themeLight : en.app.themeDark}
            onClick={toggleTheme}
            className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
          >
            {isDark ? <Sun className="w-4 h-4" aria-hidden="true" /> : <Moon className="w-4 h-4" aria-hidden="true" />}
          </button>
        </header>

        <main className="flex-1 overflow-y-auto p-4 md:p-6">
          <div className="max-w-7xl w-full mx-auto">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
