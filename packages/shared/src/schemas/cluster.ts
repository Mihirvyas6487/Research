import { z } from 'zod';
import { CursorPaginationQuerySchema } from './common.js';

export interface ClusterScoreBreakdown {
  distinctItems: number;
  distinctSources: number;
  avgPain: number;
  recency: number;
  willingnessToPay: number;
}

export interface ClusterScoreWeights {
  distinctItems: number;
  distinctSources: number;
  avgPain: number;
  recency: number;
  willingnessToPay: number;
}

export function computeClusterScore(
  metrics: {
    distinctItems: number;
    distinctSources: number;
    avgPain: number;
    lastSeen: Date;
    hasStrongPaySignalCount: number;
    hasWeakPaySignalCount: number;
    memberCount: number;
  },
  weights: ClusterScoreWeights,
  now: Date = new Date(),
): { score: number; breakdown: ClusterScoreBreakdown } {
  const distinctItemsNorm = Math.min(metrics.distinctItems / 10, 1) * 10;
  const distinctSourcesNorm = Math.min(metrics.distinctSources / 3, 1) * 10;
  const avgPainNorm = (Math.max(1, Math.min(5, metrics.avgPain)) / 5) * 10;

  const daysSince = Math.max(0, (now.getTime() - metrics.lastSeen.getTime()) / (1000 * 60 * 60 * 24));
  const recencyNorm = Math.max(0, 10 - daysSince * 0.5);

  const memberCount = Math.max(1, metrics.memberCount);
  const wtpRatio =
    (metrics.hasStrongPaySignalCount * 1.0 + metrics.hasWeakPaySignalCount * 0.5) / memberCount;
  const wtpNorm = Math.min(1, wtpRatio) * 10;

  const breakdown: ClusterScoreBreakdown = {
    distinctItems: Number((distinctItemsNorm * weights.distinctItems).toFixed(2)),
    distinctSources: Number((distinctSourcesNorm * weights.distinctSources).toFixed(2)),
    avgPain: Number((avgPainNorm * weights.avgPain).toFixed(2)),
    recency: Number((recencyNorm * weights.recency).toFixed(2)),
    willingnessToPay: Number((wtpNorm * weights.willingnessToPay).toFixed(2)),
  };

  const total =
    breakdown.distinctItems +
    breakdown.distinctSources +
    breakdown.avgPain +
    breakdown.recency +
    breakdown.willingnessToPay;

  return {
    score: Number(total.toFixed(2)),
    breakdown,
  };
}

export const ClustersQuerySchema = CursorPaginationQuerySchema.extend({
  q: z.string().trim().optional(),
});

export const UpdateClusterSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  summary: z.string().trim().min(5).max(500).optional(),
  titleLocked: z.boolean().optional(),
});

export const MergeClustersSchema = z.object({
  targetClusterId: z.string().min(1),
  sourceClusterIds: z.array(z.string().min(1)).min(1),
});

export const SplitClusterSchema = z.object({
  painPointId: z.string().min(1),
  newTitle: z.string().trim().min(2).max(200).optional(),
});

export const CreateClusterSchema = z.object({
  title: z.string().trim().min(2).max(200),
  recordIds: z.array(z.string().min(1)).min(1),
});

export const MoveRecordSchema = z.object({
  recordId: z.string().min(1),
  targetClusterId: z.string().min(1),
});

export const MarkRecordNotRelevantSchema = z.object({
  notRelevant: z.boolean(),
});

export interface ClusterPreviewItemDto {
  size: number;
  title: string;
  memberTitles: string[];
}

export interface ClusterPreviewDto {
  threshold: number;
  totalRecords: number;
  clusterCount: number;
  sizeDistribution: Record<string, number>;
  largestClusters: ClusterPreviewItemDto[];
}

export interface ClusterDto {
  id: string;
  title: string;
  summary: string;
  memberIds: string[];
  distinctItems: number;
  distinctSources: number;
  avgPain: number;
  score: number;
  scoreBreakdown: ClusterScoreBreakdown;
  firstSeen: string;
  lastSeen: string;
  manualOverrides?: { titleLocked?: boolean; membershipLocked?: boolean };
}
