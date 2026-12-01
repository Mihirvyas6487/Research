import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ClusterDto } from '@painradar/shared';
import { ArrowUpRight, ExternalLink, Layers, Play, Scissors } from 'lucide-react';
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

export function ClustersPage() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [promotedMsg, setPromotedMsg] = useState<string | null>(null);

  const clustersQuery = useQuery({
    queryKey: ['clusters'],
    queryFn: () => apiFetch<{ clusters: ClusterDto[] }>('/clusters'),
  });

  const detailQuery = useQuery({
    queryKey: ['cluster-detail', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiFetch<{ cluster: ClusterDto; members: ClusterMemberDto[] }>(`/clusters/${selectedId}`),
  });

  const runClustering = useMutation({
    mutationFn: () => apiFetch('/clusters/run', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['clusters'] }),
  });

  const renameCluster = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      apiFetch(`/clusters/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title, titleLocked: true }),
      }),
    onSuccess: () => {
      setRenameTitle('');
      void queryClient.invalidateQueries({ queryKey: ['clusters'] });
      void queryClient.invalidateQueries({ queryKey: ['cluster-detail', selectedId] });
    },
  });

  const splitMember = useMutation({
    mutationFn: ({ clusterId, painPointId }: { clusterId: string; painPointId: string }) =>
      apiFetch(`/clusters/${clusterId}/split`, {
        method: 'POST',
        body: JSON.stringify({ painPointId }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['clusters'] });
      void queryClient.invalidateQueries({ queryKey: ['cluster-detail', selectedId] });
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

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Pain Point Clusters
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Grouped recurring problems ranked by explainable cluster score.
          </p>
        </div>
        <button
          type="button"
          onClick={() => runClustering.mutate()}
          disabled={runClustering.isPending}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 text-sm font-medium"
        >
          <Play className="w-4 h-4" />
          Run Clustering Now
        </button>
      </header>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Cluster List */}
        <section className="lg:col-span-5 space-y-3">
          {(clustersQuery.data?.clusters ?? []).length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-sm text-slate-500">
              No clusters yet. Extract pain points first, then run clustering.
            </div>
          ) : (
            (clustersQuery.data?.clusters ?? []).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setSelectedId(c.id);
                  setPromotedMsg(null);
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
                <div className="mt-2 flex gap-3 text-[11px] text-slate-500">
                  <span>{c.distinctItems} items</span>
                  <span>{c.distinctSources} sources</span>
                  <span>Avg pain {c.avgPain}/5</span>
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

              {/* Rename */}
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

              {/* Member Pain Points */}
              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase text-slate-500">
                  Member Pain Points ({detail.members.length})
                </div>
                {detail.members.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="uppercase font-semibold text-indigo-600 dark:text-indigo-400">
                        {m.source} · Pain {m.painLevel}/5
                      </span>
                      <div className="flex items-center gap-2">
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
