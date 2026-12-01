import { Cluster, Item, PainPoint, Settings } from '@painradar/db';
import { computeClusterScore, type ClusterScoreWeights } from '@painradar/shared';
import type { Logger } from 'pino';
import { cosineSimilarity, tokenizeToVector } from '../clustering/similarity.js';
import type { AnthropicClient } from '../llm/client.js';

const DEFAULT_WEIGHTS: ClusterScoreWeights = {
  distinctItems: 0.3,
  distinctSources: 0.25,
  avgPain: 0.2,
  recency: 0.1,
  willingnessToPay: 0.15,
};

async function generateClusterLabel(
  problems: string[],
  llmClient?: AnthropicClient,
): Promise<{ title: string; summary: string }> {
  const fallbackTitle = problems[0]?.slice(0, 80) || 'Recurring Pain Point';
  const fallbackSummary =
    problems.length === 1
      ? problems[0] || ''
      : `${problems.length} related user pain points reporting similar workflow friction.`;

  if (!llmClient || !process.env.ANTHROPIC_API_KEY) {
    return { title: fallbackTitle, summary: fallbackSummary };
  }

  try {
    const res = await llmClient.complete({
      system:
        'You summarize groups of user pain points. Output ONLY valid JSON: {"title": "short neutral title (max 8 words)", "summary": "one neutral sentence"}.',
      user: `Pain points:\n${problems
        .slice(0, 10)
        .map((p, i) => `${i + 1}. ${p}`)
        .join('\n')}`,
      maxTokens: 200,
      temperature: 0.1,
    });
    const cleaned = res.text
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '');
    const parsed = JSON.parse(cleaned) as { title?: string; summary?: string };
    return {
      title: parsed.title?.trim() || fallbackTitle,
      summary: parsed.summary?.trim() || fallbackSummary,
    };
  } catch {
    return { title: fallbackTitle, summary: fallbackSummary };
  }
}

export async function processClusterJob(deps: {
  llmClient?: AnthropicClient;
  logger: Logger;
}): Promise<{ clustersUpdated: number; clustersCreated: number }> {
  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const similarityThreshold = settings?.thresholds?.clusterSimilarityMin ?? 0.45;
  const weights: ClusterScoreWeights = settings?.scoringWeights ?? DEFAULT_WEIGHTS;

  const unclustered = await PainPoint.find({ clusterId: { $exists: false } }).lean();
  const unclusteredNull = await PainPoint.find({ clusterId: null }).lean();
  const pending = [...unclustered, ...unclusteredNull];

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
    const ppVec = tokenizeToVector(`${pp.who} ${pp.problem} ${pp.workaround ?? ''}`);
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
        title: pp.problem.slice(0, 80),
        summary: pp.problem,
        memberIds: [pp._id],
        distinctItems: 1,
        distinctSources: 1,
        avgPain: pp.painLevel,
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

    const members = await PainPoint.find({ _id: { $in: bucket.memberIds } }).lean();
    if (members.length === 0) continue;

    await PainPoint.updateMany(
      { _id: { $in: bucket.memberIds } },
      { $set: { clusterId: bucket.id } },
    );

    const itemIds = Array.from(new Set(members.map((m) => String(m.itemId))));
    const items = await Item.find({ _id: { $in: itemIds } }).select({ source: 1 }).lean();
    const distinctSources = new Set(items.map((i) => i.source)).size || 1;

    const avgPain = Number(
      (members.reduce((acc, m) => acc + m.painLevel, 0) / members.length).toFixed(2),
    );
    const dates = members.map((m) => m.createdAt.getTime());
    const firstSeen = new Date(Math.min(...dates));
    const lastSeen = new Date(Math.max(...dates));

    const hasStrongPaySignalCount = members.filter((m) => m.payingSignal === 'strong').length;
    const hasWeakPaySignalCount = members.filter((m) => m.payingSignal === 'weak').length;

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
      : await generateClusterLabel(
          members.map((m) => m.problem),
          deps.llmClient,
        );

    await Cluster.updateOne(
      { _id: bucket.id },
      {
        $set: {
          title: label.title,
          summary: label.summary,
          memberIds: bucket.memberIds,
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
