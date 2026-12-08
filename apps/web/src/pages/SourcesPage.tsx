import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SourceDto, WatchTargetDto, WatchTargetType } from '@painradar/shared';
import { Play, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../api/client';
import { ErrorBanner, LoadingSkeleton, UpdatedAgo } from '../components/QueryFeedback';
import { useToast } from '../components/Toast';

interface JobRunDto {
  id: string;
  queue: string;
  jobName: string;
  targetId: string | null;
  status: 'running' | 'completed' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  stats: { fetched: number; newCount: number; failed: number };
  error: string | null;
}

type ConfigurableSourceName =
  | 'hn'
  | 'stackexchange'
  | 'googlesheets'
  | 'appstore'
  | 'discourse'
  | 'cfpb'
  | 'youtube'
  | 'bluesky';

const DEFAULT_TYPE_BY_SOURCE: Record<ConfigurableSourceName, WatchTargetType> = {
  hn: 'keyword',
  stackexchange: 'site',
  googlesheets: 'sheet',
  appstore: 'app',
  discourse: 'forum',
  cfpb: 'filter',
  youtube: 'keyword',
  bluesky: 'keyword',
};

const TARGET_PLACEHOLDER_BY_SOURCE: Record<ConfigurableSourceName, string> = {
  hn: 'is there a tool',
  stackexchange: 'workplace or stackoverflow:saas',
  googlesheets: 'https://docs.google.com/spreadsheets/d/...',
  appstore: 'us:584606479 (country:appId)',
  discourse: 'https://community.shopify.com/latest.json or rss:https://...',
  cfpb: 'product=Debt collection or search=hidden fee',
  youtube: 'keyword or channel ID (UC...)',
  bluesky: 'why is there no app',
};

export function SourcesPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [sourceName, setSourceName] = useState<ConfigurableSourceName>('hn');
  const [type, setType] = useState<WatchTargetType>('keyword');
  const [value, setValue] = useState('');
  const [frequencyMinutes, setFrequencyMinutes] = useState(360);
  const [bulkLines, setBulkLines] = useState('');

  const sourcesQuery = useQuery({
    queryKey: ['sources'],
    queryFn: () => apiFetch<{ sources: SourceDto[] }>('/sources'),
  });

  const targetsQuery = useQuery({
    queryKey: ['targets'],
    queryFn: () => apiFetch<{ targets: WatchTargetDto[] }>('/targets'),
  });

  const jobsQuery = useQuery({
    queryKey: ['jobs'],
    queryFn: () => apiFetch<{ jobs: JobRunDto[] }>('/jobs'),
    refetchInterval: 5000,
  });

  const toggleSource = useMutation({
    mutationFn: ({ name, enabled }: { name: string; enabled: boolean }) =>
      apiFetch(`/sources/${name}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['sources'] });
      toast.success(`${vars.name} ${vars.enabled ? 'enabled' : 'disabled'}`);
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to toggle source'),
  });

  const createTarget = useMutation({
    mutationFn: () =>
      apiFetch('/targets', {
        method: 'POST',
        body: JSON.stringify({
          sourceName,
          type,
          value,
          frequencyMinutes,
          enabled: true,
        }),
      }),
    onSuccess: () => {
      setValue('');
      void queryClient.invalidateQueries({ queryKey: ['targets'] });
      toast.success('Watch target added');
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to create watch target'),
  });

  const bulkCreate = useMutation({
    mutationFn: () =>
      apiFetch<{ totalLines: number; createdCount: number }>('/targets/bulk', {
        method: 'POST',
        body: JSON.stringify({
          sourceName,
          type,
          lines: bulkLines,
          frequencyMinutes,
        }),
      }),
    onSuccess: (data) => {
      setBulkLines('');
      void queryClient.invalidateQueries({ queryKey: ['targets'] });
      toast.success(`Added ${data.createdCount} watch target(s)`);
    },
    onError: (err: Error) => toast.error(err.message || 'Bulk import failed'),
  });

  const toggleTarget = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiFetch(`/targets/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['targets'] }),
  });

  const deleteTarget = useMutation({
    mutationFn: (id: string) => apiFetch(`/targets/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['targets'] }),
  });

  const runTarget = useMutation({
    mutationFn: (id: string) => apiFetch(`/targets/${id}/run`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['sources'] });
      toast.success('Target sync queued');
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to queue target'),
  });

  const runSource = useMutation({
    mutationFn: (name: string) => apiFetch(`/sources/${name}/run`, { method: 'POST' }),
    onSuccess: (_data, name) => {
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['sources'] });
      toast.success(`${name} sync queued`);
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to run connector'),
  });

  const latestJobByTarget = new Map<string, JobRunDto>();
  for (const job of jobsQuery.data?.jobs ?? []) {
    if (job.targetId && !latestJobByTarget.has(job.targetId)) {
      latestJobByTarget.set(job.targetId, job);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Sources & Watch Targets
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Configure read-only connectors, watch queries, and trigger manual fetches.
          </p>
        </div>
        <UpdatedAgo
          dataUpdatedAt={sourcesQuery.dataUpdatedAt}
          isFetching={sourcesQuery.isFetching || jobsQuery.isFetching}
          onRefresh={() => {
            void sourcesQuery.refetch();
            void targetsQuery.refetch();
            void jobsQuery.refetch();
          }}
        />
      </header>

      {sourcesQuery.isLoading && <LoadingSkeleton label="Loading connectors..." />}
      {sourcesQuery.isError && (
        <ErrorBanner
          message={(sourcesQuery.error as Error).message || 'Failed to load sources'}
          onRetry={() => void sourcesQuery.refetch()}
        />
      )}
      {runSource.isError && (
        <ErrorBanner message={(runSource.error as Error).message || 'Failed to run connector'} />
      )}

      {/* Connectors */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {(sourcesQuery.data?.sources ?? []).map((src) => (
          <div
            key={src.name}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold uppercase text-sm text-slate-900 dark:text-slate-100">
                {src.name}
              </span>
              <button
                type="button"
                onClick={() => toggleSource.mutate({ name: src.name, enabled: !src.enabled })}
                className={`px-2.5 py-1 rounded-full text-xs font-medium ${
                  src.enabled
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {src.enabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
              <div>Status: {src.lastStatus}</div>
              {src.idleReason && (
                <div className="text-amber-700 dark:text-amber-300">
                  Reason: {src.idleReason}
                </div>
              )}
              <div>Items (7d): {src.itemsLast7d ?? 0}</div>
              <div>
                Items last run:{' '}
                {src.lastFetchedCount !== null && src.lastFetchedCount !== undefined
                  ? src.lastFetchedCount
                  : '—'}
              </div>
              {src.quota?.remaining !== undefined && (
                <div>Quota remaining: {src.quota.remaining}</div>
              )}
              <div>
                Last run: {src.lastRunAt ? new Date(src.lastRunAt).toLocaleString() : 'Never'}
              </div>
              <div>
                Last success:{' '}
                {src.lastSuccessAt ? new Date(src.lastSuccessAt).toLocaleString() : 'Never'}
              </div>
              {src.lastError && <div className="text-red-600 dark:text-red-400">{src.lastError}</div>}
            </div>
            <div className="pt-1">
              <button
                type="button"
                disabled={runSource.isPending || !src.enabled}
                onClick={() => runSource.mutate(src.name)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                {runSource.isPending && runSource.variables === src.name
                  ? 'Queuing...'
                  : 'Run now'}
              </button>
            </div>
          </div>
        ))}
      </section>

      {/* Add Watch Target */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Add Watch Target
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) createTarget.mutate();
          }}
          className="flex flex-wrap gap-3 items-end"
        >
          <div>
            <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Source</label>
            <select
              value={sourceName}
              onChange={(e) => {
                const next = e.target.value as ConfigurableSourceName;
                setSourceName(next);
                setType(DEFAULT_TYPE_BY_SOURCE[next]);
              }}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="hn">Hacker News</option>
              <option value="stackexchange">Stack Exchange</option>
              <option value="googlesheets">Google Sheets</option>
              <option value="appstore">Apple App Store</option>
              <option value="discourse">Discourse / Forum RSS</option>
              <option value="cfpb">CFPB Complaints</option>
              <option value="youtube">YouTube Comments</option>
              <option value="bluesky">Bluesky</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Type</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as WatchTargetType)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="keyword">Keyword</option>
              <option value="tag">HN Tag</option>
              <option value="site">SE Site (:tags)</option>
              <option value="sheet">Google Sheet URL</option>
              <option value="app">App Store (country:id)</option>
              <option value="forum">Forum (.json / rss:)</option>
              <option value="filter">CFPB Filter</option>
              <option value="channel">YouTube Channel/Playlist</option>
            </select>
          </div>
          <div className="flex-1 min-w-[200px]">
            <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
              Target Value
            </label>
            <input
              type="text"
              required
              placeholder={TARGET_PLACEHOLDER_BY_SOURCE[sourceName]}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
              Freq (min)
            </label>
            <input
              type="number"
              min={60}
              max={10080}
              value={frequencyMinutes}
              onChange={(e) => setFrequencyMinutes(Number(e.target.value))}
              className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={createTarget.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-medium"
          >
            <Plus className="w-4 h-4" />
            Add Target
          </button>
        </form>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (bulkLines.trim()) bulkCreate.mutate();
          }}
          className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2"
        >
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
            Bulk Import Targets (one per line for {sourceName} / {type})
          </label>
          <div className="flex gap-2 items-start">
            <textarea
              rows={2}
              value={bulkLines}
              onChange={(e) => setBulkLines(e.target.value)}
              placeholder="workplace&#10;startups&#10;money"
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
            />
            <button
              type="submit"
              disabled={bulkCreate.isPending}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Bulk Add
            </button>
          </div>
        </form>
      </section>

      {/* Targets Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Source</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Target</th>
              <th className="px-4 py-3">Freq</th>
              <th className="px-4 py-3">Latest Job</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {(targetsQuery.data?.targets ?? []).map((t) => {
              const latestJob = latestJobByTarget.get(t.id);
              return (
                <tr key={t.id}>
                  <td className="px-4 py-3 uppercase text-xs font-medium">{t.sourceName}</td>
                  <td className="px-4 py-3 text-xs">{t.type}</td>
                  <td className="px-4 py-3 font-medium">{t.value}</td>
                  <td className="px-4 py-3 text-xs">{t.frequencyMinutes}m</td>
                  <td className="px-4 py-3 text-xs">
                    {latestJob ? (
                      <span>
                        {latestJob.status} ({latestJob.stats.newCount} new /{' '}
                        {latestJob.stats.fetched} fetched)
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => runTarget.mutate(t.id)}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Play className="w-3 h-3" />
                      Run now
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleTarget.mutate({ id: t.id, enabled: !t.enabled })}
                      className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs"
                    >
                      {t.enabled ? 'Pause' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${t.value}`}
                      onClick={() => deleteTarget.mutate(t.id)}
                      className="p-1 text-red-600 hover:text-red-700"
                    >
                      <Trash2 className="w-4 h-4 inline" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
