import { useQuery } from '@tanstack/react-query';
import {
  en,
  type DashboardSummaryDto,
  type LlmUsageSummaryDto,
  type TimeseriesPointDto,
} from '@painradar/shared';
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
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {en.app.lastUpdated}:{' '}
          {summary?.lastUpdated ? new Date(summary.lastUpdated).toLocaleTimeString() : '—'}
        </span>
      </header>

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
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-4">
            Items Collected per Day by Source
          </h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeseriesQuery.data?.series ?? []}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="hn" name="Hacker News" stroke="#4f46e5" strokeWidth={2} />
                <Line
                  type="monotone"
                  dataKey="stackexchange"
                  name="Stack Exchange"
                  stroke="#0ea5e9"
                  strokeWidth={2}
                />
                <Line
                  type="monotone"
                  dataKey="googlesheets"
                  name="Google Sheets"
                  stroke="#f59e0b"
                  strokeWidth={2}
                />
                <Line type="monotone" dataKey="manual" name="Manual" stroke="#10b981" strokeWidth={2} />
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
              <BarChart data={topClustersQuery.data?.clusters ?? []}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis dataKey="title" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="score" name="Cluster Score" fill="#4f46e5" radius={[4, 4, 0, 0]} />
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
    </div>
  );
}
