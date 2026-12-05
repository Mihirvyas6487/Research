import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { OpportunityBriefDto } from '@painradar/shared';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { apiFetch } from '../api/client';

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
}

export function BriefDetailPage() {
  const { id } = useParams();
  const [showTrace, setShowTrace] = useState(false);

  const detailQuery = useQuery({
    queryKey: ['brain-brief', id],
    enabled: Boolean(id),
    queryFn: () => apiFetch<BriefDetailResponse>(`/brain/briefs/${id}`),
  });

  if (detailQuery.isLoading) {
    return <div className="text-sm text-slate-500">Loading opportunity brief...</div>;
  }

  const data = detailQuery.data;
  if (!data) {
    return <div className="text-sm text-rose-600">Opportunity brief not found.</div>;
  }

  const { brief, storedRecords, sourceItems = [] } = data;
  const a = brief.analysis;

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
          <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs">
            {brief.status}
          </span>
          {a?.cluster_coherence && (
            <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs">
              Coherence: {a.cluster_coherence}
            </span>
          )}
        </div>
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
