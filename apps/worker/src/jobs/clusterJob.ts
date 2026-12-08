import { Cluster, Item, PainRecord, Settings } from '@painradar/db';
import {
  buildProblemScopeMongoFilter,
  computeClusterScore,
  truncateAtWordBoundary,
  type ClusterScoreWeights,
} from '@painradar/shared';
import type { Logger } from 'pino';
import { buildClusterDossier } from '../brain/dossier.js';
import { cosineSimilarity, tokenizeToVector } from '../clustering/similarity.js';

const DEFAULT_WEIGHTS: ClusterScoreWeights = {
  distinctItems: 0.3,
  distinctSources: 0.25,
  avgPain: 0.2,
  recency: 0.1,
  willingnessToPay: 0.15,
};

function generateClusterLabel(problems: string[]): { title: string; summary: string } {
  const fallbackTitle = problems[0]
    ? truncateAtWordBoundary(problems[0], 80)
    : 'Recurring Pain Point';
  const fallbackSummary =
    problems.length === 1
      ? problems[0] || ''
      : `${problems.length} related user pain points reporting similar workflow friction.`;

  return { title: fallbackTitle, summary: fallbackSummary };
}

export async function processClusterJob(deps: {
  logger: Logger;
}): Promise<{ clustersUpdated: number; clustersCreated: number; newlyEligibleClusters: number }> {
  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const similarityThreshold = settings?.thresholds?.clusterSimilarityMin ?? 0.45;
  const weights: ClusterScoreWeights = settings?.scoringWeights ?? DEFAULT_WEIGHTS;

  const scopeFilter = buildProblemScopeMongoFilter(settings?.scopeFiltering);

  // Re-cluster ALL latest-generation, quote-verified, non-legacy v2.1/v2.2 PainRecords allowed by problem scope
  const allVerified = await PainRecord.find({
    isLatest: true,
    quoteVerified: true,
    legacy: { $ne: true },
    promptVersion: { $in: ['v2.1', 'v2.2'] },
    ...scopeFilter,
  }).lean();

  const notRelevantIds = allVerified.filter((r) => r.notRelevant).map((r) => r._id);
  if (notRelevantIds.length > 0) {
    await PainRecord.updateMany(
      { _id: { $in: notRelevantIds } },
      { $set: { clusterId: null, manualClusterId: null } },
    );
  }

  const activeRecords = allVerified.filter((r) => !r.notRelevant);
  if (activeRecords.length === 0) {
    await Cluster.deleteMany({
      'manualOverrides.membershipLocked': { $ne: true },
      'manualOverrides.titleLocked': { $ne: true },
    });
    return { clustersUpdated: 0, clustersCreated: 0, newlyEligibleClusters: 0 };
  }

  const existingClusters = await Cluster.find().lean();
  const existingClusterMap = new Map(existingClusters.map((c) => [String(c._id), c]));

  // Records with a valid manualClusterId stay pinned to that cluster
  const pinnedByCluster = new Map<string, string[]>();
  const autoRecords: typeof activeRecords = [];

  for (const r of activeRecords) {
    const manualCid = r.manualClusterId ? String(r.manualClusterId) : null;
    if (manualCid && existingClusterMap.has(manualCid)) {
      const list = pinnedByCluster.get(manualCid) ?? [];
      list.push(String(r._id));
      pinnedByCluster.set(manualCid, list);
    } else {
      autoRecords.push(r);
    }
  }

  // Preserve clusters that are manually locked or have manually pinned records
  const preservedClusters = existingClusters.filter(
    (c) =>
      Boolean(c.manualOverrides?.membershipLocked) ||
      Boolean(c.manualOverrides?.titleLocked) ||
      pinnedByCluster.has(String(c._id)),
  );
  const preservedIds = new Set(preservedClusters.map((c) => String(c._id)));

  // Delete obsolete auto-generated clusters before re-clustering
  const obsoleteClusterIds = existingClusters
    .filter((c) => !preservedIds.has(String(c._id)))
    .map((c) => c._id);
  if (obsoleteClusterIds.length > 0) {
    await Cluster.deleteMany({ _id: { $in: obsoleteClusterIds } });
  }

  // Clear clusterId on auto-clusterable records so they are freshly assigned
  if (autoRecords.length > 0) {
    await PainRecord.updateMany(
      { _id: { $in: autoRecords.map((r) => r._id) } },
      { $set: { clusterId: null } },
    );
  }

  const clusterBuckets = preservedClusters.map((c) => {
    const pinnedIds = pinnedByCluster.get(String(c._id)) ?? [];
    return {
      id: String(c._id),
      title: c.title,
      summary: c.summary,
      titleLocked: Boolean(c.manualOverrides?.titleLocked),
      membershipLocked: Boolean(c.manualOverrides?.membershipLocked),
      memberIds: [...pinnedIds],
      vector: tokenizeToVector(`${c.title} ${c.summary}`),
      dirty: true,
      isNew: false,
    };
  });

  let clustersCreated = 0;
  let clustersUpdated = 0;

  for (const pp of autoRecords) {
    const ppVec = tokenizeToVector(
      `${pp.whoHasIt ?? ''} ${pp.painStatement} ${pp.currentWorkaround ?? ''}`,
    );
    let bestBucket: (typeof clusterBuckets)[number] | null = null;
    let bestSim = 0;

    for (const bucket of clusterBuckets) {
      if (bucket.membershipLocked) continue;
      const sim = cosineSimilarity(ppVec, bucket.vector);
      if (sim >= similarityThreshold && sim > bestSim) {
        bestSim = sim;
        bestBucket = bucket;
      }
    }

    if (bestBucket) {
      bestBucket.memberIds.push(String(pp._id));
      bestBucket.dirty = true;
    } else {
      const created = await Cluster.create({
        title: truncateAtWordBoundary(pp.painStatement, 80),
        summary: pp.painStatement,
        memberIds: [pp._id],
        distinctItems: 1,
        distinctSources: 1,
        avgPain: pp.painIntensity,
        score: 1,
        firstSeen: pp.createdAt,
        lastSeen: pp.createdAt,
      });
      clusterBuckets.push({
        id: String(created._id),
        title: created.title,
        summary: created.summary,
        titleLocked: false,
        membershipLocked: false,
        memberIds: [String(pp._id)],
        vector: ppVec,
        dirty: true,
        isNew: true,
      });
      clustersCreated += 1;
    }
  }

  for (const bucket of clusterBuckets) {
    if (!bucket.dirty) continue;

    if (bucket.memberIds.length === 0) {
      await Cluster.deleteOne({ _id: bucket.id });
      continue;
    }

    const members = await PainRecord.find({
      _id: { $in: bucket.memberIds },
      isLatest: true,
      quoteVerified: true,
      legacy: { $ne: true },
      promptVersion: { $in: ['v2.1', 'v2.2'] },
      notRelevant: { $ne: true },
      ...scopeFilter,
    }).lean();
    if (members.length === 0) {
      await Cluster.deleteOne({ _id: bucket.id });
      continue;
    }

    const activeMemberIds = members.map((m) => m._id);

    await PainRecord.updateMany(
      { _id: { $in: activeMemberIds } },
      { $set: { clusterId: bucket.id } },
    );

    const itemIds = Array.from(new Set(members.map((m) => String(m.itemId))));
    const items = await Item.find({ _id: { $in: itemIds } }).select({ source: 1 }).lean();
    const distinctSources = new Set(items.map((i) => i.source)).size || 1;

    const avgPain = Number(
      (members.reduce((acc, m) => acc + m.painIntensity, 0) / members.length).toFixed(2),
    );
    const dates = members.map((m) => m.createdAt.getTime());
    const firstSeen = new Date(Math.min(...dates));
    const lastSeen = new Date(Math.max(...dates));

    const hasStrongPaySignalCount = members.filter(
      (m) => m.paySignal === 'pays_to_solve_this',
    ).length;
    const hasWeakPaySignalCount = members.filter(
      (m) => m.paySignal === 'pays_for_category_only',
    ).length;

    const { score, breakdown } = computeClusterScore(
      {
        distinctItems: itemIds.length,
        distinctSources,
        avgPain,
        lastSeen,
        hasStrongPaySignalCount,
        hasWeakPaySignalCount,
        memberCount: members.length,
      },
      weights,
    );

    const label = bucket.titleLocked
      ? { title: bucket.title, summary: bucket.summary }
      : generateClusterLabel(members.map((m) => m.painStatement));

    await Cluster.updateOne(
      { _id: bucket.id },
      {
        $set: {
          title: label.title,
          summary: label.summary,
          memberIds: activeMemberIds,
          distinctItems: itemIds.length,
          distinctSources,
          avgPain,
          score,
          scoreBreakdown: breakdown,
          firstSeen,
          lastSeen,
        },
      },
    );

    if (!bucket.isNew) clustersUpdated += 1;
  }

  let newlyEligibleClusters = 0;
  for (const bucket of clusterBuckets) {
    if (!bucket.dirty) continue;
    try {
      const built = await buildClusterDossier(String(bucket.id));
      if (built.becameEligible) {
        newlyEligibleClusters += 1;
      }
    } catch {
      // Non-fatal: cluster eligibility refresh failed for this bucket
    }
  }

  deps.logger.info(
    { clustersCreated, clustersUpdated, newlyEligibleClusters },
    'Clustering job completed',
  );
  return { clustersUpdated, clustersCreated, newlyEligibleClusters };
}
