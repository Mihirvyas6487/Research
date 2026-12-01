import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LlmUsageSummaryDto, SettingsDto } from '@painradar/shared';
import { Bell, Send, Trash2 } from 'lucide-react';
import { apiFetch } from '../api/client';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function SettingsPage() {
  const queryClient = useQueryClient();

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<{ settings: SettingsDto }>('/settings'),
  });

  const usageQuery = useQuery({
    queryKey: ['llm-usage'],
    queryFn: () => apiFetch<LlmUsageSummaryDto>('/llm/usage'),
  });

  const [signalScoreMin, setSignalScoreMin] = useState(3);
  const [maxItemAgeDays, setMaxItemAgeDays] = useState(30);
  const [dailyUsdCap, setDailyUsdCap] = useState(2);
  const [maxInputChars, setMaxInputChars] = useState(12000);
  const [maxOutputTokens, setMaxOutputTokens] = useState(1200);
  const [phrasesText, setPhrasesText] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState(22);
  const [quietEnd, setQuietEnd] = useState(8);
  const [maxPushesPerHour, setMaxPushesPerHour] = useState(5);
  const [pushStatus, setPushStatus] = useState<string | null>(null);

  const subsQuery = useQuery({
    queryKey: ['push-subscriptions'],
    queryFn: () =>
      apiFetch<{
        subscriptions: Array<{
          id: string;
          endpoint: string;
          userAgent: string;
          lastSuccessAt: string | null;
        }>;
      }>('/push/subscriptions'),
  });

  const handleEnablePush = async () => {
    try {
      setPushStatus(null);
      if (!('Notification' in window) || !('serviceWorker' in navigator)) {
        setPushStatus('Web Push is not supported in this browser.');
        return;
      }
      const { publicKey } = await apiFetch<{ publicKey: string | null }>('/push/vapid-key');
      if (!publicKey) {
        setPushStatus('VAPID_PUBLIC_KEY is not configured on the server.');
        return;
      }
      const permission = await window.Notification.requestPermission();
      if (permission !== 'granted') {
        setPushStatus('Notification permission was not granted.');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const appServerKey = urlBase64ToUint8Array(publicKey);
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });
      const json = sub.toJSON();
      await apiFetch('/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });
      setPushStatus('This device is now subscribed to Web Push!');
      void queryClient.invalidateQueries({ queryKey: ['push-subscriptions'] });
    } catch (err) {
      setPushStatus((err as Error).message);
    }
  };

  const testPushMutation = useMutation({
    mutationFn: () => apiFetch<{ sent: number; removed: number }>('/push/test', { method: 'POST' }),
    onSuccess: (res) => setPushStatus(`Test push sent to ${res.sent} device(s).`),
    onError: (err) => setPushStatus((err as Error).message),
  });

  const removeSubMutation = useMutation({
    mutationFn: (endpoint: string) =>
      apiFetch('/push/subscribe', { method: 'DELETE', body: JSON.stringify({ endpoint }) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['push-subscriptions'] }),
  });

  const savePrefsMutation = useMutation({
    mutationFn: () =>
      apiFetch('/notifications/preferences', {
        method: 'PATCH',
        body: JSON.stringify({
          timezone,
          quietHours: { enabled: quietEnabled, startHour: quietStart, endHour: quietEnd },
          notificationPrefs: { maxPushesPerHour },
        }),
      }),
  });

  useEffect(() => {
    const s = settingsQuery.data?.settings;
    if (!s) return;
    setSignalScoreMin(s.thresholds.signalScoreMin);
    setMaxItemAgeDays(s.thresholds.maxItemAgeDays);
    setDailyUsdCap(s.budgetCaps.dailyUsdCap);
    setMaxInputChars(s.budgetCaps.maxInputChars);
    setMaxOutputTokens(s.budgetCaps.maxOutputTokens);
    setPhrasesText(s.signalPhrases.join('\n'));
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch('/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          thresholds: { signalScoreMin, maxItemAgeDays },
          budgetCaps: { dailyUsdCap, maxInputChars, maxOutputTokens },
          signalPhrases: phrasesText
            .split(/\r?\n/)
            .map((p) => p.trim())
            .filter(Boolean),
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
      void queryClient.invalidateQueries({ queryKey: ['llm-usage'] });
    },
  });

  const usage = usageQuery.data;

  return (
    <div className="space-y-6 max-w-3xl">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Settings & LLM Cost Controls
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Configure signal filter thresholds, editable signal phrases, and mandatory daily LLM
          budget caps.
        </p>
      </header>

      {/* LLM Usage Summary */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500">Spend Today / Daily Cap</div>
          <div className="mt-1 text-lg font-semibold">
            ${usage?.todayCostUsd.toFixed(4) ?? '0.0000'} / $
            {usage?.dailyBudgetUsd.toFixed(2) ?? '2.00'}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500">Tokens Today (In / Out)</div>
          <div className="mt-1 text-lg font-semibold">
            {usage?.todayInputTokens ?? 0} / {usage?.todayOutputTokens ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500">Last 7 Days Spend</div>
          <div className="mt-1 text-lg font-semibold">
            ${usage?.last7dCostUsd.toFixed(4) ?? '0.0000'}
          </div>
        </div>
      </section>

      {/* Settings Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium mb-1">Min Signal Score</label>
            <input
              type="number"
              step="0.5"
              min={0}
              max={50}
              value={signalScoreMin}
              onChange={(e) => setSignalScoreMin(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Max Item Age (Days)</label>
            <input
              type="number"
              min={1}
              max={365}
              value={maxItemAgeDays}
              onChange={(e) => setMaxItemAgeDays(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Daily LLM Budget Cap (USD)</label>
            <input
              type="number"
              step="0.5"
              min={0}
              max={500}
              value={dailyUsdCap}
              onChange={(e) => setDailyUsdCap(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Max Input Chars</label>
            <input
              type="number"
              min={1000}
              max={100000}
              value={maxInputChars}
              onChange={(e) => setMaxInputChars(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Max Output Tokens</label>
            <input
              type="number"
              min={200}
              max={8192}
              value={maxOutputTokens}
              onChange={(e) => setMaxOutputTokens(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium mb-1">Signal Phrases (one per line)</label>
          <textarea
            rows={6}
            value={phrasesText}
            onChange={(e) => setPhrasesText(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
          />
        </div>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={saveMutation.isPending}
            className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-medium"
          >
            {saveMutation.isPending ? 'Saving...' : 'Save Settings'}
          </button>
          {saveMutation.isSuccess && (
            <span className="text-xs text-emerald-600 dark:text-emerald-400">Saved!</span>
          )}
        </div>
      </form>

      {/* Web Push & Quiet Hours */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <h2 className="text-base font-semibold">Web Push Notifications & Quiet Hours</h2>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Works in Chrome, Edge, and Firefox. On iOS, push notifications work only after installing
          PainRadar to your Home Screen as a PWA.
        </p>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleEnablePush()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 text-xs font-medium"
          >
            <Bell className="w-4 h-4" />
            Enable notifications
          </button>
          <button
            type="button"
            onClick={() => testPushMutation.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium"
          >
            <Send className="w-4 h-4" />
            Send test notification
          </button>
        </div>

        {pushStatus && (
          <div className="rounded-lg bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs">
            {pushStatus}
          </div>
        )}

        {(subsQuery.data?.subscriptions ?? []).length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-slate-500">Subscribed Devices</div>
            {(subsQuery.data?.subscriptions ?? []).map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-2 rounded border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs"
              >
                <span className="truncate">{s.userAgent}</span>
                <button
                  type="button"
                  onClick={() => removeSubMutation.mutate(s.endpoint)}
                  className="text-red-600 hover:text-red-700"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            savePrefsMutation.mutate();
          }}
          className="pt-3 border-t border-slate-200 dark:border-slate-800 grid gap-3 sm:grid-cols-4 items-end"
        >
          <div>
            <label className="block text-xs mb-1">Timezone</label>
            <input
              type="text"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs mb-1">Quiet Start (0-23)</label>
            <input
              type="number"
              min={0}
              max={23}
              value={quietStart}
              onChange={(e) => setQuietStart(Number(e.target.value))}
              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs mb-1">Quiet End (0-23)</label>
            <input
              type="number"
              min={0}
              max={23}
              value={quietEnd}
              onChange={(e) => setQuietEnd(Number(e.target.value))}
              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs mb-1">Max Pushes / Hr</label>
            <input
              type="number"
              min={1}
              max={60}
              value={maxPushesPerHour}
              onChange={(e) => setMaxPushesPerHour(Number(e.target.value))}
              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            />
          </div>
          <label className="flex items-center gap-2 text-xs sm:col-span-2">
            <input
              type="checkbox"
              checked={quietEnabled}
              onChange={(e) => setQuietEnabled(e.target.checked)}
            />
            Enable quiet hours
          </label>
          <button
            type="submit"
            className="rounded-lg bg-slate-800 dark:bg-slate-700 text-white px-3 py-1.5 text-xs font-medium sm:col-span-2"
          >
            Save Notification Preferences
          </button>
        </form>
      </section>
    </div>
  );
}
