import React, { useEffect, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExtractionTraceDto, ItemDto, PainRecordDto } from '@painradar/shared';
import { ChevronDown, ChevronRight, ExternalLink, Sparkles } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { apiFetch } from '../api/client';
import { Button } from '../components/Button';
import { ErrorBanner, LoadingSkeleton, UpdatedAgo } from '../components/QueryFeedback';
import { useToast } from '../components/Toast';

interface ItemsPageResponse {
  items: ItemDto[];
  nextCursor: string | null;
}

interface ItemDetailResponse {
  item: ItemDto;
  painPoints?: Array<{
    id: string;
    who: string;
    problem: string;
    workaround: string | null;
    painLevel: number;
    payingSignal: string;
    evidenceQuote: string;
  }>;
  painRecords?: PainRecordDto[];
  latestTrace?: ExtractionTraceDto | null;
}

export function ExplorePage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const [debouncedQ, setDebouncedQ] = useState(() => searchParams.get('q') ?? '');
  const [status, setStatus] = useState('extracted');
  const [source, setSource] = useState('');
  const [needsReview, setNeedsReview] = useState(false);
  const [failedOnly, setFailedOnly] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showRawTrace, setShowRawTrace] = useState(false);

  useEffect(() => {
    const paramQ = searchParams.get('q');
    if (paramQ !== null && paramQ !== q) {
      setQ(paramQ);
      setDebouncedQ(paramQ);
    }
  }, [searchParams]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(timer);
  }, [q]);

  const detailQuery = useQuery({
    queryKey: ['item-detail', expandedId],
    enabled: Boolean(expandedId),
    queryFn: () => apiFetch<ItemDetailResponse>(`/items/${expandedId}`),
  });

  const reextractMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/items/${id}/reextract`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      toast.success('Item queued for re-extraction');
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to queue re-extraction');
    },
  });

  const promotePainMutation = useMutation({
    mutationFn: (payload: {
      who: string;
      problem: string;
      workaround: string | null;
      painLevel: number;
      payingSignal: string;
      evidenceQuote: string;
      painPointId: string;
      itemId: string;
      url: string;
    }) =>
      apiFetch('/log', {
        method: 'POST',
        body: JSON.stringify({
          title: payload.problem.slice(0, 80),
          who: payload.who,
          problem: payload.problem,
          currentWorkaround: payload.workaround || '',
          pain: payload.painLevel,
          willingnessToPay: payload.payingSignal,
          linkedPainPointIds: [payload.painPointId],
          linkedEvidence: [
            { itemId: payload.itemId, url: payload.url, quote: payload.evidenceQuote },
          ],
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['problem-log'] });
      toast.success('Promoted pain point to Problem Log');
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to promote pain point');
    },
  });

  const refilterMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ queued: number }>('/items/refilter', {
        method: 'POST',
        body: JSON.stringify(source ? { source } : {}),
      }),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      if (data.queued === 0) {
        toast.success('No filtered-out items to re-filter');
      } else {
        toast.success(`Queued ${data.queued} filtered item(s) for re-filtering`);
      }
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to queue re-filter');
    },
  });

  const itemsQuery = useInfiniteQuery({
    queryKey: ['items', debouncedQ, status, source, needsReview, failedOnly],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '25' });
      if (debouncedQ) params.set('q', debouncedQ);
      if (status) params.set('status', status);
      if (source) params.set('source', source);
      if (needsReview) params.set('needsReview', 'true');
      if (failedOnly) params.set('failedOnly', 'true');
      if (pageParam) params.set('cursor', pageParam);
      return apiFetch<ItemsPageResponse>(`/items?${params.toString()}`);
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const allItems = itemsQuery.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Explore Collected Items
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Browse and filter collected discussions and their deterministic signal scores.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <UpdatedAgo
            dataUpdatedAt={itemsQuery.dataUpdatedAt}
            isFetching={itemsQuery.isFetching}
            onRefresh={() => void itemsQuery.refetch()}
          />
          <Button
            variant="secondary"
            disabled={refilterMutation.isPending}
            onClick={() => refilterMutation.mutate()}
          >
            {refilterMutation.isPending
              ? 'Re-filtering...'
              : source
                ? `Re-filter ${source.toUpperCase()} Filtered`
                : 'Re-filter Filtered Items'}
          </Button>
        </div>
      </header>

      {itemsQuery.isLoading && <LoadingSkeleton label="Loading items..." />}
      {itemsQuery.isError && (
        <ErrorBanner
          message={(itemsQuery.error as Error).message || 'Failed to load items'}
          onRetry={() => void itemsQuery.refetch()}
        />
      )}

      <div className="flex flex-wrap gap-3">
        <input
          type="search"
          aria-label="Search titles and bodies"
          placeholder="Search titles & bodies..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="flex-1 min-w-[200px] min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
        />
        <select
          aria-label="Filter by source"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className="min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
        >
          <option value="">All sources</option>
          <option value="hn">Hacker News</option>
          <option value="stackexchange">Stack Exchange</option>
          <option value="discourse">Discourse / Forums</option>
          <option value="cfpb">CFPB Complaints</option>
          <option value="youtube">YouTube</option>
          <option value="bluesky">Bluesky</option>
          <option value="googlesheets">Google Sheets</option>
          <option value="manual">Manual</option>
          <option value="manual">Manual</option>
        </select>
        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
        >
          <option value="">All statuses</option>
          <option value="queued_for_extraction">Queued for extraction</option>
          <option value="filtered_out">Filtered out</option>
          <option value="extracted">Extracted</option>
          <option value="extraction_failed">Extraction failed</option>
          <option value="new">New</option>
        </select>
        <label className="inline-flex items-center gap-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={needsReview}
            onChange={(e) => setNeedsReview(e.target.checked)}
            className="rounded border-slate-300"
          />
          Needs review
        </label>
        <label className="inline-flex items-center gap-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={failedOnly}
            onChange={(e) => setFailedOnly(e.target.checked)}
            className="rounded border-slate-300"
          />
          Failed only
        </label>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-600 dark:text-slate-300">
            <tr>
              <th className="w-8 px-3 py-3" />
              <th className="px-3 py-3">Source</th>
              <th className="px-3 py-3">Title</th>
              <th className="px-3 py-3">Signal</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-3 py-3">Score / Comments</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {allItems.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  {itemsQuery.isLoading
                    ? 'Loading items...'
                    : 'No items collected yet. Trigger a watch target in Sources & Targets.'}
                </td>
              </tr>
            ) : (
              allItems.map((item) => {
                const isExpanded = expandedId === item.id;
                return (
                  <React.Fragment key={item.id}>
                    <tr
                      onClick={() => {
                        setExpandedId(isExpanded ? null : item.id);
                        setShowRawTrace(false);
                      }}
                      className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-3 py-3">
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </td>
                      <td className="px-3 py-3 uppercase text-xs font-medium">{item.source}</td>
                      <td className="px-3 py-3 font-medium max-w-md truncate">{item.title}</td>
                      <td className="px-3 py-3 font-mono text-xs">{item.signalScore.toFixed(2)}</td>
                      <td className="px-3 py-3 text-xs">
                        <span>{item.extractionStatus || item.status}</span>
                        {item.errorCode && (
                          <span className="ml-1.5 rounded bg-rose-100 dark:bg-rose-950 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-300">
                            {item.errorCode}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs">
                        {item.score} pts · {item.commentCount} cmts
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-slate-50/70 dark:bg-slate-950/60">
                        <td colSpan={6} className="px-6 py-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap gap-1.5">
                              {item.signalMatches.map((m) => (
                                <span
                                  key={m}
                                  className="rounded-full bg-indigo-100 dark:bg-indigo-950 px-2.5 py-0.5 text-xs text-indigo-800 dark:text-indigo-300"
                                >
                                  {m}
                                </span>
                              ))}
                            </div>
                            <div className="flex items-center gap-3">
                              <Button
                                variant="secondary"
                                loading={reextractMutation.isPending}
                                onClick={() => reextractMutation.mutate(item.id)}
                                className="text-xs"
                              >
                                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                                Re-extract
                              </Button>
                              {item.license && (
                                <span className="rounded bg-slate-200 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                                  {item.license}
                                </span>
                              )}
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                              >
                                View original source
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </div>
                          </div>
                          {item.body && (
                            <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                              {item.body}
                            </p>
                          )}
                          {detailQuery.data?.painRecords && detailQuery.data.painRecords.length > 0 && (
                            <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
                              <div className="flex items-center justify-between gap-2">
                                <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                                  Extraction v2 Records
                                </div>
                                {detailQuery.data?.latestTrace && (
                                  <button
                                    type="button"
                                    onClick={() => setShowRawTrace((v) => !v)}
                                    className="rounded border border-slate-300 dark:border-slate-700 px-2 py-0.5 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    {showRawTrace ? 'Hide raw input/output' : 'Show raw input/output'}
                                  </button>
                                )}
                              </div>
                              {showRawTrace && detailQuery.data?.latestTrace && (
                                <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 p-3 space-y-2 text-xs">
                                  <div className="text-[11px] text-slate-500">
                                    Model: <strong>{detailQuery.data.latestTrace.model}</strong> · Prompt:{' '}
                                    <strong>{detailQuery.data.latestTrace.promptVersion}</strong> · Gen{' '}
                                    {detailQuery.data.latestTrace.generation}
                                  </div>
                                  <div>
                                    <div className="font-semibold mb-1">Raw Input Sent to Gemini</div>
                                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-white dark:bg-slate-950 p-2 text-[11px]">
                                      {detailQuery.data.latestTrace.rawInput}
                                    </pre>
                                  </div>
                                  <div>
                                    <div className="font-semibold mb-1">Raw Model Output</div>
                                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-white dark:bg-slate-950 p-2 text-[11px]">
                                      {detailQuery.data.latestTrace.rawOutput}
                                    </pre>
                                  </div>
                                </div>
                              )}
                              {detailQuery.data.painRecords.map((rec) => (
                                <div
                                  key={rec.id}
                                  className="rounded-lg border border-indigo-200 dark:border-indigo-900 bg-white dark:bg-slate-900 p-3 space-y-1.5"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-medium text-slate-700 dark:text-slate-300">
                                        {rec.authorHandle || rec.authorLabel}
                                      </span>
                                      <span>· gen {rec.generation}</span>
                                      {rec.isLatest ? (
                                        <span className="rounded bg-indigo-100 dark:bg-indigo-950 px-1.5 py-0.5 text-[10px] text-indigo-700 dark:text-indigo-300">
                                          latest
                                        </span>
                                      ) : (
                                        <span className="rounded bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 text-[10px]">
                                          archived
                                        </span>
                                      )}
                                      {rec.quoteVerified ? (
                                        <span className="rounded bg-emerald-100 dark:bg-emerald-950 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                                          {rec.quoteFragmented ? 'quote verified (fragmented)' : 'quote verified'}
                                        </span>
                                      ) : (
                                        <span className="rounded bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                                          needs review
                                        </span>
                                      )}
                                      {rec.payDowngraded && (
                                        <span className="rounded bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-700 dark:text-slate-300">
                                          pay downgraded
                                        </span>
                                      )}
                                      <span>· {rec.evidenceVoice}</span>
                                      <span>· {rec.paySignal}</span>
                                      <span>· intensity {rec.painIntensity}/5</span>
                                      {rec.problemScope && (
                                        <span className="rounded bg-violet-100 dark:bg-violet-950 px-1.5 py-0.5 text-[10px] font-medium text-violet-800 dark:text-violet-200">
                                          {rec.problemScope}
                                        </span>
                                      )}
                                      {rec.affectedPopulation && (
                                        <span className="text-[11px] text-slate-600 dark:text-slate-300">
                                          · {rec.affectedPopulation}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="text-sm font-medium">{rec.painStatement}</div>
                                  <blockquote className="border-l-2 border-indigo-400 pl-2.5 text-xs italic text-slate-600 dark:text-slate-400">
                                    &ldquo;{rec.verbatimQuote}&rdquo;
                                  </blockquote>
                                </div>
                              ))}
                            </div>
                          )}
                          {detailQuery.data?.painPoints && detailQuery.data.painPoints.length > 0 && (
                            <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
                              <div className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                                Extracted Pain Points
                              </div>
                              {detailQuery.data.painPoints.map((pp) => (
                                <div
                                  key={pp.id}
                                  className="rounded-lg border border-indigo-200 dark:border-indigo-900 bg-white dark:bg-slate-900 p-3 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                                    <span>
                                      Who: <strong>{pp.who}</strong> · Pain {pp.painLevel}/5 ·
                                      Paying: {pp.payingSignal}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        promotePainMutation.mutate({
                                          ...pp,
                                          painPointId: pp.id,
                                          itemId: item.id,
                                          url: item.url,
                                        })
                                      }
                                      className="rounded bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-0.5 text-[11px] font-medium"
                                    >
                                      Promote to log
                                    </button>
                                  </div>
                                  <div className="text-sm font-medium">{pp.problem}</div>
                                  <blockquote className="border-l-2 border-indigo-400 pl-2.5 text-xs italic text-slate-600 dark:text-slate-400">
                                    &ldquo;{pp.evidenceQuote}&rdquo;
                                  </blockquote>
                                </div>
                              ))}
                            </div>
                          )}
                          {item.topComments.length > 0 && (
                            <div className="space-y-1.5 border-t border-slate-200 dark:border-slate-800 pt-2">
                              <div className="text-xs font-semibold text-slate-500">
                                Top Comments
                              </div>
                              {item.topComments.slice(0, 3).map((c, idx) => (
                                <blockquote
                                  key={idx}
                                  className="border-l-2 border-slate-300 dark:border-slate-700 pl-3 text-xs text-slate-600 dark:text-slate-400"
                                >
                                  {c.text}
                                </blockquote>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {itemsQuery.hasNextPage && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => void itemsQuery.fetchNextPage()}
            disabled={itemsQuery.isFetchingNextPage}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {itemsQuery.isFetchingNextPage ? 'Loading...' : 'Load more'}
          </button>
        </div>
      )}
    </div>
  );
}
