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
import { Link } from 'react-router-dom';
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

interface TopClusterDto {
  id: string;
  title: string;
  summary?: string;
  score: number;
  distinctItems?: number;
  distinctSources?: number;
  memberCount?: number;
  avgPain?: number;
  willingnessToPay?: number;
  eligibility?: 'eligible' | 'insufficient_evidence' | null;
  lastSeen?: string | null;
}

type TimeseriesRange = 'today' | 'week' | 'month' | 'quarter' | 'year' | 'custom';

export function DashboardPage() {
  const [yieldWindow, setYieldWindow] = useState<'7d' | '30d'>('7d');
  const [tsRange, setTsRange] = useState<TimeseriesRange>('week');
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));

  const summaryQuery = useQuery({
    queryKey: ['dashboard-summary'],
    queryFn: () => apiFetch<DashboardSummaryDto>('/dashboard/summary'),
    refetchInterval: 60_000,
  });

  const timeseriesQuery = useQuery({
    queryKey: ['dashboard-timeseries', tsRange, customStart, customEnd],
    queryFn: () => {
      const params = new URLSearchParams({ range: tsRange });
      if (tsRange === 'custom') {
        if (customStart) params.set('startDate', customStart);
        if (customEnd) params.set('endDate', customEnd);
      }
      return apiFetch<{ series: TimeseriesPointDto[]; granularity?: string }>(
        `/dashboard/timeseries?${params.toString()}`,
      );
    },
    refetchInterval: 60_000,
  });

  const feedQuery = useQuery({
    queryKey: ['dashboard-feed'],
    queryFn: () => apiFetch<{ feed: FeedItemDto[] }>('/dashboard/feed'),
    refetchInterval: 60_000,
  });

  const topClustersQuery = useQuery({
    queryKey: ['dashboard-top-clusters'],
    queryFn: () => apiFetch<{ clusters: TopClusterDto[] }>('/dashboard/top-clusters'),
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
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Items Collected by Source
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Timeseries range"
                value={tsRange}
                onChange={(e) => setTsRange(e.target.value as TimeseriesRange)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="today">Today (Hourly)</option>
                <option value="week">This Week</option>
                <option value="month">This Month</option>
                <option value="quarter">This Quarter</option>
                <option value="year">This Year</option>
                <option value="custom">Custom Range</option>
              </select>
              {tsRange === 'custom' && (
                <div className="flex items-center gap-1.5 text-xs">
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                  />
                  <span className="text-slate-400">to</span>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                  />
                </div>
              )}
            </div>
          </div>
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeseriesQuery.data?.series ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--pr-grid-stroke)" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: 'var(--pr-axis-tick)', fontSize: 12 }}
                  stroke="var(--pr-axis-tick)"
                  label={{
                    value: timeseriesQuery.data?.granularity === 'hour' ? 'Time (UTC)' : 'Time',
                    position: 'insideBottomRight',
                    offset: -4,
                    fill: 'var(--pr-axis-tick)',
                    fontSize: 11,
                  }}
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

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Top 10 Clusters by Score
            </h2>
            <Link
              to="/clusters"
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              View all clusters →
            </Link>
          </div>
          <div className="h-72 w-full">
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
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const c = payload[0]?.payload as TopClusterDto | undefined;
                    if (!c) return null;
                    return (
                      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-xs shadow-lg space-y-1 max-w-xs">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {c.title}
                        </div>
                        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-slate-600 dark:text-slate-300 pt-1">
                          <span>Score:</span>
                          <strong className="text-indigo-600 dark:text-indigo-400">
                            {Number(c.score ?? 0).toFixed(2)}
                          </strong>
                          <span>Pain Records:</span>
                          <strong>{c.memberCount ?? 0}</strong>
                          <span>Distinct Posts:</span>
                          <strong>{c.distinctItems ?? 0}</strong>
                          <span>Sources:</span>
                          <strong>{c.distinctSources ?? 0}</strong>
                          <span>Avg Pain:</span>
                          <strong>{c.avgPain ?? 0} / 5</strong>
                          <span>WTP Signal:</span>
                          <strong>{c.willingnessToPay ?? 0}</strong>
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="score" name="Cluster Score" fill="#6366f1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          {topClusterChartData.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {topClusterChartData.map((c, idx) => (
                <Link
                  key={c.id}
                  to={`/clusters?q=${encodeURIComponent(c.title)}`}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 text-xs hover:border-indigo-400 dark:hover:border-indigo-600 transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                      #{idx + 1} · {Number(c.score ?? 0).toFixed(2)}
                    </span>
                    {c.eligibility === 'eligible' && (
                      <span className="rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.5 text-[10px] font-medium">
                        Eligible
                      </span>
                    )}
                  </div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 line-clamp-1">
                    {c.title}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {c.memberCount ?? 0} rec · {c.distinctItems ?? 0} posts · {c.distinctSources ?? 0} src · Pain {c.avgPain ?? 0}
                  </div>
                </Link>
              ))}
            </div>
          )}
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
