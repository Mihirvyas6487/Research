import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AlertRuleDto, NotificationDto } from '@painradar/shared';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  Mail,
  Radar,
  RefreshCw,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api/client';
import { Button } from '../components/Button';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../components/QueryFeedback';
import { useToast } from '../components/Toast';

const RULE_META: Record<string, { label: string; description: string }> = {
  cluster_score_above: {
    label: 'High-Score Cluster Detected',
    description: 'Triggers when a pain cluster crosses your score threshold.',
  },
  cluster_growth: {
    label: '24h Cluster Growth Spike',
    description: 'Triggers when an existing pain theme surges in new mentions.',
  },
  high_pain_paying: {
    label: 'High Pain + Willingness to Pay',
    description: 'Pain >= 4 paired with explicit spend or paid-tool signals.',
  },
  saved_search_match: {
    label: 'Saved Search Match',
    description: 'New item matches one of your saved Explore queries.',
  },
  connector_failure: {
    label: 'Connector Failure / Quota Warning',
    description: 'Immediate heads-up if a source stops fetching or hits limits.',
  },
  llm_budget_reached: {
    label: 'Daily LLM Budget Cap Reached',
    description: 'Notifies you when Gemini extraction pauses for the day.',
  },
  weekly_digest: {
    label: 'Weekly Digest Ready',
    description: 'Summary of top pain points and clusters every Monday 09:00.',
  },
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
  const [feedFilter, setFeedFilter] = useState<'all' | 'unread'>('all');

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
  const unreadCount = notifQuery.data?.unreadCount ?? 0;
  const filteredNotifications =
    feedFilter === 'unread' ? notifications.filter((n) => !n.readAt) : notifications;
  const rules = rulesQuery.data?.rules ?? [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-600/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
            <Bell className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Signal & Alert Center
              </h1>
              {unreadCount > 0 && (
                <span className="rounded-full bg-indigo-600 text-white px-2 py-0.5 text-xs font-semibold">
                  {unreadCount} unread
                </span>
              )}
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Real-time alerts for eligible clusters, finished briefs, and pipeline health.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              void notifQuery.refetch();
              void rulesQuery.refetch();
              void statusQuery.refetch();
            }}
            className="text-xs"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${notifQuery.isFetching ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
          <Button
            variant="primary"
            loading={markAllRead.isPending}
            onClick={() => markAllRead.mutate()}
            disabled={unreadCount === 0}
            className="text-xs"
          >
            <CheckCheck className="w-4 h-4" aria-hidden="true" />
            Mark all read
          </Button>
        </div>
      </header>

      {(notifQuery.isLoading || rulesQuery.isLoading) && (
        <LoadingSkeleton label="Loading signal & alert center..." />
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

      {/* Channel Health Strip */}
      {statusQuery.data && (
        <section className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                <Mail className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Email Alerts ({statusQuery.data.email.provider})
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {statusQuery.data.email.configured
                    ? 'Active for cluster eligibility, briefs, and digests'
                    : 'Not configured in environment'}
                </div>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium shrink-0 ${
                statusQuery.data.email.configured
                  ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                  : 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
              }`}
            >
              {statusQuery.data.email.configured ? 'Connected' : 'Inactive'}
            </span>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                <Smartphone className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Web Push Notifications
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {statusQuery.data.push.subscriptionCount} subscribed device
                  {statusQuery.data.push.subscriptionCount === 1 ? '' : 's'}
                </div>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium shrink-0 ${
                statusQuery.data.push.configured
                  ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                  : 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
              }`}
            >
              {statusQuery.data.push.configured ? 'Connected' : 'Inactive'}
            </span>
          </div>
        </section>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Alert Feed */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Radar className="w-4 h-4 text-indigo-500" />
              Signal Feed
            </h2>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setFeedFilter('all')}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  feedFilter === 'all'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                All ({notifications.length})
              </button>
              <button
                type="button"
                onClick={() => setFeedFilter('unread')}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  feedFilter === 'unread'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Unread ({unreadCount})
              </button>
            </div>
          </div>

          {filteredNotifications.length === 0 ? (
            <EmptyState
              title={feedFilter === 'unread' ? 'All caught up' : 'No signals yet'}
              hint="Alerts appear here when high-pain clusters become eligible, briefs finish, or connectors warn."
            />
          ) : (
            <div className="space-y-2.5">
              {filteredNotifications.map((n) => (
                <Link
                  key={n.id}
                  to={n.url || '/'}
                  className={`block rounded-xl border p-3.5 transition hover:border-indigo-400 dark:hover:border-indigo-600 ${
                    n.readAt
                      ? 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40'
                      : 'border-indigo-300 dark:border-indigo-700 bg-indigo-50/40 dark:bg-indigo-950/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1 uppercase font-semibold text-indigo-600 dark:text-indigo-400">
                      <Sparkles className="w-3 h-3" />
                      {n.type.replace(/_/g, ' ')}
                    </span>
                    <span>{new Date(n.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="mt-1 font-semibold text-sm text-slate-900 dark:text-slate-100">
                    {n.title}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{n.body}</p>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Alert Rules + Delivery Failures */}
        <div className="lg:col-span-5 space-y-4">
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Alert Rules
            </h2>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {rules.map((r) => {
                const meta = RULE_META[r.type] ?? { label: r.type, description: '' };
                return (
                  <label
                    key={r.type}
                    className="flex items-start justify-between gap-3 py-3 cursor-pointer"
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        {meta.label}
                      </div>
                      {meta.description && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {meta.description}
                        </div>
                      )}
                    </div>
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      onChange={() => {
                        const next = rules.map((item) =>
                          item.type === r.type ? { ...item, enabled: !item.enabled } : item,
                        );
                        toggleRule.mutate(next);
                      }}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 shrink-0"
                    />
                  </label>
                );
              })}
            </div>
          </section>

          {statusQuery.data && statusQuery.data.recentDeliveryFailures.length > 0 && (
            <section className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-4 h-4" />
                Recent Delivery Failures
              </div>
              <div className="space-y-1.5 text-xs text-rose-700 dark:text-rose-300">
                {statusQuery.data.recentDeliveryFailures.map((f) => (
                  <div key={f.id}>
                    [{f.channel}] {f.eventType}: {f.error} ({new Date(f.sentAt).toLocaleString()})
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
