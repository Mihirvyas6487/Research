import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { OpportunityBriefDto } from '@painradar/shared';
import { Copy, FlaskConical, Play } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api/client';
import { Button } from '../components/Button';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../components/QueryFeedback';
import { useToast } from '../components/Toast';

interface EligibilityClusterRow {
  clusterId: string;
  clusterTitle: string;
  clusterScore: number;
  recordCount: number;
  distinctNonBuilderAuthors: number;
  distinctItems: number;
  eligibility: 'eligible' | 'insufficient_evidence';
  eligibilityReason: string;
}

interface EligibilityResponse {
  summary: {
    eligibleCount: number;
    totalCount: number;
  };
  clusters: EligibilityClusterRow[];
}

export function BrainPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'briefs' | 'dry_runs'>('briefs');
  const [verdictFilter, setVerdictFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [holdTypeFilter, setHoldTypeFilter] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const eligibilityQuery = useQuery({
    queryKey: ['brain-eligibility'],
    queryFn: () => apiFetch<EligibilityResponse>('/brain/eligibility'),
  });

  const briefsQuery = useQuery({
    queryKey: ['brain-briefs', tab, verdictFilter, statusFilter, holdTypeFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('dryRun', tab === 'dry_runs' ? 'true' : 'false');
      if (verdictFilter) params.set('verdict', verdictFilter);
      if (statusFilter && tab === 'briefs') params.set('status', statusFilter);
      if (holdTypeFilter) params.set('holdType', holdTypeFilter);
      return apiFetch<{ briefs: OpportunityBriefDto[] }>(`/brain/briefs?${params.toString()}`);
    },
  });

  const runBrainMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ queued: number; ineligible: number }>('/brain/run', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['brain-briefs'] });
      void queryClient.invalidateQueries({ queryKey: ['brain-eligibility'] });
      toast.success(`Queued ${data.queued} eligible cluster(s)`);
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to run Brain');
    },
  });

  const dryRunMutation = useMutation({
    mutationFn: (clusterId: string) =>
      apiFetch<{ queued: number; dryRun: boolean }>('/brain/run', {
        method: 'POST',
        body: JSON.stringify({ clusterId, dryRun: true, force: true }),
      }),
    onSuccess: () => {
      setTab('dry_runs');
      void queryClient.invalidateQueries({ queryKey: ['brain-briefs'] });
      toast.success('Dry-run analysis queued');
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Dry-run analysis failed');
    },
  });

  const handleExportDossier = async (clusterId: string) => {
    try {
      const data = await apiFetch<{ clipboardText: string }>(
        `/brain/clusters/${clusterId}/dossier`,
      );
      await navigator.clipboard.writeText(data.clipboardText);
      setCopiedId(clusterId);
      toast.success('Dossier JSON copied to clipboard');
      setTimeout(() => setCopiedId((prev) => (prev === clusterId ? null : prev)), 2500);
    } catch (err) {
      toast.error((err as Error).message || 'Failed to export dossier');
    }
  };

  const eligibility = eligibilityQuery.data;
  const briefs = briefsQuery.data?.briefs ?? [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Brain Opportunity Briefs
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Evidence-grounded opportunity analyses and gate verdicts (read-only Phase 2 view).
          </p>
        </div>
        <Button
          loading={runBrainMutation.isPending}
          onClick={() => runBrainMutation.mutate()}
        >
          <Play className="w-4 h-4" aria-hidden="true" />
          {runBrainMutation.isPending ? 'Queuing...' : 'Run Brain on Eligible Clusters'}
        </Button>
      </header>

      {(eligibilityQuery.isLoading || briefsQuery.isLoading) && (
        <LoadingSkeleton label="Loading Brain data..." />
      )}
      {eligibilityQuery.isError && (
        <ErrorBanner
          message={(eligibilityQuery.error as Error).message || 'Failed to load cluster eligibility'}
          onRetry={() => void eligibilityQuery.refetch()}
        />
      )}
      {briefsQuery.isError && (
        <ErrorBanner
          message={(briefsQuery.error as Error).message || 'Failed to load opportunity briefs'}
          onRetry={() => void briefsQuery.refetch()}
        />
      )}

      {runBrainMutation.data && (
        <div className="rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/30 p-3 text-xs text-indigo-800 dark:text-indigo-200">
          Queued {runBrainMutation.data.queued} eligible cluster(s). Ineligible:{' '}
          {runBrainMutation.data.ineligible}.
        </div>
      )}

      {dryRunMutation.data && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-200">
          Dry-run analysis queued! Refresh the Dry runs tab in a few seconds.
        </div>
      )}

      {/* Cluster Eligibility Explainer Table */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Cluster Eligibility (v2.1 verified records)
          </h2>
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
            {eligibility
              ? `${eligibility.summary.eligibleCount} of ${eligibility.summary.totalCount} clusters eligible`
              : 'Loading...'}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Cluster</th>
                <th className="px-3 py-2.5">Records</th>
                <th className="px-3 py-2.5">Non-Builder Authors</th>
                <th className="px-3 py-2.5">Items</th>
                <th className="px-3 py-2.5">Eligibility</th>
                <th className="px-3 py-2.5">Reason</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {!eligibility || eligibility.clusters.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-xs text-slate-500">
                    {eligibilityQuery.isLoading
                      ? 'Checking cluster eligibility...'
                      : 'No clusters with verified v2.1 records yet. Run clustering first.'}
                  </td>
                </tr>
              ) : (
                eligibility.clusters.map((c) => (
                  <tr key={c.clusterId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-medium max-w-xs truncate">
                      <Link
                        to={`/clusters?clusterId=${c.clusterId}`}
                        className="text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        {c.clusterTitle}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs">{c.recordCount}</td>
                    <td className="px-3 py-2.5 font-mono text-xs">
                      {c.distinctNonBuilderAuthors}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs">{c.distinctItems}</td>
                    <td className="px-3 py-2.5 text-xs">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          c.eligibility === 'eligible'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {c.eligibility}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-500 max-w-xs truncate">
                      {c.eligibilityReason}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => dryRunMutation.mutate(c.clusterId)}
                        disabled={dryRunMutation.isPending}
                        className="inline-flex items-center gap-1 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
                        Dry-run analysis
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleExportDossier(c.clusterId)}
                        className="inline-flex items-center gap-1 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        {copiedId === c.clusterId ? 'Copied!' : 'Export dossier JSON'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Briefs vs Dry Runs Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-2">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab('briefs')}
            className={`min-h-[40px] rounded-lg px-3 py-1.5 text-sm font-medium ${
              tab === 'briefs'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Briefs
          </button>
          <button
            type="button"
            onClick={() => setTab('dry_runs')}
            className={`min-h-[40px] rounded-lg px-3 py-1.5 text-sm font-medium ${
              tab === 'dry_runs'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Dry runs
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Filter by verdict"
            value={verdictFilter}
            onChange={(e) => setVerdictFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="">All verdicts</option>
            <option value="proceed">proceed</option>
            <option value="hold">hold</option>
            <option value="drop">drop</option>
          </select>
          <select
            aria-label="Filter by hold type"
            value={holdTypeFilter}
            onChange={(e) => setHoldTypeFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="">All hold types</option>
            <option value="payment_evidence_missing">Ready for interviews (payment_evidence_missing)</option>
            <option value="pain_evidence_missing">pain_evidence_missing</option>
            <option value="scope_mixed">scope_mixed</option>
            <option value="product_feedback_only">product_feedback_only</option>
            <option value="other">other</option>
          </select>
          {tab === 'briefs' && (
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="">All statuses</option>
              <option value="awaiting_concepts">awaiting_concepts</option>
              <option value="hold">hold</option>
              <option value="dropped">dropped</option>
              <option value="failed_retryable">failed_retryable</option>
              <option value="failed_permanent">failed_permanent</option>
            </select>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Cluster</th>
              <th className="px-4 py-3">Verdict</th>
              <th className="px-4 py-3">Evidence Strength</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Cluster Score</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {briefs.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-4">
                  {briefsQuery.isLoading ? (
                    <div className="py-4 text-center text-xs text-slate-600 dark:text-slate-300">
                      Loading...
                    </div>
                  ) : (
                    <EmptyState
                      title={tab === 'dry_runs' ? 'No dry runs yet' : 'No opportunity briefs yet'}
                      hint={
                        tab === 'dry_runs'
                          ? 'Click "Dry-run analysis" on any cluster above to test an analysis without saving a production brief.'
                          : 'Click "Run Brain on Eligible Clusters" above once clusters have enough verified records.'
                      }
                    />
                  )}
                </td>
              </tr>
            ) : (
              briefs.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3 font-medium">
                    <Link
                      to={`/brain/${b.id}`}
                      className="text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      {b.briefTitle || b.clusterTitle}
                    </Link>
                    {b.isDryRun && b.ineligibilityReason && (
                      <div className="mt-1 rounded bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                        Ineligible reason: {b.ineligibilityReason}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs font-semibold uppercase">
                    {b.verdict ?? '—'}
                    {b.verdict === 'hold' && b.holdType && (
                      <span
                        className={`ml-1.5 rounded px-1.5 py-0.5 text-[10px] normal-case ${
                          b.holdType === 'payment_evidence_missing'
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-semibold'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {b.holdType === 'payment_evidence_missing'
                          ? 'Ready for interviews'
                          : b.holdType}
                      </span>
                    )}
                    {b.downgradedFromProceed && (
                      <span className="ml-1.5 rounded bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                        downgraded
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs">{b.analysis?.evidence_strength ?? '—'}</td>
                  <td className="px-4 py-3 text-xs">
                    {b.status}
                    {b.errorCode && (
                      <span className="ml-1.5 rounded bg-rose-100 dark:bg-rose-950 px-1.5 py-0.5 text-[10px] text-rose-700 dark:text-rose-300">
                        {b.errorCode}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {(b.clusterScore ?? 0).toFixed(2)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
