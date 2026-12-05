import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { OpportunityBriefDto } from '@painradar/shared';
import { Play } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api/client';

export function BrainPage() {
  const queryClient = useQueryClient();
  const [verdictFilter, setVerdictFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const briefsQuery = useQuery({
    queryKey: ['brain-briefs', verdictFilter, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (verdictFilter) params.set('verdict', verdictFilter);
      if (statusFilter) params.set('status', statusFilter);
      const qs = params.toString();
      return apiFetch<{ briefs: OpportunityBriefDto[] }>(`/brain/briefs${qs ? `?${qs}` : ''}`);
    },
  });

  const runBrainMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ queued: number; ineligible: number }>('/brain/run', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['brain-briefs'] });
    },
  });

  const briefs = briefsQuery.data?.briefs ?? [];

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Brain Opportunity Briefs
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Evidence-grounded opportunity analyses and gate verdicts (read-only Phase 2 view).
          </p>
        </div>
        <button
          type="button"
          onClick={() => runBrainMutation.mutate()}
          disabled={runBrainMutation.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-medium disabled:opacity-60"
        >
          <Play className="w-4 h-4" />
          {runBrainMutation.isPending ? 'Queuing...' : 'Run Brain on Eligible Clusters'}
        </button>
      </header>

      {runBrainMutation.data && (
        <div className="rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/30 p-3 text-xs text-indigo-800 dark:text-indigo-200">
          Queued {runBrainMutation.data.queued} eligible cluster(s). Ineligible:{' '}
          {runBrainMutation.data.ineligible}.
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <select
          value={verdictFilter}
          onChange={(e) => setVerdictFilter(e.target.value)}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
        >
          <option value="">All verdicts</option>
          <option value="proceed">proceed</option>
          <option value="hold">hold</option>
          <option value="drop">drop</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
        >
          <option value="">All statuses</option>
          <option value="awaiting_concepts">awaiting_concepts</option>
          <option value="hold">hold</option>
          <option value="dropped">dropped</option>
          <option value="failed_retryable">failed_retryable</option>
          <option value="failed_permanent">failed_permanent</option>
        </select>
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
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  {briefsQuery.isLoading
                    ? 'Loading briefs...'
                    : 'No opportunity briefs yet. Run Brain on eligible clusters.'}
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
                      {b.clusterTitle}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-xs font-semibold uppercase">
                    {b.verdict ?? '—'}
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
