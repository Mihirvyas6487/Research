import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { DashboardSummaryDto, LlmUsageSummaryDto, SourceYieldRowDto, TimeseriesPointDto } from '@painradar/shared';
import { en } from '@painradar/shared';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ExternalLink } from 'lucide-react';
import { apiFetch } from '../api/client';
import { ErrorBanner, LoadingSkeleton, UpdatedAgo } from '../components/QueryFeedback';

interface FeedItemDto {
  id: string;
  itemId: string;
  who: string;
  problem: string;
  painLevel: number;
  payingSignal: string;
  evidenceQuote: string;
  source: string;
  sourceUrl: string;
  createdAt: string;
}

export function DashboardPage() {
  const [yieldWindow, setYieldWindow] = useState<'7d' | '30d'>('7d');

  const summaryQuery = useQuery({
    queryKey: ['dashboard-summary'],
    queryFn: () => apiFetch<DashboardSummaryDto>('/dashboard/summary'),
    refetchInterval: 60_000,
  });

  const timeseriesQuery = useQuery({
    queryKey: ['dashboard-timeseries'],
    queryFn: () => apiFetch<{ series: TimeseriesPointDto[] }>('/dashboard/timeseries?days=7'),
    refetchInterval: 60_000,
  });

  const feedQuery = useQuery({
    queryKey: ['dashboard-feed'],
    queryFn: () => apiFetch<{ feed: FeedItemDto[] }>('/dashboard/feed'),
    refetchInterval: 60_000,
  });

  const topClustersQuery = useQuery({
    queryKey: ['dashboard-top-clusters'],
    queryFn: () =>
      apiFetch<{ clusters: Array<{ id: string; title: string; score: number }> }>(
        '/dashboard/top-clusters',
      ),
    refetchInterval: 60_000,
  });

  const llmUsageQuery = useQuery({
    queryKey: ['llm-usage'],
    queryFn: () => apiFetch<LlmUsageSummaryDto>('/llm/usage'),
    refetchInterval: 60_000,
  });

  const yieldQuery = useQuery({
    queryKey: ['dashboard-yield'],
    queryFn: () =>
      apiFetch<{ yield7d: SourceYieldRowDto[]; yield30d: SourceYieldRowDto[] }>('/dashboard/yield'),
    refetchInterval: 60_000,
  });

  const yieldRows =
    yieldWindow === '7d' ? (yieldQuery.data?.yield7d ?? []) : (yieldQuery.data?.yield30d ?? []);

  const topClusterChartData = (topClustersQuery.data?.clusters ?? []).map((c) => ({
    ...c,
    shortLabel: c.title.length > 18 ? `${c.title.slice(0, 16)}…` : c.title,
  }));

  const tooltipContentStyle = {
    backgroundColor: 'var(--pr-tooltip-bg)',
    borderColor: 'var(--pr-tooltip-border)',
    color: 'var(--pr-tooltip-text)',
    borderRadius: '0.5rem',
    fontSize: '12px',
  };
  const tooltipLabelStyle = { color: 'var(--pr-tooltip-text)', fontWeight: 600 };
  const tooltipItemStyle = { color: 'var(--pr-tooltip-text)' };

  const summary = summaryQuery.data;
  const usage = llmUsageQuery.data;
  const kpis = [
    { label: 'Items Collected (7d)', value: summary?.itemsLast7d ?? 0 },
    { label: 'New Pain Points (7d)', value: summary?.newPainPoints7d ?? 0 },
    { label: 'Active Clusters', value: summary?.activeClusters ?? 0 },
    { label: 'Failed Extractions', value: summary?.failedExtractions ?? 0 },
    {
      label: 'LLM Calls / Spend Today',
      value: `${usage?.todayRequests ?? 0} / ${usage?.dailyRequestLimit ?? 20} calls ($${(summary?.llmSpendTodayUsd ?? 0).toFixed(2)})`,
    },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {en.nav.dashboard}
        </h1>
        <UpdatedAgo
          dataUpdatedAt={summaryQuery.dataUpdatedAt}
          isFetching={
            summaryQuery.isFetching ||
            timeseriesQuery.isFetching ||
            feedQuery.isFetching ||
            topClustersQuery.isFetching ||
            yieldQuery.isFetching
          }
          onRefresh={() => {
            void summaryQuery.refetch();
            void timeseriesQuery.refetch();
            void feedQuery.refetch();
            void topClustersQuery.refetch();
            void llmUsageQuery.refetch();
            void yieldQuery.refetch();
          }}
        />
      </header>

      {summaryQuery.isLoading && <LoadingSkeleton label="Loading dashboard metrics..." />}
      {summaryQuery.isError && (
        <ErrorBanner
          message={(summaryQuery.error as Error).message || 'Failed to load dashboard summary'}
          onRetry={() => void summaryQuery.refetch()}
        />
      )}

      {/* KPI Cards */}
      <section className="grid gap-4 grid-cols-2 lg:grid-cols-5">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {kpi.label}
            </div>
            <div className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {summaryQuery.isLoading ? '—' : kpi.value}
            </div>
          </div>
        ))}
      </section>

      {/* Charts */}
      <div className="space-y-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
            Items Collected per Day by Source
          </h2>
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeseriesQuery.data?.series ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--pr-grid-stroke)" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: 'var(--pr-axis-tick)', fontSize: 12 }}
                  stroke="var(--pr-axis-tick)"
                />
                <YAxis
                  tick={{ fill: 'var(--pr-axis-tick)', fontSize: 12 }}
                  stroke="var(--pr-axis-tick)"
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={tooltipContentStyle}
                  labelStyle={tooltipLabelStyle}
                  itemStyle={tooltipItemStyle}
                />
                <Legend wrapperStyle={{ color: 'var(--pr-text-secondary)', fontSize: '12px' }} />
                {[
                  { key: 'hn', name: 'Hacker News', color: '#6366f1' },
                  { key: 'stackexchange', name: 'Stack Exchange', color: '#0ea5e9' },
                  { key: 'appstore', name: 'Apple App Store', color: '#ec4899' },
                  { key: 'discourse', name: 'Discourse / Forums', color: '#8b5cf6' },
                  { key: 'cfpb', name: 'CFPB Complaints', color: '#ef4444' },
                  { key: 'youtube', name: 'YouTube', color: '#f43f5e' },
                  { key: 'bluesky', name: 'Bluesky', color: '#38bdf8' },
                  { key: 'googlesheets', name: 'Google Sheets', color: '#f59e0b' },
                  { key: 'manual', name: 'Manual', color: '#10b981' },
                ].map((s) => (
                  <Line
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.name}
                    stroke={s.color}
                    strokeWidth={2}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
            Top 10 Clusters by Score
          </h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topClusterChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--pr-grid-stroke)" />
                <XAxis
                  dataKey="shortLabel"
                  tick={{ fill: 'var(--pr-axis-tick)', fontSize: 11 }}
                  stroke="var(--pr-axis-tick)"
                  interval={0}
                  angle={-20}
                  textAnchor="end"
                  height={56}
                />
                <YAxis
                  tick={{ fill: 'var(--pr-axis-tick)', fontSize: 12 }}
                  stroke="var(--pr-axis-tick)"
                />
                <Tooltip
                  contentStyle={tooltipContentStyle}
                  labelStyle={tooltipLabelStyle}
                  itemStyle={tooltipItemStyle}
                  labelFormatter={(_label, payload) =>
                    String(payload?.[0]?.payload?.title ?? _label ?? '')
                  }
                />
                <Bar dataKey="score" name="Cluster Score" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* High-Signal Pain Points Feed */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Latest High-Signal Pain Points
        </h2>
        {(feedQuery.data?.feed ?? []).length === 0 ? (
          <p className="text-xs text-slate-500">
            No pain points extracted yet. Once queued items are processed, verified quotes will
            appear here.
          </p>
        ) : (
          <div className="space-y-3">
            {(feedQuery.data?.feed ?? []).map((p) => (
              <article
                key={p.id}
                className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="uppercase font-semibold px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300">
                      {p.source}
                    </span>
                    <span className="font-medium">Pain {p.painLevel}/5</span>
                    <span className="text-slate-500">Paying: {p.payingSignal}</span>
                  </div>
                  <a
                    href={p.sourceUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Source
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {p.problem}
                </p>
                <blockquote className="border-l-2 border-indigo-400 pl-3 text-xs italic text-slate-600 dark:text-slate-400">
                  &ldquo;{p.evidenceQuote}&rdquo;
                </blockquote>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Connector Health */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
          Connector Health
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(summary?.connectors ?? []).map((c) => (
            <div
              key={c.name}
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1"
            >
              <div className="flex items-center justify-between font-semibold uppercase">
                <span>{c.name}</span>
                <span
                  className={
                    c.lastStatus === 'error'
                      ? 'text-red-600'
                      : c.enabled
                        ? 'text-emerald-600'
                        : 'text-slate-400'
                  }
                >
                  {c.enabled ? c.lastStatus : 'disabled'}
                </span>
              </div>
              <div className="text-slate-500">Items (7d): {c.itemsLast7d ?? 0}</div>
              {c.lastError && <div className="text-red-500 truncate">{c.lastError}</div>}
            </div>
          ))}
        </div>
      </section>

      {/* Per-Source Yield Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Per-Source Yield (Stack Exchange sites reported separately)
          </h2>
          <div className="flex gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setYieldWindow('7d')}
              className={`min-h-[40px] rounded-lg px-3 py-1.5 font-medium transition ${
                yieldWindow === '7d'
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              7 days
            </button>
            <button
              type="button"
              onClick={() => setYieldWindow('30d')}
              className={`min-h-[40px] rounded-lg px-3 py-1.5 font-medium transition ${
                yieldWindow === '30d'
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              30 days
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 uppercase">
              <tr>
                <th className="py-2 pr-3">Source / Site</th>
                <th className="py-2 pr-3">Collected</th>
                <th className="py-2 pr-3">Passed Filter</th>
                <th className="py-2 pr-3">Extracted</th>
                <th className="py-2 pr-3">Pain Records</th>
                <th className="py-2 pr-3">Non-Builder</th>
                <th className="py-2">Pay Signal != none</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {yieldRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 text-center text-slate-500">
                    {yieldQuery.isLoading ? 'Loading yield metrics...' : 'No items in this window.'}
                  </td>
                </tr>
              ) : (
                yieldRows.map((row) => (
                  <tr key={row.sourceKey}>
                    <td className="py-2 pr-3 font-medium text-slate-900 dark:text-slate-100">
                      {row.sourceKey}
                    </td>
                    <td className="py-2 pr-3 font-mono">{row.itemsCollected}</td>
                    <td className="py-2 pr-3 font-mono">{row.passedFilter}</td>
                    <td className="py-2 pr-3 font-mono">{row.extracted}</td>
                    <td className="py-2 pr-3 font-mono">{row.painRecords}</td>
                    <td className="py-2 pr-3 font-mono">{row.nonBuilderShare}%</td>
                    <td className="py-2 font-mono">{row.paySignalShare}%</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
