import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { ErrorBanner, LoadingSkeleton } from '../components/QueryFeedback';
import { useToast } from '../components/Toast';
import type {
  ClusterDto,
  ClusterPreviewDto,
  SettingsDto,
} from '@painradar/shared';
import {
  ArrowUpRight,
  Ban,
  ExternalLink,
  GitMerge,
  Layers,
  MoveRight,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
} from 'lucide-react';
import { apiFetch } from '../api/client';

interface ClusterMemberDto {
  id: string;
  itemId: string;
  who: string;
  problem: string;
  workaround: string | null;
  painLevel: number;
  payingSignal: string;
  evidenceQuote: string;
  source: string;
  sourceUrl: string;
  createdAtSource: string;
}

interface VerifiedRecordRow {
  id: string;
  itemId: string;
  itemTitle: string;
  source: string;
  sourceUrl: string;
  clusterId: string | null;
  manualClusterId: string | null;
  notRelevant: boolean;
  painStatement: string;
  verbatimQuote: string;
  painIntensity: number;
  paySignal: string | null;
  evidenceVoice: string | null;
  authorLabel: string;
}

const PREVIEW_THRESHOLDS = [0.15, 0.2, 0.25, 0.3, 0.35];

export function ClustersPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const [clusterSearch, setClusterSearch] = useState(() => searchParams.get('q') ?? '');
  const [debouncedClusterSearch, setDebouncedClusterSearch] = useState(
    () => searchParams.get('q') ?? '',
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedClusterSearch(clusterSearch.trim()), 300);
    return () => clearTimeout(timer);
  }, [clusterSearch]);
  const [renameTitle, setRenameTitle] = useState('');
  const [promotedMsg, setPromotedMsg] = useState<string | null>(null);
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [moveTargets, setMoveTargets] = useState<Record<string, string>>({});
  const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>([]);
  const [newClusterTitle, setNewClusterTitle] = useState('');
  const [showRecordsPanel, setShowRecordsPanel] = useState(false);
  const [expandedPreviewThreshold, setExpandedPreviewThreshold] = useState<number | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<{ settings: SettingsDto }>('/settings'),
  });

  const clustersQuery = useQuery({
    queryKey: ['clusters', debouncedClusterSearch],
    queryFn: () => {
      const qs = debouncedClusterSearch
        ? `?q=${encodeURIComponent(debouncedClusterSearch)}`
        : '';
      return apiFetch<{ clusters: ClusterDto[] }>(`/clusters${qs}`);
    },
  });

  const previewQuery = useQuery({
    queryKey: ['clusters-preview', PREVIEW_THRESHOLDS],
    queryFn: async () => {
      const results = await Promise.all(
        PREVIEW_THRESHOLDS.map((t) =>
          apiFetch<{ preview: ClusterPreviewDto }>(`/clusters/preview?threshold=${t}`).then(
            (r) => r.preview,
          ),
        ),
      );
      return results;
    },
  });

  const recordsQuery = useQuery({
    queryKey: ['cluster-records'],
    enabled: showRecordsPanel,
    queryFn: () => apiFetch<{ records: VerifiedRecordRow[] }>('/clusters/records'),
  });

  const detailQuery = useQuery({
    queryKey: ['cluster-detail', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiFetch<{ cluster: ClusterDto; members: ClusterMemberDto[] }>(`/clusters/${selectedId}`),
  });

  const invalidateClusterQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ['clusters'] });
    void queryClient.invalidateQueries({ queryKey: ['cluster-detail', selectedId] });
    void queryClient.invalidateQueries({ queryKey: ['cluster-records'] });
    void queryClient.invalidateQueries({ queryKey: ['clusters-preview'] });
  };

  const runClustering = useMutation({
    mutationFn: () => apiFetch('/clusters/run', { method: 'POST' }),
    onSuccess: () => {
      invalidateClusterQueries();
      toast.success('Clustering completed');
    },
    onError: (err: Error) => toast.error(err.message || 'Clustering failed'),
  });

  const saveThreshold = useMutation({
    mutationFn: (threshold: number) =>
      apiFetch('/settings', {
        method: 'PATCH',
        body: JSON.stringify({ thresholds: { clusterSimilarityMin: threshold } }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
      toast.success('Similarity threshold saved');
    },
    onError: (err: Error) => toast.error(err.message || 'Failed to save threshold'),
  });

  const renameCluster = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      apiFetch(`/clusters/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title, titleLocked: true }),
      }),
    onSuccess: () => {
      setRenameTitle('');
      invalidateClusterQueries();
    },
  });

  const splitMember = useMutation({
    mutationFn: ({ clusterId, painPointId }: { clusterId: string; painPointId: string }) =>
      apiFetch(`/clusters/${clusterId}/split`, {
        method: 'POST',
        body: JSON.stringify({ painPointId }),
      }),
    onSuccess: invalidateClusterQueries,
  });

  const mergeClusters = useMutation({
    mutationFn: ({ targetClusterId, sourceClusterId }: { targetClusterId: string; sourceClusterId: string }) =>
      apiFetch('/clusters/merge', {
        method: 'POST',
        body: JSON.stringify({ targetClusterId, sourceClusterIds: [sourceClusterId] }),
      }),
    onSuccess: () => {
      setMergeSourceId('');
      invalidateClusterQueries();
    },
  });

  const moveRecord = useMutation({
    mutationFn: ({ recordId, targetClusterId }: { recordId: string; targetClusterId: string }) =>
      apiFetch('/clusters/move-record', {
        method: 'POST',
        body: JSON.stringify({ recordId, targetClusterId }),
      }),
    onSuccess: invalidateClusterQueries,
  });

  const markNotRelevant = useMutation({
    mutationFn: ({ recordId, notRelevant }: { recordId: string; notRelevant: boolean }) =>
      apiFetch(`/clusters/records/${recordId}/not-relevant`, {
        method: 'POST',
        body: JSON.stringify({ notRelevant }),
      }),
    onSuccess: invalidateClusterQueries,
  });

  const createClusterFromRecords = useMutation({
    mutationFn: ({ title, recordIds }: { title: string; recordIds: string[] }) =>
      apiFetch<{ cluster: ClusterDto & { _id?: string } }>('/clusters/create', {
        method: 'POST',
        body: JSON.stringify({ title, recordIds }),
      }),
    onSuccess: () => {
      setSelectedRecordIds([]);
      setNewClusterTitle('');
      invalidateClusterQueries();
    },
  });

  const promoteCluster = useMutation({
    mutationFn: (data: { cluster: ClusterDto; members: ClusterMemberDto[] }) =>
      apiFetch('/log', {
        method: 'POST',
        body: JSON.stringify({
          title: data.cluster.title,
          who: data.members[0]?.who || 'Target users',
          problem: data.cluster.summary || data.cluster.title,
          currentWorkaround: data.members[0]?.workaround || '',
          pain: Math.min(5, Math.max(1, Math.round(data.cluster.avgPain || 3))),
          linkedClusterIds: [data.cluster.id],
          linkedPainPointIds: data.cluster.memberIds,
          linkedEvidence: data.members.slice(0, 5).map((m) => ({
            itemId: m.itemId,
            url: m.sourceUrl,
            quote: m.evidenceQuote,
          })),
        }),
      }),
    onSuccess: () => {
      setPromotedMsg('Promoted to Problem Log!');
    },
  });

  const detail = detailQuery.data;
  const clusters = clustersQuery.data?.clusters ?? [];
  const otherClusters = clusters.filter((c) => c.id !== detail?.cluster.id);
  const currentThreshold = settingsQuery.data?.settings?.thresholds?.clusterSimilarityMin;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Pain Point Clusters
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Grouped recurring problems ranked by explainable cluster score.
            {currentThreshold !== undefined && (
              <span className="ml-2 font-mono text-xs text-indigo-600 dark:text-indigo-400">
                Active similarity threshold: {currentThreshold}
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRecordsPanel((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Plus className="w-4 h-4" />
            {showRecordsPanel ? 'Hide Records Tool' : 'Create Cluster from Records'}
          </button>
          <button
            type="button"
            onClick={() => runClustering.mutate()}
            disabled={runClustering.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 text-sm font-medium"
          >
            <Play className="w-4 h-4" />
            Run Clustering Now
          </button>
        </div>
      </header>

      {/* Threshold Preview Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
            Clustering Threshold Preview (read-only simulation on verified v2.1 records)
          </div>
          {previewQuery.data?.[0] && (
            <span className="text-xs text-slate-500">
              {previewQuery.data[0].totalRecords} active records
            </span>
          )}
        </div>

        {previewQuery.isLoading ? (
          <div className="text-xs text-slate-500">Simulating thresholds...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 pr-3">Threshold</th>
                  <th className="py-2 pr-3">Clusters</th>
                  <th className="py-2 pr-3">Size Distribution</th>
                  <th className="py-2 pr-3">Largest Clusters</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(previewQuery.data ?? []).map((p) => {
                  const distStr = Object.entries(p.sizeDistribution)
                    .sort((a, b) => Number(b[0]) - Number(a[0]))
                    .map(([sz, cnt]) => `${sz}: ${cnt}`)
                    .join(', ');
                  const isExpanded = expandedPreviewThreshold === p.threshold;
                  return (
                    <React.Fragment key={p.threshold}>
                      <tr>
                        <td className="py-2 pr-3 font-mono font-semibold">{p.threshold.toFixed(2)}</td>
                        <td className="py-2 pr-3 font-mono">{p.clusterCount}</td>
                        <td className="py-2 pr-3 font-mono text-slate-600 dark:text-slate-400">
                          {distStr || '-'}
                        </td>
                        <td className="py-2 pr-3">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedPreviewThreshold(isExpanded ? null : p.threshold)
                            }
                            className="text-indigo-600 dark:text-indigo-400 hover:underline text-left"
                          >
                            {p.largestClusters[0]
                              ? `Top size ${p.largestClusters[0].size}: "${p.largestClusters[0].title}"`
                              : 'None'}{' '}
                            ({isExpanded ? 'hide' : 'show members'})
                          </button>
                        </td>
                        <td className="py-2">
                          <button
                            type="button"
                            onClick={() => saveThreshold.mutate(p.threshold)}
                            disabled={saveThreshold.isPending}
                            className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            Set {p.threshold.toFixed(2)}
                          </button>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td colSpan={5} className="bg-slate-50 dark:bg-slate-950 p-3 space-y-2">
                            {p.largestClusters.slice(0, 5).map((lc, idx) => (
                              <div key={idx} className="space-y-1">
                                <div className="font-semibold">
                                  #{idx + 1} (size {lc.size}): {lc.title}
                                </div>
                                <ul className="list-disc pl-5 text-slate-600 dark:text-slate-400">
                                  {lc.memberTitles.map((mt, mIdx) => (
                                    <li key={mIdx}>{mt}</li>
                                  ))}
                                </ul>
                              </div>
                            ))}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Manual Create Cluster from Records Panel */}
      {showRecordsPanel && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              Verified v2.1 Records ({recordsQuery.data?.records.length ?? 0})
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (newClusterTitle.trim() && selectedRecordIds.length > 0) {
                  createClusterFromRecords.mutate({
                    title: newClusterTitle.trim(),
                    recordIds: selectedRecordIds,
                  });
                }
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                placeholder="New manual cluster title..."
                value={newClusterTitle}
                onChange={(e) => setNewClusterTitle(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs w-64"
              />
              <button
                type="submit"
                disabled={
                  createClusterFromRecords.isPending ||
                  !newClusterTitle.trim() ||
                  selectedRecordIds.length === 0
                }
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-3 py-1.5 text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Create Cluster ({selectedRecordIds.length})
              </button>
            </form>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
            {(recordsQuery.data?.records ?? []).map((rec) => {
              const checked = selectedRecordIds.includes(rec.id);
              return (
                <div
                  key={rec.id}
                  className={`flex items-start justify-between gap-3 p-2.5 text-xs ${
                    rec.notRelevant ? 'opacity-55 bg-slate-50 dark:bg-slate-950' : ''
                  }`}
                >
                  <label className="flex items-start gap-2 cursor-pointer flex-1">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={rec.notRelevant}
                      onChange={(e) => {
                        setSelectedRecordIds((prev) =>
                          e.target.checked
                            ? [...prev, rec.id]
                            : prev.filter((id) => id !== rec.id),
                        );
                      }}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {rec.painStatement}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {rec.source} · {rec.itemTitle} · Pain {rec.painIntensity}/5
                        {rec.notRelevant && (
                          <span className="ml-2 text-rose-600 font-semibold">not_relevant</span>
                        )}
                        {rec.manualClusterId && (
                          <span className="ml-2 text-indigo-600 font-semibold">manual_override</span>
                        )}
                      </div>
                    </div>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      markNotRelevant.mutate({
                        recordId: rec.id,
                        notRelevant: !rec.notRelevant,
                      })
                    }
                    className="shrink-0 inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {rec.notRelevant ? (
                      <>
                        <RotateCcw className="w-3 h-3" />
                        Restore
                      </>
                    ) : (
                      <>
                        <Ban className="w-3 h-3" />
                        Not relevant
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Cluster List */}
        <section className="lg:col-span-5 space-y-3">
          <input
            type="search"
            aria-label="Search clusters"
            placeholder="Filter clusters by title or summary..."
            value={clusterSearch}
            onChange={(e) => setClusterSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
          />
          {clustersQuery.isLoading && <LoadingSkeleton label="Loading clusters..." />}
          {clustersQuery.isError && (
            <ErrorBanner
              message={(clustersQuery.error as Error).message || 'Failed to load clusters'}
              onRetry={() => void clustersQuery.refetch()}
            />
          )}
          {clusters.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-sm text-slate-500">
              No clusters yet. Extract pain points first, then run clustering.
            </div>
          ) : (
            clusters.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setSelectedId(c.id);
                  setPromotedMsg(null);
                  setMergeSourceId('');
                }}
                className={`w-full text-left rounded-xl border p-4 transition ${
                  selectedId === c.id
                    ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                    {c.title}
                  </span>
                  <span className="shrink-0 rounded-full bg-indigo-100 dark:bg-indigo-950 px-2.5 py-0.5 text-xs font-mono font-semibold text-indigo-800 dark:text-indigo-300">
                    {c.score.toFixed(1)}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                  {c.summary}
                </p>
                <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-500">
                  <span>{c.memberIds.length} records</span>
                  <span>{c.distinctItems} items</span>
                  <span>{c.distinctSources} sources</span>
                  <span>Avg pain {c.avgPain}/5</span>
                  {c.manualOverrides?.membershipLocked && (
                    <span className="text-indigo-600 dark:text-indigo-400 font-medium">
                      manual
                    </span>
                  )}
                </div>
              </button>
            ))
          )}
        </section>

        {/* Cluster Detail */}
        <section className="lg:col-span-7">
          {!detail ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-sm text-slate-500">
              <Layers className="w-8 h-8 mx-auto mb-2 opacity-40" />
              Select a cluster to inspect its score breakdown, evidence quotes, and controls.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">{detail.cluster.title}</h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                    {detail.cluster.summary}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => promoteCluster.mutate(detail)}
                  disabled={promoteCluster.isPending}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-medium"
                >
                  <ArrowUpRight className="w-4 h-4" />
                  Promote to log
                </button>
              </div>

              {promotedMsg && (
                <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                  {promotedMsg}
                </div>
              )}

              {/* Score Breakdown */}
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3 space-y-2">
                <div className="text-xs font-semibold">
                  Explainable Score Breakdown (Total: {detail.cluster.score})
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                  <div>Items: {detail.cluster.scoreBreakdown.distinctItems}</div>
                  <div>Sources: {detail.cluster.scoreBreakdown.distinctSources}</div>
                  <div>Pain: {detail.cluster.scoreBreakdown.avgPain}</div>
                  <div>Recency: {detail.cluster.scoreBreakdown.recency}</div>
                  <div>WTP: {detail.cluster.scoreBreakdown.willingnessToPay}</div>
                </div>
              </div>

              {/* Rename + Merge */}
              <div className="grid gap-2 sm:grid-cols-2">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (renameTitle.trim()) {
                      renameCluster.mutate({ id: detail.cluster.id, title: renameTitle.trim() });
                    }
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    placeholder="Rename cluster..."
                    value={renameTitle}
                    onChange={(e) => setRenameTitle(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium"
                  >
                    Rename
                  </button>
                </form>

                {otherClusters.length > 0 && (
                  <div className="flex gap-2">
                    <select
                      value={mergeSourceId}
                      onChange={(e) => setMergeSourceId(e.target.value)}
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                    >
                      <option value="">Merge another cluster into this...</option>
                      {otherClusters.map((oc) => (
                        <option key={oc.id} value={oc.id}>
                          {oc.title.slice(0, 50)} ({oc.memberIds.length})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!mergeSourceId || mergeClusters.isPending}
                      onClick={() =>
                        mergeClusters.mutate({
                          targetClusterId: detail.cluster.id,
                          sourceClusterId: mergeSourceId,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      Merge
                    </button>
                  </div>
                )}
              </div>

              {/* Member Pain Points */}
              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase text-slate-500">
                  Member Pain Records ({detail.members.length})
                </div>
                {detail.members.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="uppercase font-semibold text-indigo-600 dark:text-indigo-400">
                        {m.source} · Pain {m.painLevel}/5
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            splitMember.mutate({ clusterId: detail.cluster.id, painPointId: m.id })
                          }
                          className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800"
                        >
                          <Scissors className="w-3 h-3" />
                          Split
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            markNotRelevant.mutate({ recordId: m.id, notRelevant: true })
                          }
                          className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-800"
                        >
                          <Ban className="w-3 h-3" />
                          Not relevant
                        </button>
                        <a
                          href={m.sourceUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                        >
                          Source
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                    <p className="text-sm font-medium">{m.problem}</p>
                    <blockquote className="border-l-2 border-indigo-400 pl-2.5 text-xs italic text-slate-600 dark:text-slate-400">
                      &ldquo;{m.evidenceQuote}&rdquo;
                    </blockquote>
                    {otherClusters.length > 0 && (
                      <div className="flex items-center gap-2 pt-1">
                        <select
                          value={moveTargets[m.id] ?? ''}
                          onChange={(e) =>
                            setMoveTargets((prev) => ({ ...prev, [m.id]: e.target.value }))
                          }
                          className="flex-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px]"
                        >
                          <option value="">Move record to another cluster...</option>
                          {otherClusters.map((oc) => (
                            <option key={oc.id} value={oc.id}>
                              {oc.title.slice(0, 60)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!moveTargets[m.id] || moveRecord.isPending}
                          onClick={() =>
                            moveRecord.mutate({
                              recordId: m.id,
                              targetClusterId: moveTargets[m.id]!,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] font-medium disabled:opacity-50"
                        >
                          <MoveRight className="w-3 h-3" />
                          Move
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
