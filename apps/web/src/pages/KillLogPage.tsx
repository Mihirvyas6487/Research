import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { KillLogDto } from '@painradar/shared';
import { Skull } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api/client';
import { ErrorBanner, LoadingSkeleton, UpdatedAgo } from '../components/QueryFeedback';

export function KillLogPage() {
  const [originFilter, setOriginFilter] = useState<'all' | 'human_kill' | 'auto_drop'>('all');

  const killLogQuery = useQuery({
    queryKey: ['kill-log', originFilter],
    queryFn: () => {
      const qs = originFilter === 'all' ? '' : `?origin=${originFilter}`;
      return apiFetch<{ killLog: KillLogDto[] }>(`/brain/kill-log${qs}`);
    },
  });

  const entries = killLogQuery.data?.killLog ?? [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Skull className="w-6 h-6 text-rose-600 dark:text-rose-400" />
            Kill Log
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Killed and auto-dropped ideas. Only human kills feed do-not-repropose in concept generation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Filter kill log by origin"
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value as 'all' | 'human_kill' | 'auto_drop')}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
          >
            <option value="all">All entries</option>
            <option value="human_kill">Human kills (do-not-repropose)</option>
            <option value="auto_drop">Auto-dropped (can be re-evaluated)</option>
          </select>
          <UpdatedAgo
            dataUpdatedAt={killLogQuery.dataUpdatedAt}
            isFetching={killLogQuery.isFetching}
            onRefresh={() => void killLogQuery.refetch()}
          />
        </div>
      </header>

      {killLogQuery.isLoading && <LoadingSkeleton label="Loading kill log..." />}
      {killLogQuery.isError && (
        <ErrorBanner
          message={(killLogQuery.error as Error).message || 'Failed to load kill log'}
          onRetry={() => void killLogQuery.refetch()}
        />
      )}

      {!killLogQuery.isLoading && entries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-sm text-slate-500">
          No kill-log entries yet. When a brief is killed or auto-dropped, it will appear here.
        </div>
      ) : (
        <div className="space-y-3">
          {entries.map((e) => (
            <article
              key={e.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      e.origin === 'human_kill'
                        ? 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300'
                        : 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {e.origin === 'human_kill'
                      ? 'human_kill'
                      : 'auto-dropped (can be re-evaluated)'}
                  </span>
                  {e.superseded && (
                    <span className="rounded-full bg-slate-200 dark:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                      superseded
                    </span>
                  )}
                  <span className="text-xs text-slate-500">
                    {new Date(e.createdAt).toLocaleDateString()}
                  </span>
                </div>
                <Link
                  to={e.briefUrl || `/brain/${e.briefId}`}
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Open Brief →
                </Link>
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {e.conceptOneLiner}
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300">{e.reason}</p>
              {e.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {e.tags.map((tag, idx) => (
                    <span
                      key={idx}
                      className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
