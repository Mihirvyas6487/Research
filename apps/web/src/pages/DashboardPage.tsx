import { useQuery } from '@tanstack/react-query';
import { en, type DashboardSummaryDto, type TimeseriesPointDto } from '@painradar/shared';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '../api/client';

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

  const summary = summaryQuery.data;
  const kpis = [
    { label: 'Items Collected (7d)', value: summary?.itemsLast7d ?? 0 },
    { label: 'Queued for Extraction', value: summary?.queuedForExtraction ?? 0 },
    { label: 'Filtered Out', value: summary?.filteredOut ?? 0 },
    { label: 'Active Targets', value: summary?.activeTargets ?? 0 },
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
      <section className="grid gap-4 grid-cols-2 lg:grid-cols-4">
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

      {/* Line Chart */}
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
