import { Cluster, Item, PainPoint, Settings } from '@painradar/db';
import {
  ClustersQuerySchema,
  MergeClustersSchema,
  SplitClusterSchema,
  UpdateClusterSchema,
  computeClusterScore,
} from '@painradar/shared';
import { Queue } from 'bullmq';
import { Router, type Router as ExpressRouter } from 'express';
import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { getRedis } from '../config/redis.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';

export const clustersRouter: ExpressRouter = Router();
clustersRouter.use(requireAuth);

async function recalculateCluster(clusterId: string): Promise<void> {
  const cluster = await Cluster.findById(clusterId);
  if (!cluster) return;

  const members = await PainPoint.find({ _id: { $in: cluster.memberIds } }).lean();
  if (members.length === 0) {
    await Cluster.deleteOne({ _id: cluster._id });
    return;
  }

  const itemIds = Array.from(new Set(members.map((m) => String(m.itemId))));
  const items = await Item.find({ _id: { $in: itemIds } }).select({ source: 1 }).lean();
  const distinctSources = new Set(items.map((i) => i.source)).size || 1;
  const avgPain = Number(
    (members.reduce((acc, m) => acc + m.painLevel, 0) / members.length).toFixed(2),
  );
  const dates = members.map((m) => m.createdAt.getTime());
  const firstSeen = new Date(Math.min(...dates));
  const lastSeen = new Date(Math.max(...dates));

  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const weights = settings?.scoringWeights ?? {
    distinctItems: 0.3,
    distinctSources: 0.25,
    avgPain: 0.2,
    recency: 0.1,
    willingnessToPay: 0.15,
  };

  const { score, breakdown } = computeClusterScore(
    {
      distinctItems: itemIds.length,
      distinctSources,
      avgPain,
      lastSeen,
      hasStrongPaySignalCount: members.filter((m) => m.payingSignal === 'strong').length,
      hasWeakPaySignalCount: members.filter((m) => m.payingSignal === 'weak').length,
      memberCount: members.length,
    },
    weights,
  );

  cluster.distinctItems = itemIds.length;
  cluster.distinctSources = distinctSources;
  cluster.avgPain = avgPain;
  cluster.score = score;
  cluster.scoreBreakdown = breakdown;
  cluster.firstSeen = firstSeen;
  cluster.lastSeen = lastSeen;
  await cluster.save();
}

clustersRouter.get('/', async (req, res, next) => {
  try {
    const query = ClustersQuerySchema.parse(req.query);
    const filter: Record<string, unknown> = {};
    if (query.q) filter.$text = { $search: query.q };

    const docs = await Cluster.find(filter)
      .sort({ score: -1, _id: -1 })
      .limit(query.limit)
      .lean();

    res.json({
      clusters: docs.map((c) => ({
        id: String(c._id),
        title: c.title,
        summary: c.summary,
        memberIds: c.memberIds.map(String),
        distinctItems: c.distinctItems,
        distinctSources: c.distinctSources,
        avgPain: c.avgPain,
        score: c.score,
        scoreBreakdown: c.scoreBreakdown,
        firstSeen: c.firstSeen.toISOString(),
        lastSeen: c.lastSeen.toISOString(),
        manualOverrides: c.manualOverrides,
      })),
    });
  } catch (err) {
    next(err);
  }
});

clustersRouter.post('/run', async (_req, res, next) => {
  try {
    const connection = getRedis(getEnv().REDIS_URL);
    const clusterQueue = new Queue('cluster', { connection });
    const job = await clusterQueue.add('manual-cluster', {});
    await clusterQueue.close();
    res.status(202).json({ jobId: job.id, status: 'queued' });
  } catch (err) {
    next(err);
  }
});

clustersRouter.post('/merge', validateBody(MergeClustersSchema), async (req, res, next) => {
  try {
    const { targetClusterId, sourceClusterIds } = req.body as {
      targetClusterId: string;
      sourceClusterIds: string[];
    };
    const target = await Cluster.findById(targetClusterId);
    if (!target) {
      throw new AppError(404, 'CLUSTER_NOT_FOUND', 'Target cluster not found');
    }

    const sources = await Cluster.find({ _id: { $in: sourceClusterIds } }).lean();
    const mergedMemberIds = new Set(target.memberIds.map(String));
    for (const s of sources) {
      if (String(s._id) === targetClusterId) continue;
      for (const mId of s.memberIds) {
        mergedMemberIds.add(String(mId));
      }
    }

    const allIds = Array.from(mergedMemberIds).map((id) => new mongoose.Types.ObjectId(id));
    target.memberIds = allIds;
    await target.save();

    await PainPoint.updateMany(
      { _id: { $in: allIds } },
      { $set: { clusterId: target._id } },
    );
    await Cluster.deleteMany({
      _id: { $in: sourceClusterIds.filter((id) => id !== targetClusterId) },
    });
    await recalculateCluster(String(target._id));

    const updated = await Cluster.findById(target._id).lean();
    res.json({ cluster: updated });
  } catch (err) {
    next(err);
  }
});

clustersRouter.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid cluster ID');
    }
    const cluster = await Cluster.findById(req.params.id).lean();
    if (!cluster) {
      throw new AppError(404, 'CLUSTER_NOT_FOUND', 'Cluster not found');
    }

    const members = await PainPoint.find({ _id: { $in: cluster.memberIds } }).lean();
    const itemIds = Array.from(new Set(members.map((m) => String(m.itemId))));
    const items = await Item.find({ _id: { $in: itemIds } })
      .select({ source: 1, url: 1, createdAtSource: 1, title: 1 })
      .lean();
    const itemMap = new Map(items.map((i) => [String(i._id), i]));

    res.json({
      cluster: {
        id: String(cluster._id),
        title: cluster.title,
        summary: cluster.summary,
        memberIds: cluster.memberIds.map(String),
        distinctItems: cluster.distinctItems,
        distinctSources: cluster.distinctSources,
        avgPain: cluster.avgPain,
        score: cluster.score,
        scoreBreakdown: cluster.scoreBreakdown,
        firstSeen: cluster.firstSeen.toISOString(),
        lastSeen: cluster.lastSeen.toISOString(),
        manualOverrides: cluster.manualOverrides,
      },
      members: members.map((m) => {
        const parent = itemMap.get(String(m.itemId));
        return {
          id: String(m._id),
          itemId: String(m.itemId),
          who: m.who,
          problem: m.problem,
          workaround: m.workaround,
          painLevel: m.painLevel,
          payingSignal: m.payingSignal,
          evidenceQuote: m.evidenceQuote,
          source: parent?.source ?? 'unknown',
          sourceUrl: parent?.url ?? '#',
          createdAtSource: parent?.createdAtSource?.toISOString() ?? m.createdAt.toISOString(),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

clustersRouter.post('/:id/split', validateBody(SplitClusterSchema), async (req, res, next) => {
  try {
    const cluster = await Cluster.findById(req.params.id);
    if (!cluster) {
      throw new AppError(404, 'CLUSTER_NOT_FOUND', 'Cluster not found');
    }

    const { painPointId, newTitle } = req.body as { painPointId: string; newTitle?: string };
    const pp = await PainPoint.findById(painPointId);
    if (!pp) {
      throw new AppError(404, 'PAIN_POINT_NOT_FOUND', 'Pain point not found');
    }

    cluster.memberIds = cluster.memberIds.filter((id) => String(id) !== painPointId);
    await cluster.save();
    await recalculateCluster(String(cluster._id));

    const newCluster = await Cluster.create({
      title: newTitle || pp.problem.slice(0, 80),
      summary: pp.problem,
      memberIds: [pp._id],
      distinctItems: 1,
      distinctSources: 1,
      avgPain: pp.painLevel,
      score: 1,
      firstSeen: pp.createdAt,
      lastSeen: pp.createdAt,
    });
    pp.clusterId = newCluster._id;
    await pp.save();
    await recalculateCluster(String(newCluster._id));

    res.status(201).json({ newClusterId: String(newCluster._id) });
  } catch (err) {
    next(err);
  }
});

clustersRouter.patch('/:id', validateBody(UpdateClusterSchema), async (req, res, next) => {
  try {
    const body = req.body as { title?: string; summary?: string; titleLocked?: boolean };
    const setOps: Record<string, unknown> = {};
    if (body.title !== undefined) {
      setOps.title = body.title;
      setOps['manualOverrides.titleLocked'] = body.titleLocked ?? true;
    }
    if (body.summary !== undefined) setOps.summary = body.summary;

    const updated = await Cluster.findByIdAndUpdate(
      req.params.id,
      { $set: setOps },
      { new: true },
    ).lean();
    if (!updated) {
      throw new AppError(404, 'CLUSTER_NOT_FOUND', 'Cluster not found');
    }
    res.json({ cluster: updated });
  } catch (err) {
    next(err);
  }
});
