import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ALL_PROBLEM_SCOPES,
  DEFAULT_ALLOWED_PROBLEM_SCOPES,
  DEFAULT_CONSTRAINT_PROFILE,
  type ConstraintProfile,
  type FilterAuditResultDto,
  type LlmUsageSummaryDto,
  type ProblemScope,
  type SettingsDto,
} from '@painradar/shared';
import { Bell, Download, Send, Trash2 } from 'lucide-react';
import { apiFetch, getAccessToken } from '../api/client';
import { ErrorBanner, LoadingSkeleton } from '../components/QueryFeedback';
import { useToast } from '../components/Toast';
import { useAuth } from '../store/auth';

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

function FilterAuditResultBox({ result }: { result: FilterAuditResultDto }) {
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs space-y-1">
      <div className="font-semibold text-slate-700 dark:text-slate-300">
        Latest Filter Audit ({new Date(result.ranAt).toLocaleString()})
      </div>
      <div className="text-slate-600 dark:text-slate-400">
        Sampled: <strong>{result.sampledCount}</strong> · Extracted:{' '}
        <strong>{result.extractedCount}</strong> · Yielding records:{' '}
        <strong>{result.itemsYieldingRecords}</strong> ({result.totalRecordsExtracted} records) ·
        Skipped private: {result.skippedPrivate} · Failed: {result.failedCount}
      </div>
    </div>
  );
}

export function SettingsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const { logoutAll } = useAuth();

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
  const [clusterSimilarityMin, setClusterSimilarityMin] = useState(0.78);
  const [conceptOverlapMax, setConceptOverlapMax] = useState(0.4);
  const [dailyUsdCap, setDailyUsdCap] = useState(2);
  const [maxInputChars, setMaxInputChars] = useState(12000);
  const [maxOutputTokens, setMaxOutputTokens] = useState(1200);
  const [llmTier, setLlmTier] = useState<'free' | 'paid'>('free');
  const [extractionModel, setExtractionModel] = useState('');
  const [analysisModel, setAnalysisModel] = useState('');
  const [comparisonModel, setComparisonModel] = useState('');
  const [conceptsModel, setConceptsModel] = useState('');
  const [criticModel, setCriticModel] = useState('');
  const [validationModel, setValidationModel] = useState('');
  const [evidencePlanModel, setEvidencePlanModel] = useState('');
  const [constraintProfile, setConstraintProfile] = useState<ConstraintProfile>(
    DEFAULT_CONSTRAINT_PROFILE,
  );
  const [tempConcepts, setTempConcepts] = useState(0.8);
  const [tempCritic, setTempCritic] = useState(0.1);
  const [tempValidation, setTempValidation] = useState(0.4);
  const [tempEvidencePlan, setTempEvidencePlan] = useState(0.3);
  const [extractionPromptVersion, setExtractionPromptVersion] = useState<'v2' | 'v2.1' | 'v2.2'>(
    'v2.2',
  );
  const [scopeFilteringEnabled, setScopeFilteringEnabled] = useState(true);
  const [allowedProblemScopes, setAllowedProblemScopes] = useState<ProblemScope[]>(
    DEFAULT_ALLOWED_PROBLEM_SCOPES,
  );
  const [includeUntaggedScopes, setIncludeUntaggedScopes] = useState(true);
  const [analysisPromptVersion, setAnalysisPromptVersion] = useState<'v2' | 'v2.1' | 'v2.2'>('v2.2');
  const [evidencePlanPromptVersion, setEvidencePlanPromptVersion] = useState<'v1' | 'v2'>('v2');
  const [criticPromptVersion, setCriticPromptVersion] = useState<'v2' | 'v2.1'>('v2.1');
  const [minNonBuilderAuthors, setMinNonBuilderAuthors] = useState(3);
  const [minDistinctItems, setMinDistinctItems] = useState(2);
  const [minRecords, setMinRecords] = useState(5);
  const [brainNightlyTopK, setBrainNightlyTopK] = useState(5);
  const [brainNightlyEnabled, setBrainNightlyEnabled] = useState(false);
  const [geminiRpm, setGeminiRpm] = useState(2);
  const [geminiTpm, setGeminiTpm] = useState(32000);
  const [geminiRpd, setGeminiRpd] = useState(20);
  const [phrasesText, setPhrasesText] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState(22);
  const [quietEnd, setQuietEnd] = useState(8);
  const [maxPushesPerHour, setMaxPushesPerHour] = useState(5);
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [retentionDays, setRetentionDays] = useState(180);
  const [deleteSourceName, setDeleteSourceName] = useState('hn');
  const [deleteResult, setDeleteResult] = useState<string | null>(null);
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [totpMsg, setTotpMsg] = useState<string | null>(null);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetSummary, setResetSummary] = useState<string | null>(null);
  const [recipientEmail, setRecipientEmail] = useState('');
  const [emailDailyCap, setEmailDailyCap] = useState(10);
  const [bundleWindowMinutes, setBundleWindowMinutes] = useState(15);
  const [longJobThresholdSeconds, setLongJobThresholdSeconds] = useState(120);
  const [failedExtractionAlertThreshold, setFailedExtractionAlertThreshold] = useState(5);
  const [emailEvents, setEmailEvents] = useState({
    pipelineRunFinished: true,
    clusterEligible: true,
    briefReady: true,
    longManualJobFinished: true,
    problemAlerts: true,
    weeklySummary: true,
  });

  const testEmailMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; recipient: string }>('/notifications/test-email', { method: 'POST' }),
    onSuccess: (res) => toast.success(`Test email sent to ${res.recipient}`),
    onError: (err: Error) => toast.error(err.message || 'Failed to send test email'),
  });

  const resetPipelineMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; deleted: Record<string, number>; clearedQueues: number }>(
        '/data/reset',
        {
          method: 'POST',
          body: JSON.stringify({ confirmText: resetConfirmText.trim() }),
        },
      ),
    onSuccess: (res) => {
      setResetConfirmText('');
      const total = Object.values(res.deleted).reduce((a, b) => a + b, 0);
      setResetSummary(
        `Pipeline reset complete: deleted ${total} records (items=${res.deleted.items}, painRecords=${res.deleted.painRecords}, clusters=${res.deleted.clusters}, briefs=${res.deleted.briefs}) and cleared ${res.clearedQueues} queue(s). Kill Log & Problem Log preserved.`,
      );
      void queryClient.invalidateQueries();
      toast.success('All pipeline data erased (Kill Log & Problem Log preserved)');
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to reset pipeline data'),
  });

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
    setClusterSimilarityMin(s.thresholds.clusterSimilarityMin ?? 0.78);
    setConceptOverlapMax(s.thresholds.conceptOverlapMax ?? 0.4);
    setDailyUsdCap(s.budgetCaps.dailyUsdCap);
    setMaxInputChars(s.budgetCaps.maxInputChars);
    setMaxOutputTokens(s.budgetCaps.maxOutputTokens);
    setLlmTier(s.llmTier ?? 'free');
    setExtractionModel(s.llmModels?.extraction ?? '');
    setAnalysisModel(s.llmModels?.analysis ?? '');
    setComparisonModel(s.llmModels?.comparison ?? '');
    setConceptsModel(s.llmModels?.concepts ?? '');
    setCriticModel(s.llmModels?.critic ?? '');
    setValidationModel(s.llmModels?.validation ?? '');
    setEvidencePlanModel(s.llmModels?.evidencePlan ?? '');
    setConstraintProfile({
      ...DEFAULT_CONSTRAINT_PROFILE,
      ...(s.constraintProfile ?? {}),
    });
    setTempConcepts(s.brainTemperatures?.concepts ?? 0.8);
    setTempCritic(s.brainTemperatures?.critic ?? 0.1);
    setTempValidation(s.brainTemperatures?.validationPlan ?? 0.4);
    setTempEvidencePlan(s.brainTemperatures?.evidencePlan ?? 0.3);
    setExtractionPromptVersion(
      s.promptVersions?.extraction === 'v2'
        ? 'v2'
        : s.promptVersions?.extraction === 'v2.1'
          ? 'v2.1'
          : 'v2.2',
    );
    if (s.scopeFiltering) {
      setScopeFilteringEnabled(s.scopeFiltering.enabled !== false);
      if (s.scopeFiltering.allowedScopes?.length) {
        setAllowedProblemScopes(s.scopeFiltering.allowedScopes);
      }
      setIncludeUntaggedScopes(s.scopeFiltering.includeUntagged !== false);
    }
    setAnalysisPromptVersion(
      s.promptVersions?.analysis === 'v2'
        ? 'v2'
        : s.promptVersions?.analysis === 'v2.1'
          ? 'v2.1'
          : 'v2.2',
    );
    setEvidencePlanPromptVersion(
      s.promptVersions?.evidencePlan === 'v1' ? 'v1' : 'v2',
    );
    setCriticPromptVersion(
      s.promptVersions?.critic === 'v2' ? 'v2' : 'v2.1',
    );
    setMinNonBuilderAuthors(s.brainEligibility?.minDistinctNonBuilderAuthors ?? 3);
    setMinDistinctItems(s.brainEligibility?.minDistinctItems ?? 2);
    setMinRecords(s.brainEligibility?.minRecords ?? 5);
    setBrainNightlyTopK(s.brainNightlyTopK ?? 5);
    setBrainNightlyEnabled(Boolean(s.brainNightlyEnabled));
    const modelKey = s.llmModels?.extraction?.trim() || 'default';
    const lim = s.geminiLimits?.[modelKey] ?? s.geminiLimits?.default;
    if (lim) {
      setGeminiRpm(lim.rpm);
      setGeminiTpm(lim.tpm);
      setGeminiRpd(lim.rpd);
    }
    setPhrasesText(s.signalPhrases.join('\n'));
    if (s.emailNotifications) {
      setRecipientEmail(s.emailNotifications.recipientEmail ?? '');
      setEmailDailyCap(s.emailNotifications.dailyCap ?? 10);
      setBundleWindowMinutes(s.emailNotifications.bundleWindowMinutes ?? 15);
      setLongJobThresholdSeconds(s.emailNotifications.longJobThresholdSeconds ?? 120);
      setFailedExtractionAlertThreshold(s.emailNotifications.failedExtractionAlertThreshold ?? 5);
      if (s.emailNotifications.events) {
        setEmailEvents({
          pipelineRunFinished: s.emailNotifications.events.pipelineRunFinished ?? true,
          clusterEligible: s.emailNotifications.events.clusterEligible ?? true,
          briefReady: s.emailNotifications.events.briefReady ?? true,
          longManualJobFinished: s.emailNotifications.events.longManualJobFinished ?? true,
          problemAlerts: s.emailNotifications.events.problemAlerts ?? true,
          weeklySummary: s.emailNotifications.events.weeklySummary ?? true,
        });
      }
    }
    setRetentionDays(s.retentionDays ?? 180);
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const modelKey = extractionModel.trim() || 'default';
      return apiFetch('/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          thresholds: {
            signalScoreMin,
            maxItemAgeDays,
            clusterSimilarityMin,
            conceptOverlapMax,
          },
          budgetCaps: { dailyUsdCap, maxInputChars, maxOutputTokens },
          llmTier,
          llmModels: {
            extraction: extractionModel.trim(),
            analysis: analysisModel.trim(),
            comparison: comparisonModel.trim(),
            concepts: conceptsModel.trim(),
            critic: criticModel.trim(),
            validation: validationModel.trim(),
            evidencePlan: evidencePlanModel.trim(),
          },
          constraintProfile,
          brainTemperatures: {
            concepts: tempConcepts,
            critic: tempCritic,
            validationPlan: tempValidation,
            evidencePlan: tempEvidencePlan,
          },
          promptVersions: {
            extraction: extractionPromptVersion,
            analysis: analysisPromptVersion,
            evidencePlan: evidencePlanPromptVersion,
            critic: criticPromptVersion,
          },
          scopeFiltering: {
            enabled: scopeFilteringEnabled,
            allowedScopes:
              allowedProblemScopes.length > 0
                ? allowedProblemScopes
                : DEFAULT_ALLOWED_PROBLEM_SCOPES,
            includeUntagged: includeUntaggedScopes,
          },
          brainEligibility: {
            minDistinctNonBuilderAuthors: minNonBuilderAuthors,
            minDistinctItems,
            minRecords,
          },
          brainNightlyTopK,
          brainNightlyEnabled,
          geminiLimits: {
            [modelKey]: {
              rpm: geminiRpm,
              tpm: geminiTpm,
              rpd: geminiRpd,
              note: 'configured in settings',
            },
          },
          signalPhrases: phrasesText
            .split(/\r?\n/)
            .map((p) => p.trim())
            .filter(Boolean),
          emailNotifications: {
            recipientEmail: recipientEmail.trim(),
            dailyCap: emailDailyCap,
            bundleWindowMinutes,
            longJobThresholdSeconds,
            failedExtractionAlertThreshold,
            events: emailEvents,
          },
          retentionDays,
        }),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
      void queryClient.invalidateQueries({ queryKey: ['llm-usage'] });
      toast.success('Settings saved');
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to save settings');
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

      {settingsQuery.isLoading && <LoadingSkeleton label="Loading settings..." />}
      {settingsQuery.isError && (
        <ErrorBanner
          message={(settingsQuery.error as Error).message || 'Failed to load settings'}
          onRetry={() => void settingsQuery.refetch()}
        />
      )}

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
            <label className="block text-xs font-medium mb-1">
              Cluster Similarity Threshold (0.05 - 1.00)
            </label>
            <input
              type="number"
              step="0.01"
              min={0.05}
              max={1}
              value={clusterSimilarityMin}
              onChange={(e) => setClusterSimilarityMin(Number(e.target.value))}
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

        <div className="grid gap-4 sm:grid-cols-2 border-t border-slate-200 dark:border-slate-800 pt-4">
          <div>
            <label className="block text-xs font-medium mb-1">LLM Tier</label>
            <select
              value={llmTier}
              onChange={(e) => setLlmTier(e.target.value as 'free' | 'paid')}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="free">free (refuses private items)</option>
              <option value="paid">paid (allows private items)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              Extraction Prompt Version
            </label>
            <select
              value={extractionPromptVersion}
              onChange={(e) =>
                setExtractionPromptVersion(e.target.value as 'v2' | 'v2.1' | 'v2.2')
              }
              className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="v2.2">v2.2 (broad human &amp; SMB scope filtering — recommended)</option>
              <option value="v2.1">v2.1 (tuned rules)</option>
              <option value="v2">v2 (original)</option>
            </select>
          </div>
          <div className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Problem Scope Filtering (v2.2)
              </span>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scopeFilteringEnabled}
                  onChange={(e) => setScopeFilteringEnabled(e.target.checked)}
                />
                <span>Filter out excluded scopes before clustering &amp; Brain</span>
              </label>
            </div>
            <div className="flex flex-wrap gap-3">
              {ALL_PROBLEM_SCOPES.map((scope) => {
                const checked = allowedProblemScopes.includes(scope);
                return (
                  <label key={scope} className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!scopeFilteringEnabled}
                      checked={checked}
                      onChange={() => {
                        setAllowedProblemScopes((prev) => {
                          if (prev.includes(scope)) {
                            return prev.length > 1 ? prev.filter((s) => s !== scope) : prev;
                          }
                          return [...prev, scope];
                        });
                      }}
                    />
                    <span>{scope}</span>
                  </label>
                );
              })}
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                disabled={!scopeFilteringEnabled}
                checked={includeUntaggedScopes}
                onChange={(e) => setIncludeUntaggedScopes(e.target.checked)}
              />
              <span>Include untagged legacy (v2.1) records</span>
            </label>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              Analysis Prompt Version
            </label>
            <select
              value={analysisPromptVersion}
              onChange={(e) =>
                setAnalysisPromptVersion(e.target.value as 'v2' | 'v2.1' | 'v2.2')
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="v2.2">v2.2 (hold_type classification — recommended)</option>
              <option value="v2.1">v2.1 (sub-problems, coherence, analogy rule)</option>
              <option value="v2">v2 (original)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              Evidence Plan Prompt Version
            </label>
            <select
              value={evidencePlanPromptVersion}
              onChange={(e) => setEvidencePlanPromptVersion(e.target.value as 'v1' | 'v2')}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="v2">v2 (3-stage, neutral, grounded targets)</option>
              <option value="v1">v1 (original)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              Critic Prompt Version
            </label>
            <select
              value={criticPromptVersion}
              onChange={(e) => setCriticPromptVersion(e.target.value as 'v2' | 'v2.1')}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="v2.1">v2.1 (skills != unfair advantage)</option>
              <option value="v2">v2 (original)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              Extraction Model (optional override of LLM_MODEL)
            </label>
            <input
              type="text"
              value={extractionModel}
              onChange={(e) => setExtractionModel(e.target.value)}
              placeholder="Uses LLM_MODEL env var if blank"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              Analysis Model (defaults to extraction model if blank)
            </label>
            <input
              type="text"
              value={analysisModel}
              onChange={(e) => setAnalysisModel(e.target.value)}
              placeholder="Same as extraction model if blank"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              Comparison Model (optional for compare:models)
            </label>
            <input
              type="text"
              value={comparisonModel}
              onChange={(e) => setComparisonModel(e.target.value)}
              placeholder="e.g. gemini-2.5-flash"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-medium mb-1">Gemini RPM Limit</label>
            <input
              type="number"
              min={1}
              value={geminiRpm}
              onChange={(e) => setGeminiRpm(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Gemini TPM Limit</label>
            <input
              type="number"
              min={1000}
              value={geminiTpm}
              onChange={(e) => setGeminiTpm(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Gemini RPD Limit</label>
            <input
              type="number"
              min={1}
              value={geminiRpd}
              onChange={(e) => setGeminiRpd(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-4 border-t border-slate-200 dark:border-slate-800 pt-4">
          <div>
            <label className="block text-xs font-medium mb-1">Min Non-Builder Authors</label>
            <input
              type="number"
              min={1}
              value={minNonBuilderAuthors}
              onChange={(e) => setMinNonBuilderAuthors(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Min Distinct Items</label>
            <input
              type="number"
              min={1}
              value={minDistinctItems}
              onChange={(e) => setMinDistinctItems(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Min Records</label>
            <input
              type="number"
              min={1}
              value={minRecords}
              onChange={(e) => setMinRecords(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Brain Nightly Top-K</label>
            <input
              type="number"
              min={1}
              value={brainNightlyTopK}
              onChange={(e) => setBrainNightlyTopK(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              Concept Overlap Max (Jaccard 0.05 - 1.00)
            </label>
            <input
              type="number"
              step="0.05"
              min={0.05}
              max={1}
              value={conceptOverlapMax}
              onChange={(e) => setConceptOverlapMax(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Concepts Model (optional)</label>
            <input
              type="text"
              value={conceptsModel}
              onChange={(e) => setConceptsModel(e.target.value)}
              placeholder="fallback: analysis -> extraction"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Critic Model (optional)</label>
            <input
              type="text"
              value={criticModel}
              onChange={(e) => setCriticModel(e.target.value)}
              placeholder="fallback: analysis -> extraction"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Validation Plan Model (optional)</label>
            <input
              type="text"
              value={validationModel}
              onChange={(e) => setValidationModel(e.target.value)}
              placeholder="fallback: analysis -> extraction"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Evidence Plan Model (optional)</label>
            <input
              type="text"
              value={evidencePlanModel}
              onChange={(e) => setEvidencePlanModel(e.target.value)}
              placeholder="fallback: analysis -> extraction"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {/* Phase 3 Temperatures */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Phase 3 Stage Temperatures
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-medium mb-1">Concepts</label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={2}
                value={tempConcepts}
                onChange={(e) => setTempConcepts(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Critic</label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={2}
                value={tempCritic}
                onChange={(e) => setTempCritic(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Validation Plan</label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={2}
                value={tempValidation}
                onChange={(e) => setTempValidation(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Evidence Plan</label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={2}
                value={tempEvidencePlan}
                onChange={(e) => setTempEvidencePlan(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm"
              />
            </div>
          </div>
        </div>

        {/* Constraint Profile */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Team Constraint Profile (used by Concept Generation)
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ['team', 'Team'],
                ['stack', 'Tech Stack'],
                ['funding', 'Funding'],
                ['timeline', 'Timeline'],
                ['locationAndMarket', 'Location & Market'],
                ['distribution', 'Distribution'],
                ['restrictions', 'Restrictions'],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <label className="block text-xs font-medium mb-1">{label}</label>
                <input
                  type="text"
                  value={constraintProfile[key]}
                  onChange={(e) =>
                    setConstraintProfile((prev) => ({ ...prev, [key]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm"
                />
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-500">
            Skills are languages or frameworks you know (not an unfair advantage by themselves); real
            advantages are domain access, proprietary data, or an existing audience.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium mb-1">
                Skills (languages, frameworks)
              </label>
              <textarea
                rows={2}
                value={constraintProfile.skills ?? ''}
                onChange={(e) =>
                  setConstraintProfile((prev) => ({ ...prev, skills: e.target.value }))
                }
                placeholder="e.g. Java Spring, MERN, Python..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                Real Advantages (optional)
              </label>
              <textarea
                rows={2}
                value={constraintProfile.advantages ?? ''}
                onChange={(e) =>
                  setConstraintProfile((prev) => ({ ...prev, advantages: e.target.value }))
                }
                placeholder="Domain access, audience, proprietary data..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                Avoid Domains (employer conflicts, etc.)
              </label>
              <textarea
                rows={2}
                value={constraintProfile.avoidDomains ?? ''}
                onChange={(e) =>
                  setConstraintProfile((prev) => ({ ...prev, avoidDomains: e.target.value }))
                }
                placeholder="e.g. Shopify apps, ad-tech..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
            </div>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
          <input
            type="checkbox"
            checked={brainNightlyEnabled}
            onChange={(e) => setBrainNightlyEnabled(e.target.checked)}
          />
          Enable nightly Brain analysis cron (top-K eligible clusters)
        </label>

        {settingsQuery.data?.settings?.filterAuditLastResult && (
          <FilterAuditResultBox result={settingsQuery.data.settings.filterAuditLastResult} />
        )}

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
            className="min-h-[40px] rounded-lg bg-slate-800 dark:bg-slate-700 text-white px-3 py-1.5 text-xs font-medium sm:col-span-2"
          >
            Save Notification Preferences
          </button>
        </form>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Email Notifications</h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Bundled public-only summaries with quiet hours, daily cap, and event dedupe. Save
                Settings above after changing these fields.
              </p>
            </div>
            <button
              type="button"
              disabled={testEmailMutation.isPending}
              onClick={() => testEmailMutation.mutate()}
              className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              {testEmailMutation.isPending ? 'Sending...' : 'Send test email'}
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 text-xs">
            <div className="sm:col-span-2">
              <label className="block mb-1 font-medium">
                Recipient Email(s) (comma-separated)
              </label>
              <input
                type="text"
                placeholder="Mihirvyas6487@gmail.com, dhruvvyas3005@gmail.com"
                value={recipientEmail}
                onChange={(e) => setRecipientEmail(e.target.value)}
                className="w-full min-h-[40px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Daily Email Cap</label>
              <input
                type="number"
                min={1}
                max={100}
                value={emailDailyCap}
                onChange={(e) => setEmailDailyCap(Number(e.target.value))}
                className="w-full min-h-[40px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Bundle Window (minutes)</label>
              <input
                type="number"
                min={1}
                max={120}
                value={bundleWindowMinutes}
                onChange={(e) => setBundleWindowMinutes(Number(e.target.value))}
                className="w-full min-h-[40px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Long Manual Job Threshold (seconds)</label>
              <input
                type="number"
                min={10}
                max={3600}
                value={longJobThresholdSeconds}
                onChange={(e) => setLongJobThresholdSeconds(Number(e.target.value))}
                className="w-full min-h-[40px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Failed Extraction Alert Threshold</label>
              <input
                type="number"
                min={1}
                max={500}
                value={failedExtractionAlertThreshold}
                onChange={(e) => setFailedExtractionAlertThreshold(Number(e.target.value))}
                className="w-full min-h-[40px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 text-xs pt-1">
            {(
              [
                ['pipelineRunFinished', 'Pipeline run finished'],
                ['clusterEligible', 'Cluster became eligible'],
                ['briefReady', 'Brief ready (verdict & evidence plan)'],
                ['longManualJobFinished', 'Long manual job finished'],
                ['problemAlerts', 'Problem alerts (connector/LLM/delivery)'],
                ['weeklySummary', 'Weekly summary (Sunday)'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={emailEvents[key]}
                  onChange={(e) =>
                    setEmailEvents((prev) => ({ ...prev, [key]: e.target.checked }))
                  }
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
      </section>

      {/* Two-Factor Authentication */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <h2 className="text-base font-semibold">Two-Factor Authentication (TOTP)</h2>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={async () => {
              const res = await apiFetch<{ secret: string; otpauthUrl: string }>(
                '/auth/totp/setup',
                { method: 'POST' },
              );
              setTotpSetup(res);
              setTotpMsg(null);
            }}
            className="rounded-lg bg-indigo-600 text-white px-3 py-1.5 text-xs font-medium"
          >
            Setup 2FA
          </button>
          <button
            type="button"
            onClick={async () => {
              await apiFetch('/auth/totp/disable', { method: 'POST' });
              setTotpSetup(null);
              setTotpMsg('2FA disabled.');
            }}
            className="min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium"
          >
            Disable 2FA
          </button>
          <button
            type="button"
            onClick={() => {
              void logoutAll().then(() => toast.info('Signed out of all sessions'));
            }}
            className="min-h-[40px] rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 px-3 py-1.5 text-xs font-medium"
          >
            Sign out of all sessions
          </button>
        </div>
        {totpSetup && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiFetch('/auth/totp/verify', {
                method: 'POST',
                body: JSON.stringify({ secret: totpSetup.secret, code: totpCode }),
              });
              setTotpSetup(null);
              setTotpCode('');
              setTotpMsg('2FA enabled!');
            }}
            className="space-y-2 rounded-lg bg-slate-50 dark:bg-slate-950 p-3 text-xs"
          >
            <div>
              Secret: <code className="font-mono">{totpSetup.secret}</code>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                required
                maxLength={6}
                placeholder="6-digit code"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs"
              />
              <button type="submit" className="rounded bg-emerald-600 text-white px-3 py-1">
                Verify & Enable
              </button>
            </div>
          </form>
        )}
        {totpMsg && <div className="text-xs text-emerald-600">{totpMsg}</div>}
      </section>

      {/* Full Data Export / Backup */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
        <h2 className="text-base font-semibold">Full Data Backup</h2>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          Download a timestamped JSON archive of your pain records, clusters (with manual
          overrides), opportunity briefs (with field evidence notes), kill log, settings, and manual
          items.
        </p>
        <button
          type="button"
          disabled={exportingBackup}
          onClick={async () => {
            setExportingBackup(true);
            try {
              const token = getAccessToken();
              const res = await fetch('/api/v1/export/all.json', {
                headers: token ? { Authorization: `Bearer ${token}` } : {},
                credentials: 'include',
              });
              if (!res.ok) {
                throw new Error('Failed to export backup');
              }
              const disposition = res.headers.get('content-disposition') ?? '';
              const match = disposition.match(/filename="([^"]+)"/);
              const filename =
                match?.[1] ||
                `painradar-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
              const blob = await res.blob();
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = filename;
              a.click();
              URL.revokeObjectURL(url);
              toast.success('Backup exported');
            } catch (err) {
              toast.error((err as Error).message || 'Backup export failed');
            } finally {
              setExportingBackup(false);
            }
          }}
          className="inline-flex items-center gap-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
        >
          <Download className="w-4 h-4" aria-hidden="true" />
          {exportingBackup ? 'Exporting...' : 'Export all my data'}
        </button>
      </section>

      {/* Data Retention & Source Deletion */}
      <section className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-6 space-y-4">
        <h2 className="text-base font-semibold">Data Retention & Source Deletion</h2>
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-xs mb-1">Raw Item Retention (days)</label>
            <input
              type="number"
              min={7}
              max={3650}
              value={retentionDays}
              onChange={(e) => setRetentionDays(Number(e.target.value))}
              className="w-28 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs mb-1">Delete All Items from Source</label>
            <select
              value={deleteSourceName}
              onChange={(e) => setDeleteSourceName(e.target.value)}
              className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            >
              <option value="hn">hn</option>
              <option value="stackexchange">stackexchange</option>
              <option value="googlesheets">googlesheets</option>
              <option value="manual">manual</option>
            </select>
          </div>
          <button
            type="button"
            onClick={async () => {
              const res = await apiFetch<{ deletedItems: number }>(
                `/data/source/${deleteSourceName}`,
                { method: 'DELETE' },
              );
              setDeleteResult(`Deleted ${res.deletedItems} item(s) from ${deleteSourceName}.`);
            }}
            className="rounded-lg bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 text-xs font-medium"
          >
            Delete Source Data
          </button>
        </div>
        {deleteResult && <div className="text-xs text-red-600">{deleteResult}</div>}

        <div className="pt-4 border-t border-red-200 dark:border-red-900/60 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-red-700 dark:text-red-300">
              Reset Pipeline Data (Fresh Start)
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
              Erases all collected items, pain records, extraction traces, clusters, Brain briefs &amp;
              evidence plans, job/pipeline runs, and notifications, and drains queued worker jobs.{' '}
              <strong>Preserves:</strong> User accounts, Settings, Sources &amp; Watch Targets, Kill
              Log, and Problem Log. Export a backup above first if you want a snapshot.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              aria-label="Type RESET to confirm"
              placeholder="Type RESET to confirm"
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value)}
              className="min-h-[40px] w-48 rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={resetConfirmText.trim() !== 'RESET' || resetPipelineMutation.isPending}
              onClick={() => resetPipelineMutation.mutate()}
              className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-xs font-medium disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              {resetPipelineMutation.isPending ? 'Resetting...' : 'Reset all data'}
            </button>
          </div>
          {resetSummary && (
            <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-800 dark:text-emerald-200">
              {resetSummary}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
