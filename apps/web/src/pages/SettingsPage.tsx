import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LlmUsageSummaryDto, SettingsDto } from '@painradar/shared';
import { apiFetch } from '../api/client';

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
    </div>
  );
}
