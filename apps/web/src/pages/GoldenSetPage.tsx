import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PainRecordDto } from '@painradar/shared';
import { CheckCircle2, Play, XCircle, AlertTriangle } from 'lucide-react';
import { apiFetch } from '../api/client';
import { Button } from '../components/Button';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../components/QueryFeedback';
import { useToast } from '../components/Toast';

interface GoldenSetCaseItem {
  caseId: string;
  testNumber: number;
  name: string;
  expectedSummary: string;
  notes: string;
  matchTitleSubstring: string | null;
  matchedItem: {
    id: string;
    title: string;
    source: string;
    externalId: string;
    url: string;
    status: string;
  } | null;
  records: PainRecordDto[];
  passed: boolean | null;
  details: string;
}

export function GoldenSetPage() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const goldenQuery = useQuery({
    queryKey: ['golden-set'],
    queryFn: () => apiFetch<{ cases: GoldenSetCaseItem[] }>('/golden-set'),
  });

  const runMutation = useMutation({
    mutationFn: (caseId?: string) =>
      apiFetch<{ queued: number; unmatched: string[] }>('/golden-set/run', {
        method: 'POST',
        body: JSON.stringify(caseId ? { caseId } : {}),
      }),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['golden-set'] });
      toast.success(`Queued ${data.queued} extraction job(s)`);
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to queue golden-set run'),
  });

  const importSamplesMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ created: number; existing: number }>('/golden-set/import-samples', {
        method: 'POST',
      }),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['golden-set'] });
      toast.success(`Imported ${data.created} sample item(s)`);
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to import sample items'),
  });

  const cases = goldenQuery.data?.cases ?? [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Golden-Set Acceptance Tests
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Side-by-side expected vs actual extraction v2 results for Section 10 tests 1–8.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            loading={importSamplesMutation.isPending}
            onClick={() => importSamplesMutation.mutate()}
          >
            {importSamplesMutation.isPending ? 'Importing...' : 'Import Public Sample Items'}
          </Button>
          <Button
            loading={runMutation.isPending}
            onClick={() => runMutation.mutate(undefined)}
          >
            <Play className="w-4 h-4" aria-hidden="true" />
            {runMutation.isPending ? 'Queuing...' : 'Run All Matched Cases'}
          </Button>
        </div>
      </header>

      {goldenQuery.isError && (
        <ErrorBanner
          message={(goldenQuery.error as Error).message || 'Failed to load golden-set cases'}
          onRetry={() => void goldenQuery.refetch()}
        />
      )}

      {runMutation.data && (
        <div className="rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/30 p-3 text-xs text-indigo-800 dark:text-indigo-200">
          Queued {runMutation.data.queued} extraction job(s). Unmatched:{' '}
          {runMutation.data.unmatched.length > 0 ? runMutation.data.unmatched.join(', ') : 'none'}.
          Refresh in a few seconds as the worker completes.
        </div>
      )}

      {goldenQuery.isLoading ? (
        <LoadingSkeleton label="Loading golden-set cases..." />
      ) : cases.length === 0 ? (
        <EmptyState
          title="No golden-set cases configured"
          hint="Import public sample items to populate and run the extraction acceptance suite."
        />
      ) : (
        <div className="space-y-4">
          {cases.map((c) => (
            <div
              key={c.caseId}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      {c.name}
                    </h2>
                    {c.passed === true && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-950 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="w-3.5 h-3.5" /> PASS
                      </span>
                    )}
                    {c.passed === false && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 dark:bg-rose-950 px-2.5 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                        <XCircle className="w-3.5 h-3.5" /> FAIL
                      </span>
                    )}
                    {c.passed === null && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 dark:bg-amber-950 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="w-3.5 h-3.5" /> PENDING / UNMATCHED
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{c.details}</p>
                </div>

                {c.matchedItem && (
                  <button
                    type="button"
                    onClick={() => runMutation.mutate(c.caseId)}
                    disabled={runMutation.isPending}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Re-run case
                  </button>
                )}
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Expected
                  </div>
                  <p className="text-sm text-slate-800 dark:text-slate-200">{c.expectedSummary}</p>
                  {c.notes && <p className="text-xs text-slate-500">{c.notes}</p>}
                </div>

                <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Actual
                  </div>
                  {!c.matchedItem ? (
                    <div className="text-xs text-amber-600 dark:text-amber-400">
                      Unmatched item (looking for title matching &ldquo;{c.matchTitleSubstring}&rdquo;).
                    </div>
                  ) : (
                    <>
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        Matched: <strong>{c.matchedItem.title}</strong> ({c.matchedItem.source} ·{' '}
                        {c.matchedItem.status})
                      </div>
                      {c.records.length === 0 ? (
                        <div className="text-xs text-slate-500">0 pain records stored.</div>
                      ) : (
                        <div className="space-y-2">
                          {c.records.map((r) => (
                            <div
                              key={r.id}
                              className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-xs space-y-1"
                            >
                              <div className="flex flex-wrap gap-1.5 font-medium">
                                <span>{r.authorHandle || r.authorLabel}</span>
                                <span>· {r.postType}</span>
                                <span>· {r.evidenceVoice}</span>
                                <span>· pay: {r.paySignal}</span>
                                <span>· status: {r.solutionStatus}</span>
                                {r.solvedBy && <span>({r.solvedBy})</span>}
                                <span>· freq: {r.frequencySignal}</span>
                                <span>· intensity: {r.painIntensity}/5</span>
                                <span
                                  className={
                                    r.quoteVerified ? 'text-emerald-600' : 'text-rose-600 font-semibold'
                                  }
                                >
                                  · {r.quoteVerified ? 'quoteVerified' : 'NEEDS REVIEW'}
                                </span>
                              </div>
                              <div className="text-slate-700 dark:text-slate-300">
                                {r.painStatement}
                              </div>
                              <blockquote className="border-l-2 border-indigo-400 pl-2 italic text-slate-500">
                                &ldquo;{r.verbatimQuote}&rdquo;
                              </blockquote>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
