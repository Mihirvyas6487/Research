import { Cluster, Item, PainRecord, Settings } from '@painradar/db';
import { computeClusterScore, type ClusterScoreWeights } from '@painradar/shared';
import type { Logger } from 'pino';
import { cosineSimilarity, tokenizeToVector } from '../clustering/similarity.js';

const DEFAULT_WEIGHTS: ClusterScoreWeights = {
  distinctItems: 0.3,
  distinctSources: 0.25,
  avgPain: 0.2,
  recency: 0.1,
  willingnessToPay: 0.15,
};

function generateClusterLabel(problems: string[]): { title: string; summary: string } {
  const fallbackTitle = problems[0]?.slice(0, 80) || 'Recurring Pain Point';
  const fallbackSummary =
    problems.length === 1
      ? problems[0] || ''
      : `${problems.length} related user pain points reporting similar workflow friction.`;

  return { title: fallbackTitle, summary: fallbackSummary };
}

export async function processClusterJob(deps: {
  logger: Logger;
}): Promise<{ clustersUpdated: number; clustersCreated: number }> {
  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const similarityThreshold = settings?.thresholds?.clusterSimilarityMin ?? 0.45;
  const weights: ClusterScoreWeights = settings?.scoringWeights ?? DEFAULT_WEIGHTS;

  // Phase 1: cluster ONLY latest-generation, quote-verified, non-legacy PainRecords
  const pending = await PainRecord.find({
    isLatest: true,
    quoteVerified: true,
    legacy: { $ne: true },
    $or: [{ clusterId: { $exists: false } }, { clusterId: null }],
  }).lean();

  if (pending.length === 0) {
    return { clustersUpdated: 0, clustersCreated: 0 };
  }

  const existingClusters = await Cluster.find().lean();
  const clusterBuckets = existingClusters.map((c) => ({
    id: String(c._id),
    title: c.title,
    summary: c.summary,
    titleLocked: Boolean(c.manualOverrides?.titleLocked),
    memberIds: c.memberIds.map(String),
    vector: tokenizeToVector(`${c.title} ${c.summary}`),
    dirty: false,
    isNew: false,
  }));

  let clustersCreated = 0;
  let clustersUpdated = 0;

  for (const pp of pending) {
    const ppVec = tokenizeToVector(
      `${pp.whoHasIt ?? ''} ${pp.painStatement} ${pp.currentWorkaround ?? ''}`,
    );
    let bestBucket: (typeof clusterBuckets)[number] | null = null;
    let bestSim = 0;

    for (const bucket of clusterBuckets) {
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
        title: pp.painStatement.slice(0, 80),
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

    const members = await PainRecord.find({
      _id: { $in: bucket.memberIds },
      isLatest: true,
      quoteVerified: true,
      legacy: { $ne: true },
    }).lean();
    if (members.length === 0) continue;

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

  deps.logger.info({ clustersCreated, clustersUpdated }, 'Clustering job completed');
  return { clustersUpdated, clustersCreated };
}
