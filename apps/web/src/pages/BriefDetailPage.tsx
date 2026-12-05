import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BriefConceptEntry,
  EvidencePlan,
  EvidencePlanV2,
  OpportunityBriefDto,
  SpeculativeConceptRunDto,
} from '@painradar/shared';

function isEvidencePlanV2(plan: EvidencePlan): plan is EvidencePlanV2 {
  return (
    Array.isArray(plan.evidence_needed) &&
    plan.evidence_needed.length > 0 &&
    typeof plan.evidence_needed[0] === 'object'
  );
}
import { ArrowLeft, ExternalLink, FlaskConical } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { apiFetch } from '../api/client';
import { ErrorBanner, LoadingSkeleton } from '../components/QueryFeedback';
import { useToast } from '../components/Toast';

interface BriefDetailResponse {
  brief: OpportunityBriefDto & {
    rawInput?: string | null;
    rawOutput?: string | null;
  };
  storedRecords: Array<{
    id: string;
    authorLabel: string;
    authorHandle: string | null;
    evidenceVoice: string | null;
    painStatement: string;
    verbatimQuote: string;
    painIntensity: number;
    paySignal: string | null;
    solutionStatus: string | null;
    solvedBy: string | null;
    solvedByIsAnnouncedProduct: boolean;
    source: string;
    itemTitle: string;
    itemUrl: string;
  }>;
  sourceItems?: Array<{
    id: string;
    title: string;
    source: string;
    url: string;
    kind: string;
  }>;
  speculativeRuns?: SpeculativeConceptRunDto[];
}

function ConceptCard({ entry, index }: { entry: BriefConceptEntry; index: number }) {
  const c = entry.concept;
  const critic = entry.critic;
  const vp = entry.validationPlan;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
            Concept #{index + 1}
          </div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {c.one_liner}
          </h3>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {entry.isThin && (
            <span className="rounded-full bg-amber-100 dark:bg-amber-950 px-2 py-0.5 font-medium text-amber-800 dark:text-amber-300">
              thin (&lt; 2 authors)
            </span>
          )}
          {entry.builderOnly && (
            <span className="rounded-full bg-slate-200 dark:bg-slate-800 px-2 py-0.5 font-medium">
              builder-only
            </span>
          )}
          {entry.overlapWarning && (
            <span className="rounded-full bg-rose-100 dark:bg-rose-950 px-2 py-0.5 font-medium text-rose-700 dark:text-rose-300">
              overlap warning
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-2 text-xs sm:grid-cols-2">
        <div>
          <span className="font-semibold text-slate-500">Target customer:</span> {c.target_customer}
        </div>
        <div>
          <span className="font-semibold text-slate-500">Wedge:</span> {c.wedge}
        </div>
        <div className="sm:col-span-2">
          <span className="font-semibold text-slate-500">Pricing hypothesis:</span>{' '}
          {c.pricing_hypothesis}
        </div>
      </div>

      <div className="grid gap-3 text-xs sm:grid-cols-2">
        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3">
          <div className="font-semibold mb-1">MVP Scope</div>
          <ul className="list-disc pl-4 space-y-0.5">
            {c.mvp_scope.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3">
          <div className="font-semibold mb-1">Not in MVP</div>
          <ul className="list-disc pl-4 space-y-0.5">
            {c.not_in_mvp.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </div>
      </div>

      {c.possible_competitors_to_verify.length > 0 && (
        <div className="text-xs">
          <span className="font-semibold text-slate-500">Possible competitors (to verify):</span>{' '}
          {c.possible_competitors_to_verify.join(', ')}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
        <span className="text-slate-500">Evidence records:</span>
        {c.evidence_record_ids.map((rid) => (
          <a
            key={rid}
            href={`#record-${rid}`}
            className="text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            {rid}
          </a>
        ))}
      </div>

      {/* Critic */}
      <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Critic ({entry.criticStatus})
          </span>
          {critic && (
            <div className="flex items-center gap-2 text-xs">
              <span className="font-mono font-semibold">Total: {critic.total}/35</span>
              <span className="rounded-full bg-indigo-100 dark:bg-indigo-950 px-2 py-0.5 font-semibold uppercase text-indigo-700 dark:text-indigo-300">
                {critic.verdict}
              </span>
            </div>
          )}
        </div>

        {entry.criticError && (
          <p className="text-xs text-rose-600">Critic error: {entry.criticError}</p>
        )}

        {critic && (
          <div className="space-y-2 text-xs">
            <div className="grid gap-1.5 sm:grid-cols-2">
              {Object.entries(critic.scores).map(([dim, val]) => (
                <div key={dim} className="rounded bg-slate-50 dark:bg-slate-950 p-2">
                  <span className="font-semibold">{dim}:</span> {val.score}/5 — {val.reason}
                </div>
              ))}
            </div>
            <div>
              <span className="font-semibold text-slate-500">Cheapest test:</span>{' '}
              {critic.cheapest_test}
            </div>
            <div>
              <span className="font-semibold text-slate-500">Killer risks:</span>{' '}
              {critic.killer_risks.join(' · ')}
            </div>
            <div>
              <span className="font-semibold text-slate-500">Kill criteria:</span>{' '}
              {critic.kill_criteria.join(' · ')}
            </div>
            {critic.outside_knowledge_claims.length > 0 && (
              <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30 p-2.5 space-y-1">
                <div className="font-semibold text-amber-900 dark:text-amber-200">
                  Outside Knowledge Claims (unverified)
                </div>
                <ul className="space-y-1">
                  {critic.outside_knowledge_claims.map((okc, idx) => (
                    <li key={idx} className="flex flex-wrap items-center gap-2">
                      <span>{okc.claim}</span>
                      <span className="rounded bg-amber-200 dark:bg-amber-900 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-950 dark:text-amber-100">
                        verify by search
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Validation Plan (only when critic verdict === 'interview') */}
      {vp && (
        <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2 text-xs">
          <div className="font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
            Validation Plan ({vp.time_box} days)
          </div>
          <div>
            <span className="font-semibold text-slate-500">Who to interview:</span>{' '}
            {vp.who_to_interview.join(', ')}
          </div>
          <div>
            <span className="font-semibold text-slate-500">Where to find them:</span>{' '}
            {vp.where_to_find_them.join(', ')}
          </div>
          <div>
            <span className="font-semibold text-slate-500">Landing page test:</span>{' '}
            <strong>{vp.landing_page_test.headline}</strong> — {vp.landing_page_test.promise} (CTA:{' '}
            {vp.landing_page_test.call_to_action})
          </div>
          <div>
            <span className="font-semibold text-slate-500">Success / Kill thresholds:</span>{' '}
            {vp.success_threshold} | Kill: {vp.kill_threshold}
          </div>
          <div>
            <span className="font-semibold text-slate-500">Screener questions:</span>
            <ol className="list-decimal pl-4">
              {vp.screener_questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ol>
          </div>
          <div>
            <span className="font-semibold text-slate-500">Interview questions (past behavior):</span>
            <ol className="list-decimal pl-4">
              {vp.interview_questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}

export function BriefDetailPage() {
  const { id } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [showTrace, setShowTrace] = useState(false);
  const [reviewerNote, setReviewerNote] = useState('');
  const [reviewTags, setReviewTags] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [noteDate, setNoteDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [noteType, setNoteType] = useState<'reddit' | 'upwork' | 'survey' | 'interview' | 'other'>(
    'interview',
  );
  const [noteSummary, setNoteSummary] = useState('');
  const [noteResponses, setNoteResponses] = useState('');
  const [notePaid, setNotePaid] = useState('');

  const detailQuery = useQuery({
    queryKey: ['brain-brief', id],
    enabled: Boolean(id),
    queryFn: () => apiFetch<BriefDetailResponse>(`/brain/briefs/${id}`),
  });

  const reviewMutation = useMutation({
    mutationFn: (payload: {
      status: 'shortlisted' | 'interviewing' | 'rejected' | 'killed';
      reviewerNote?: string;
      tags?: string[];
    }) =>
      apiFetch(`/brain/briefs/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (_data, variables) => {
      setReviewError(null);
      void queryClient.invalidateQueries({ queryKey: ['brain-brief', id] });
      void queryClient.invalidateQueries({ queryKey: ['brain-briefs'] });
      void queryClient.invalidateQueries({ queryKey: ['kill-log'] });
      toast.success(`Brief marked as ${variables.status}`);
    },
    onError: (err) => {
      const msg = (err as Error).message;
      setReviewError(msg);
      toast.error(msg || 'Review action failed');
    },
  });

  const addEvidenceNoteMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/brain/briefs/${id}/evidence-notes`, {
        method: 'POST',
        body: JSON.stringify({
          date: noteDate,
          type: noteType,
          summary: noteSummary.trim(),
          responsesCount: noteResponses ? Number(noteResponses) : undefined,
          paidCount: notePaid ? Number(notePaid) : undefined,
        }),
      }),
    onSuccess: () => {
      setNoteSummary('');
      setNoteResponses('');
      setNotePaid('');
      void queryClient.invalidateQueries({ queryKey: ['brain-brief', id] });
      toast.success('Field evidence note added');
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to add evidence note'),
  });

  const speculativeMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ jobId: string; status: string }>('/brain/concepts/dry-run', {
        method: 'POST',
        body: JSON.stringify({ briefId: id }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['brain-brief', id] });
      toast.success('Speculative concepts dry run queued');
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to queue dry run'),
  });

  if (detailQuery.isLoading) {
    return <LoadingSkeleton label="Loading opportunity brief..." />;
  }

  if (detailQuery.isError) {
    return (
      <ErrorBanner
        message={`Failed to load opportunity brief: ${(detailQuery.error as Error).message}`}
        onRetry={() => void detailQuery.refetch()}
      />
    );
  }

  const data = detailQuery.data;
  if (!data) {
    return <div className="text-sm text-rose-600">Opportunity brief not found.</div>;
  }

  const { brief, storedRecords, sourceItems = [], speculativeRuns = [] } = data;
  const a = brief.analysis;
  const canRunSpeculative =
    brief.status === 'hold' || (brief.status === 'dry_run' && brief.verdict === 'hold');

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/brain"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Brain Briefs
        </Link>
        {(brief.rawInput || brief.rawOutput) && (
          <button
            type="button"
            onClick={() => setShowTrace((v) => !v)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {showTrace ? 'Hide raw input/output' : 'Show raw input/output'}
          </button>
        )}
      </div>

      <header className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
        {brief.isDryRun && (
          <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            <strong>Dry Run</strong>
            {brief.ineligibilityReason
              ? ` — Cluster was ineligible: ${brief.ineligibilityReason}`
              : ' — Gate, kill log, and lastBrainRunAt were not modified.'}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            {brief.briefTitle || brief.clusterTitle}
          </h1>
          <span className="rounded-full bg-indigo-100 dark:bg-indigo-950 px-2.5 py-0.5 text-xs font-semibold uppercase text-indigo-700 dark:text-indigo-300">
            {brief.verdict ?? 'no verdict'}
          </span>
          {brief.verdict === 'hold' && brief.holdType && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                brief.holdType === 'payment_evidence_missing'
                  ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {brief.holdType === 'payment_evidence_missing'
                ? 'Ready for interviews'
                : brief.holdType}
            </span>
          )}
          <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs">
            {brief.status}
          </span>
          {a?.cluster_coherence && (
            <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs">
              Coherence: {a.cluster_coherence}
            </span>
          )}
          {(brief.phase3CallCount ?? 0) > 0 && (
            <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs font-mono">
              Phase 3 LLM calls: {brief.phase3CallCount}
            </span>
          )}
        </div>
        {canRunSpeculative && (
          <div className="pt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => speculativeMutation.mutate()}
              disabled={speculativeMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-3 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              {speculativeMutation.isPending
                ? 'Queuing speculative dry-run...'
                : 'Run Speculative Concepts Dry-Run (hold brief)'}
            </button>
            {speculativeMutation.isSuccess && (
              <span className="text-xs text-amber-700 dark:text-amber-300">
                Speculative dry-run queued. Refresh in a few seconds.
              </span>
            )}
          </div>
        )}
        {brief.verdictReason && (
          <p className="text-sm text-slate-700 dark:text-slate-300">{brief.verdictReason}</p>
        )}
        {brief.errorMessage && (
          <p className="text-xs text-rose-600 dark:text-rose-400">
            Error ({brief.errorCode}): {brief.errorMessage}
          </p>
        )}
      </header>

      {showTrace && (brief.rawInput || brief.rawOutput) && (
        <section className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 p-4 space-y-3 text-xs">
          <div className="text-slate-500">
            Model: <strong>{brief.model}</strong> · Prompt:{' '}
            <strong>{brief.promptVersions?.analysis}</strong>
          </div>
          {brief.rawInput && (
            <div>
              <div className="font-semibold mb-1">Raw Input Sent to Gemini</div>
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded bg-white dark:bg-slate-950 p-2 text-[11px]">
                {brief.rawInput}
              </pre>
            </div>
          )}
          {brief.rawOutput && (
            <div>
              <div className="font-semibold mb-1">Raw Model Output</div>
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded bg-white dark:bg-slate-950 p-2 text-[11px]">
                {brief.rawOutput}
              </pre>
            </div>
          )}
        </section>
      )}

      {a && (
        <div className="grid gap-4">
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="text-base font-semibold">Opportunity Analysis</h2>
            <div className="text-sm space-y-2">
              <div>
                <span className="font-medium text-slate-500">JTBD:</span>{' '}
                {a.problem_as_job_to_be_done}
              </div>
              <div>
                <span className="font-medium text-slate-500">Segment:</span> {a.segment}
              </div>
              <div>
                <span className="font-medium text-slate-500">Frequency & Severity:</span>{' '}
                {a.frequency_and_severity}
              </div>
              <div>
                <span className="font-medium text-slate-500">Gap Hypothesis:</span>{' '}
                {a.gap_hypothesis}
              </div>
              <div>
                <span className="font-medium text-slate-500">Evidence Strength:</span>{' '}
                {a.evidence_strength}
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="text-base font-semibold">Cited Claims</h2>
            <ul className="space-y-2 text-sm">
              {a.claims.map((c, idx) => (
                <li key={idx} className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3">
                  <div>{c.claim}</div>
                  <div className="mt-1 text-[11px] font-mono text-slate-500">
                    Records: {c.record_ids.join(', ')}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="text-base font-semibold">Disconfirming Evidence & Alternatives</h2>
            {a.disconfirming_evidence.length === 0 ? (
              <p className="text-xs text-slate-500">None listed.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {a.disconfirming_evidence.map((d, idx) => (
                  <li key={idx} className="rounded-lg bg-rose-50/60 dark:bg-rose-950/20 p-3">
                    <div>{d.point}</div>
                    <div className="mt-1 text-[11px] font-mono text-slate-500">
                      Records: {d.record_ids.join(', ') || 'none'}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {a.alternatives_in_evidence.length > 0 && (
              <div className="pt-2 space-y-1.5">
                <div className="text-xs font-semibold text-slate-500">Alternatives in Evidence</div>
                {a.alternatives_in_evidence.map((alt, idx) => (
                  <div key={idx} className="text-xs text-slate-700 dark:text-slate-300">
                    <strong>{alt.name}</strong> — {alt.note} ({alt.record_ids.join(', ')})
                  </div>
                ))}
              </div>
            )}
          </section>

          {a.product_feedback.length > 0 && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
              <h2 className="text-base font-semibold">Product-Feedback Records (Excluded)</h2>
              <ul className="space-y-2 text-xs">
                {a.product_feedback.map((pf, idx) => (
                  <li key={idx} className="rounded bg-slate-50 dark:bg-slate-950 p-2.5">
                    {pf.point} ({pf.record_ids.join(', ')})
                  </li>
                ))}
              </ul>
            </section>
          )}

          {a.sub_problems && a.sub_problems.length > 0 && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
              <h2 className="text-base font-semibold">Sub-Problems</h2>
              <ul className="space-y-2 text-sm">
                {a.sub_problems.map((sp, idx) => (
                  <li key={idx} className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3">
                    <div className="font-medium">{sp.label}</div>
                    <div className="mt-1 flex flex-wrap gap-2 text-[11px] font-mono">
                      {sp.record_ids.map((rid) => (
                        <a
                          key={rid}
                          href={`#record-${rid}`}
                          className="text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          {rid}
                        </a>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
            <h2 className="text-base font-semibold">Missing Evidence</h2>
            {a.missing_evidence.length === 0 ? (
              <p className="text-xs text-slate-500">None listed.</p>
            ) : (
              <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700 dark:text-slate-300">
                {a.missing_evidence.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {brief.evidencePlan && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">
              Evidence Plan ({brief.evidencePlanStatus ?? 'done'})
            </h2>
          </div>

          {brief.evidencePlanWarnings && brief.evidencePlanWarnings.length > 0 && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
              {brief.evidencePlanWarnings.map((w, idx) => (
                <div key={idx}>{w}</div>
              ))}
            </div>
          )}

          {isEvidencePlanV2(brief.evidencePlan) ? (
            <div className="space-y-4">
              <div>
                <div className="font-semibold text-slate-500 mb-1.5">
                  Sequenced Evidence Needed (Prevalence → Coping/Spend → Willingness to Pay)
                </div>
                <div className="space-y-2">
                  {brief.evidencePlan.evidence_needed.map((ev, idx) => (
                    <div key={idx} className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-indigo-100 dark:bg-indigo-950 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700 dark:text-indigo-300">
                          {ev.stage}
                        </span>
                        <span className="text-slate-500">
                          Addresses: <strong>{ev.addresses}</strong>
                        </span>
                      </div>
                      <div className="text-slate-900 dark:text-slate-100 font-medium">
                        {ev.description}
                      </div>
                      <div>
                        <span className="rounded bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                          proposed_threshold: {ev.proposed_threshold}
                        </span>{' '}
                        <span className="text-slate-500">— {ev.rationale}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="font-semibold text-slate-500 mb-1.5">Where to Collect It</div>
                <div className="space-y-2">
                  {brief.evidencePlan.collection_channels.map((ch, idx) => (
                    <div key={idx} className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase">
                          {ch.channel_type}
                        </span>
                        <strong>{ch.name}</strong>
                        {ch.verify_exists && (
                          <span className="rounded bg-amber-200 dark:bg-amber-900 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-950 dark:text-amber-100">
                            verify exists
                          </span>
                        )}
                      </div>
                      <div className="text-slate-600 dark:text-slate-400">{ch.why_relevant}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        Search phrases: {ch.search_phrases.join(' | ')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="font-semibold text-slate-500 mb-1.5">Interview Targets</div>
                <ul className="space-y-1.5">
                  {brief.evidencePlan.interview_targets.map((t, idx) => (
                    <li key={idx} className="rounded bg-slate-50 dark:bg-slate-950 p-2.5">
                      <strong>{t.role}</strong> — {t.why_this_role}{' '}
                      <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400">
                        ({t.record_ids.map((rid) => (
                          <a key={rid} href={`#record-${rid}`} className="mr-1.5 hover:underline">
                            {rid}
                          </a>
                        ))})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <div className="font-semibold text-slate-500 mb-1.5">
                  5 Past-Behavior Interview Questions
                </div>
                <ol className="list-decimal pl-5 space-y-1.5">
                  {brief.evidencePlan.interview_questions.map((q, idx) => (
                    <li key={idx}>
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {q.question}
                      </div>
                      <div className="text-[11px] text-slate-500">Purpose: {q.purpose}</div>
                    </li>
                  ))}
                </ol>
              </div>

              <div>
                <div className="font-semibold text-slate-500 mb-1">Stop Criteria (when to drop)</div>
                <ul className="list-disc pl-5 space-y-0.5 text-rose-700 dark:text-rose-300">
                  {brief.evidencePlan.stop_criteria.map((sc, idx) => (
                    <li key={idx}>{sc}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <div className="font-semibold text-slate-500 mb-1">
                  Measurable Evidence Needed to Move to Proceed
                </div>
                <ul className="list-disc pl-5 space-y-1">
                  {brief.evidencePlan.evidence_needed.map((ev, idx) => (
                    <li key={idx}>{ev}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-slate-500 mb-1">Where to Collect It</div>
                <ul className="space-y-1.5">
                  {brief.evidencePlan.collection_channels.map((ch, idx) => (
                    <li key={idx} className="rounded bg-slate-50 dark:bg-slate-950 p-2">
                      <strong>{ch.source}</strong> · Communities: {ch.communities.join(', ') || 'n/a'} ·
                      Phrases: <span className="font-mono">{ch.search_phrases.join(', ')}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <span className="font-semibold text-slate-500">Interview targets (roles):</span>{' '}
                {brief.evidencePlan.interview_targets.join(', ')}
              </div>
              <div>
                <div className="font-semibold text-slate-500 mb-1">
                  5 Past-Behavior Interview Questions
                </div>
                <ol className="list-decimal pl-5 space-y-1">
                  {brief.evidencePlan.interview_questions.map((q, idx) => (
                    <li key={idx}>{q}</li>
                  ))}
                </ol>
              </div>
            </div>
          )}
        </section>
      )}

      {brief.concepts && brief.concepts.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold">
            Product Concepts ({brief.concepts.length}) · {brief.conceptsStatus ?? 'done'}
          </h2>
          {brief.concepts.map((entry, idx) => (
            <ConceptCard key={idx} entry={entry} index={idx} />
          ))}
        </section>
      )}

      {speculativeRuns.length > 0 && (
        <section className="space-y-3">
          <div className="rounded-lg border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            <strong>Speculative Concepts Dry-Run</strong> — Prompt-testing output only (expires in
            30 days). Does not affect brief status, kill log, or shortlist.
          </div>
          {speculativeRuns.map((sr) => (
            <div key={sr.id} className="space-y-3">
              <div className="text-xs text-slate-500">
                Run {new Date(sr.createdAt).toLocaleString()} · status: {sr.status} · LLM calls:{' '}
                {sr.phase3CallCount}
              </div>
              {sr.concepts.map((entry, idx) => (
                <ConceptCard key={idx} entry={entry} index={idx} />
              ))}
            </div>
          ))}
        </section>
      )}

      {!brief.isDryRun && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Human Review Actions</h2>
            {brief.reviewerNote && (
              <span className="text-slate-500">Current note: {brief.reviewerNote}</span>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              placeholder="Reviewer note (required for Reject or Kill)..."
              value={reviewerNote}
              onChange={(e) => setReviewerNote(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />
            <input
              type="text"
              placeholder="Optional tags for kill log (comma-separated)..."
              value={reviewTags}
              onChange={(e) => setReviewTags(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />
          </div>
          {reviewError && (
            <div role="alert" className="text-rose-600 dark:text-rose-400">
              {reviewError}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['shortlisted', 'Shortlist', 'bg-emerald-600 hover:bg-emerald-700 text-white'],
                ['interviewing', 'Mark Interviewing', 'bg-indigo-600 hover:bg-indigo-700 text-white'],
                ['rejected', 'Reject', 'bg-slate-600 hover:bg-slate-700 text-white'],
                ['killed', 'Kill (add to Kill Log)', 'bg-rose-600 hover:bg-rose-700 text-white'],
              ] as const
            ).map(([statusVal, label, cls]) => (
              <button
                key={statusVal}
                type="button"
                disabled={reviewMutation.isPending}
                onClick={() => {
                  if (
                    (statusVal === 'rejected' || statusVal === 'killed') &&
                    !reviewerNote.trim()
                  ) {
                    setReviewError(`A reviewer note is required to mark as ${statusVal}.`);
                    return;
                  }
                  const tags = reviewTags
                    .split(',')
                    .map((t) => t.trim())
                    .filter(Boolean);
                  reviewMutation.mutate({
                    status: statusVal,
                    reviewerNote: reviewerNote.trim() || undefined,
                    tags,
                  });
                }}
                className={`rounded-lg px-3 py-1.5 font-medium disabled:opacity-50 ${cls}`}
              >
                {reviewMutation.isPending && reviewMutation.variables?.status === statusVal
                  ? 'Saving...'
                  : label}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Field Evidence Notes */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
        <h2 className="text-base font-semibold">
          Field Evidence Notes ({brief.fieldEvidenceNotes?.length ?? 0})
        </h2>
        {(brief.fieldEvidenceNotes ?? []).length > 0 && (
          <ul className="space-y-2">
            {(brief.fieldEvidenceNotes ?? []).map((note) => (
              <li
                key={note.id}
                className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1"
              >
                <div className="flex flex-wrap items-center gap-2 text-slate-500">
                  <span className="rounded bg-indigo-100 dark:bg-indigo-950 px-1.5 py-0.5 font-semibold uppercase text-indigo-700 dark:text-indigo-300">
                    {note.type}
                  </span>
                  <span>{note.date}</span>
                  {note.responsesCount !== null && note.responsesCount !== undefined && (
                    <span>Responses: {note.responsesCount}</span>
                  )}
                  {note.paidCount !== null && note.paidCount !== undefined && (
                    <span>Paid: {note.paidCount}</span>
                  )}
                </div>
                <p className="text-slate-900 dark:text-slate-100">{note.summary}</p>
              </li>
            ))}
          </ul>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (noteSummary.trim()) addEvidenceNoteMutation.mutate();
          }}
          className="grid gap-2 sm:grid-cols-4 pt-1"
        >
          <input
            type="date"
            value={noteDate}
            onChange={(e) => setNoteDate(e.target.value)}
            required
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
          />
          <select
            value={noteType}
            onChange={(e) =>
              setNoteType(
                e.target.value as 'reddit' | 'upwork' | 'survey' | 'interview' | 'other',
              )
            }
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
          >
            <option value="interview">interview</option>
            <option value="survey">survey</option>
            <option value="reddit">reddit</option>
            <option value="upwork">upwork</option>
            <option value="other">other</option>
          </select>
          <input
            type="number"
            min={0}
            placeholder="Responses (opt)"
            value={noteResponses}
            onChange={(e) => setNoteResponses(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
          />
          <input
            type="number"
            min={0}
            placeholder="Paid count (opt)"
            value={notePaid}
            onChange={(e) => setNotePaid(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
          />
          <textarea
            rows={2}
            required
            placeholder="Summary of field evidence..."
            value={noteSummary}
            onChange={(e) => setNoteSummary(e.target.value)}
            className="sm:col-span-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
          />
          <button
            type="submit"
            disabled={addEvidenceNoteMutation.isPending || !noteSummary.trim()}
            className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 font-medium disabled:opacity-50"
          >
            {addEvidenceNoteMutation.isPending ? 'Saving...' : 'Add Evidence Note'}
          </button>
        </form>
      </section>

      {sourceItems.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h2 className="text-base font-semibold">Source Items ({sourceItems.length})</h2>
          <ul className="space-y-2 text-xs">
            {sourceItems.map((si) => (
              <li
                key={si.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-2.5"
              >
                <div>
                  <span className="font-medium text-slate-900 dark:text-slate-100">{si.title}</span>
                  <span className="ml-2 text-slate-500">
                    {si.source} · {si.kind}
                  </span>
                </div>
                <a
                  href={si.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <h2 className="text-base font-semibold">
          Stored Verified Quotes ({storedRecords.length})
        </h2>
        <div className="space-y-2">
          {storedRecords.map((r) => (
            <div
              key={r.id}
              id={`record-${r.id}`}
              className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1"
            >
              <div className="flex items-center justify-between gap-2 text-slate-500">
                <span>
                  <strong>{r.authorHandle || r.authorLabel}</strong> · {r.evidenceVoice} · intensity{' '}
                  {r.painIntensity}/5 · {r.paySignal}
                </span>
                <a
                  href={r.itemUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  {r.source} <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {r.painStatement}
              </div>
              <blockquote className="border-l-2 border-indigo-400 pl-2.5 italic text-slate-600 dark:text-slate-400">
                &ldquo;{r.verbatimQuote}&rdquo;
              </blockquote>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
