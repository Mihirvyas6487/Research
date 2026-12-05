import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AlertRuleDto, NotificationDto } from '@painradar/shared';
import { CheckCheck, Send } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api/client';
import { Button } from '../components/Button';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../components/QueryFeedback';
import { useToast } from '../components/Toast';

const RULE_LABELS: Record<string, string> = {
  cluster_score_above: 'New cluster with score above threshold',
  cluster_growth: 'Cluster growth spike in 24 hours',
  high_pain_paying: 'High pain (>= 4) with willingness-to-pay signal',
  saved_search_match: 'Saved search match',
  connector_failure: 'Connector failure / quota warning',
  llm_budget_reached: 'Daily LLM budget cap reached',
  weekly_digest: 'Weekly digest ready (Monday 09:00)',
};

interface DeliveryStatusDto {
  push: {
    configured: boolean;
    missingEnvVars: string[];
    subscriptionCount: number;
  };
  email: {
    configured: boolean;
    provider: 'smtp' | 'resend' | 'apps_script' | 'none';
    missingEnvVars: string[];
  };
  recentDeliveryFailures: Array<{
    id: string;
    channel: string;
    eventType: string;
    error: string;
    sentAt: string;
  }>;
}

export function NotificationsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const notifQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: () =>
      apiFetch<{ unreadCount: number; notifications: NotificationDto[] }>('/notifications'),
  });

  const rulesQuery = useQuery({
    queryKey: ['alert-rules'],
    queryFn: () => apiFetch<{ rules: AlertRuleDto[] }>('/alert-rules'),
  });

  const statusQuery = useQuery({
    queryKey: ['push-status'],
    queryFn: () => apiFetch<DeliveryStatusDto>('/push/status'),
  });

  const sendTestPush = useMutation({
    mutationFn: () => apiFetch<{ sent: number; removed: number }>('/push/test', { method: 'POST' }),
    onSuccess: (res) => {
      toast.success(`Test push sent to ${res.sent} subscription(s)`);
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to send test push'),
  });

  const markAllRead = useMutation({
    mutationFn: () =>
      apiFetch('/notifications/read', {
        method: 'POST',
        body: JSON.stringify({ all: true }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast.success('All notifications marked as read');
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to mark notifications read'),
  });

  const toggleRule = useMutation({
    mutationFn: (nextRules: AlertRuleDto[]) =>
      apiFetch('/alert-rules', {
        method: 'PUT',
        body: JSON.stringify({
          rules: nextRules.map((r) => ({ type: r.type, enabled: r.enabled, params: r.params })),
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alert-rules'] });
      toast.success('Alert rules updated');
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to update alert rules'),
  });

  const notifications = notifQuery.data?.notifications ?? [];
  const rules = rulesQuery.data?.rules ?? [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Notifications & Alert Rules
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            In-app notification history and per-rule alert toggles.
          </p>
        </div>
        <Button
          variant="secondary"
          loading={markAllRead.isPending}
          onClick={() => markAllRead.mutate()}
          disabled={(notifQuery.data?.unreadCount ?? 0) === 0}
          className="text-xs"
        >
          <CheckCheck className="w-4 h-4" aria-hidden="true" />
          Mark all read
        </Button>
      </header>

      {(notifQuery.isLoading || rulesQuery.isLoading) && (
        <LoadingSkeleton label="Loading notifications and alert rules..." />
      )}
      {notifQuery.isError && (
        <ErrorBanner
          message={(notifQuery.error as Error).message || 'Failed to load notifications'}
          onRetry={() => void notifQuery.refetch()}
        />
      )}
      {rulesQuery.isError && (
        <ErrorBanner
          message={(rulesQuery.error as Error).message || 'Failed to load alert rules'}
          onRetry={() => void rulesQuery.refetch()}
        />
      )}

      {/* Push & Email Configuration Status */}
      {statusQuery.data && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Delivery Channel Status
              </h2>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span
                  className={`rounded-full px-2.5 py-0.5 font-medium ${
                    statusQuery.data.push.configured
                      ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200'
                      : 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200'
                  }`}
                >
                  Web Push: {statusQuery.data.push.configured ? 'Configured' : 'Not configured'} (
                  {statusQuery.data.push.subscriptionCount} device
                  {statusQuery.data.push.subscriptionCount === 1 ? '' : 's'})
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 font-medium ${
                    statusQuery.data.email.configured
                      ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200'
                      : 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200'
                  }`}
                >
                  Email ({statusQuery.data.email.provider}):{' '}
                  {statusQuery.data.email.configured ? 'Configured' : 'Not configured'}
                </span>
              </div>
              {statusQuery.data.push.missingEnvVars.length > 0 && (
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  Missing VAPID env vars: {statusQuery.data.push.missingEnvVars.join(', ')}
                </p>
              )}
              {statusQuery.data.email.missingEnvVars.length > 0 && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Missing email env vars: {statusQuery.data.email.missingEnvVars.join(', ')}
                </p>
              )}
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Setup instructions: <code>docs/notifications-setup.md</code>
              </p>
            </div>
            <Button
              variant="secondary"
              loading={sendTestPush.isPending}
              disabled={!statusQuery.data.push.configured}
              onClick={() => sendTestPush.mutate()}
              className="text-xs"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              Send test push
            </Button>
          </div>

          {statusQuery.data.recentDeliveryFailures.length > 0 && (
            <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 space-y-1 text-xs text-rose-800 dark:text-rose-200">
              <div className="font-semibold">Recent delivery failures</div>
              {statusQuery.data.recentDeliveryFailures.map((f) => (
                <div key={f.id}>
                  [{f.channel}] {f.eventType}: {f.error} ({new Date(f.sentAt).toLocaleString()})
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* History */}
        <section className="lg:col-span-7 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">History</h2>
          {notifications.length === 0 ? (
            <EmptyState
              title="No notifications yet"
              hint="Alerts appear here when high-pain signals, cluster spikes, or connector errors occur."
            />
          ) : (
            notifications.map((n) => (
              <Link
                key={n.id}
                to={n.url || '/'}
                className={`block rounded-xl border p-4 transition ${
                  n.readAt
                    ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                    : 'border-indigo-300 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/30'
                }`}
              >
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="uppercase font-medium">{n.type}</span>
                  <span>{new Date(n.createdAt).toLocaleString()}</span>
                </div>
                <div className="mt-1 font-semibold text-sm">{n.title}</div>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{n.body}</p>
              </Link>
            ))
          )}
        </section>

        {/* Alert Rules */}
        <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 h-fit">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Alert Rules</h2>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {rules.map((r) => (
              <label
                key={r.type}
                className="flex items-center justify-between gap-3 py-3 text-sm cursor-pointer"
              >
                <span className="text-xs text-slate-700 dark:text-slate-300">
                  {RULE_LABELS[r.type] || r.type}
                </span>
                <input
                  type="checkbox"
                  checked={r.enabled}
                  onChange={() => {
                    const next = rules.map((item) =>
                      item.type === r.type ? { ...item, enabled: !item.enabled } : item,
                    );
                    toggleRule.mutate(next);
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                />
              </label>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
