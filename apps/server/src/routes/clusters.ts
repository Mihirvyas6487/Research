import { Cluster, Item, PainRecord, Settings } from '@painradar/db';
import {
  buildProblemScopeMongoFilter,
  ClustersQuerySchema,
  CreateClusterSchema,
  MarkRecordNotRelevantSchema,
  MergeClustersSchema,
  MoveRecordSchema,
  SplitClusterSchema,
  UpdateClusterSchema,
  computeClusterScore,
} from '@painradar/shared';
import { simulateClustering } from '@painradar/worker';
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

  const members = await PainRecord.find({
    _id: { $in: cluster.memberIds },
    isLatest: true,
    quoteVerified: true,
    legacy: { $ne: true },
    notRelevant: { $ne: true },
  }).lean();
  if (members.length === 0) {
    await Cluster.deleteOne({ _id: cluster._id });
    return;
  }

  const itemIds = Array.from(new Set(members.map((m) => String(m.itemId))));
  const items = await Item.find({ _id: { $in: itemIds } }).select({ source: 1 }).lean();
  const distinctSources = new Set(items.map((i) => i.source)).size || 1;
  const avgPain = Number(
    (members.reduce((acc, m) => acc + m.painIntensity, 0) / members.length).toFixed(2),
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
      hasStrongPaySignalCount: members.filter((m) => m.paySignal === 'pays_to_solve_this').length,
      hasWeakPaySignalCount: members.filter((m) => m.paySignal === 'pays_for_category_only').length,
      memberCount: members.length,
    },
    weights,
  );

  cluster.memberIds = members.map((m) => m._id);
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

clustersRouter.get('/preview', async (req, res, next) => {
  try {
    const rawThreshold = req.query.threshold;
    const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
    const fallbackThreshold = settings?.thresholds?.clusterSimilarityMin ?? 0.45;
    const threshold =
      rawThreshold !== undefined ? Number(rawThreshold) : fallbackThreshold;

    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
      throw new AppError(400, 'INVALID_THRESHOLD', 'threshold must be between 0 and 1');
    }

    const scopeFilter = buildProblemScopeMongoFilter(settings?.scopeFiltering);
    const records = await PainRecord.find({
      isLatest: true,
      quoteVerified: true,
      legacy: { $ne: true },
      promptVersion: { $in: ['v2.1', 'v2.2'] },
      notRelevant: { $ne: true },
      ...scopeFilter,
    })
      .select({ _id: 1, painStatement: 1, whoHasIt: 1, currentWorkaround: 1, notRelevant: 1 })
      .lean();

    const preview = simulateClustering(
      records.map((r) => ({
        id: String(r._id),
        painStatement: r.painStatement,
        whoHasIt: r.whoHasIt,
        currentWorkaround: r.currentWorkaround,
        notRelevant: Boolean(r.notRelevant),
      })),
      threshold,
    );

    res.json({ preview });
  } catch (err) {
    next(err);
  }
});

clustersRouter.get('/records', async (_req, res, next) => {
  try {
    const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
    const scopeFilter = buildProblemScopeMongoFilter(settings?.scopeFiltering);
    const records = await PainRecord.find({
      isLatest: true,
      quoteVerified: true,
      legacy: { $ne: true },
      promptVersion: { $in: ['v2.1', 'v2.2'] },
      ...scopeFilter,
    })
      .sort({ createdAt: -1 })
      .lean();

    const itemIds = Array.from(new Set(records.map((r) => String(r.itemId))));
    const items = await Item.find({ _id: { $in: itemIds } })
      .select({ source: 1, url: 1, title: 1 })
      .lean();
    const itemMap = new Map(items.map((i) => [String(i._id), i]));

    res.json({
      records: records.map((r) => {
        const item = itemMap.get(String(r.itemId));
        return {
          id: String(r._id),
          itemId: String(r.itemId),
          itemTitle: item?.title ?? 'Untitled item',
          source: item?.source ?? 'unknown',
          sourceUrl: item?.url ?? '#',
          clusterId: r.clusterId ? String(r.clusterId) : null,
          manualClusterId: r.manualClusterId ? String(r.manualClusterId) : null,
          notRelevant: Boolean(r.notRelevant),
          painStatement: r.painStatement,
          verbatimQuote: r.verbatimQuote,
          painIntensity: r.painIntensity,
          paySignal: r.paySignal,
          evidenceVoice: r.evidenceVoice,
          authorLabel: r.authorLabel,
        };
      }),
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

clustersRouter.post('/create', validateBody(CreateClusterSchema), async (req, res, next) => {
  try {
    const { title, recordIds } = req.body as { title: string; recordIds: string[] };
    const objectIds = recordIds
      .filter((id) => mongoose.isValidObjectId(id))
      .map((id) => new mongoose.Types.ObjectId(id));
    if (objectIds.length === 0) {
      throw new AppError(400, 'INVALID_RECORDS', 'No valid record IDs provided');
    }

    const records = await PainRecord.find({
      _id: { $in: objectIds },
      isLatest: true,
      quoteVerified: true,
      legacy: { $ne: true },
    }).lean();
    if (records.length === 0) {
      throw new AppError(404, 'RECORDS_NOT_FOUND', 'No eligible records found');
    }

    const oldClusterIds = Array.from(
      new Set(records.map((r) => (r.clusterId ? String(r.clusterId) : null)).filter(Boolean)),
    ) as string[];

    const newCluster = await Cluster.create({
      title,
      summary: records[0]!.painStatement,
      memberIds: records.map((r) => r._id),
      distinctItems: 1,
      distinctSources: 1,
      avgPain: records[0]!.painIntensity,
      score: 1,
      firstSeen: records[0]!.createdAt,
      lastSeen: records[0]!.createdAt,
      manualOverrides: {
        titleLocked: true,
        membershipLocked: true,
      },
    });

    await PainRecord.updateMany(
      { _id: { $in: records.map((r) => r._id) } },
      { $set: { clusterId: newCluster._id, manualClusterId: newCluster._id, notRelevant: false } },
    );

    if (oldClusterIds.length > 0) {
      await Cluster.updateMany(
        { _id: { $in: oldClusterIds } },
        { $pull: { memberIds: { $in: records.map((r) => r._id) } } },
      );
      for (const oldId of oldClusterIds) {
        await recalculateCluster(oldId);
      }
    }

    await recalculateCluster(String(newCluster._id));
    const created = await Cluster.findById(newCluster._id).lean();
    res.status(201).json({ cluster: created });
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
    target.manualOverrides = {
      ...target.manualOverrides,
      membershipLocked: true,
    };
    await target.save();

    await PainRecord.updateMany(
      { _id: { $in: allIds } },
      { $set: { clusterId: target._id, manualClusterId: target._id } },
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

clustersRouter.post('/move-record', validateBody(MoveRecordSchema), async (req, res, next) => {
  try {
    const { recordId, targetClusterId } = req.body as {
      recordId: string;
      targetClusterId: string;
    };
    if (!mongoose.isValidObjectId(recordId) || !mongoose.isValidObjectId(targetClusterId)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid record or target cluster ID');
    }

    const record = await PainRecord.findById(recordId);
    if (!record) {
      throw new AppError(404, 'RECORD_NOT_FOUND', 'Pain record not found');
    }
    const target = await Cluster.findById(targetClusterId);
    if (!target) {
      throw new AppError(404, 'CLUSTER_NOT_FOUND', 'Target cluster not found');
    }

    const previousClusterId = record.clusterId ? String(record.clusterId) : null;
    if (previousClusterId && previousClusterId !== targetClusterId) {
      await Cluster.updateOne(
        { _id: previousClusterId },
        { $pull: { memberIds: record._id } },
      );
      await recalculateCluster(previousClusterId);
    }

    await Cluster.updateOne(
      { _id: target._id },
      {
        $addToSet: { memberIds: record._id },
        $set: { 'manualOverrides.membershipLocked': true },
      },
    );

    record.clusterId = target._id;
    record.manualClusterId = target._id;
    record.notRelevant = false;
    await record.save();

    await recalculateCluster(String(target._id));
    const updated = await Cluster.findById(target._id).lean();
    res.json({ cluster: updated });
  } catch (err) {
    next(err);
  }
});

clustersRouter.post(
  '/records/:recordId/not-relevant',
  validateBody(MarkRecordNotRelevantSchema),
  async (req, res, next) => {
    try {
      const { recordId } = req.params;
      if (!mongoose.isValidObjectId(recordId)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid record ID');
      }
      const { notRelevant } = req.body as { notRelevant: boolean };

      const record = await PainRecord.findById(recordId);
      if (!record) {
        throw new AppError(404, 'RECORD_NOT_FOUND', 'Pain record not found');
      }

      const previousClusterId = record.clusterId ? String(record.clusterId) : null;
      record.notRelevant = notRelevant;
      if (notRelevant) {
        record.clusterId = null;
        record.manualClusterId = null;
      }
      await record.save();

      if (notRelevant && previousClusterId) {
        await Cluster.updateOne(
          { _id: previousClusterId },
          { $pull: { memberIds: record._id } },
        );
        await recalculateCluster(previousClusterId);
      }

      res.json({
        record: {
          id: String(record._id),
          notRelevant: record.notRelevant,
          clusterId: record.clusterId ? String(record.clusterId) : null,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

clustersRouter.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid cluster ID');
    }
    const cluster = await Cluster.findById(req.params.id).lean();
    if (!cluster) {
      throw new AppError(404, 'CLUSTER_NOT_FOUND', 'Cluster not found');
    }

    const members = await PainRecord.find({
      _id: { $in: cluster.memberIds },
      notRelevant: { $ne: true },
    }).lean();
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
          who: m.whoHasIt ?? 'Users',
          problem: m.painStatement,
          workaround: m.currentWorkaround,
          painLevel: m.painIntensity,
          payingSignal: m.paySignal ?? 'none',
          evidenceQuote: m.verbatimQuote,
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
    const pp = await PainRecord.findById(painPointId);
    if (!pp) {
      throw new AppError(404, 'RECORD_NOT_FOUND', 'Pain record not found');
    }

    cluster.memberIds = cluster.memberIds.filter((id) => String(id) !== painPointId);
    cluster.manualOverrides = {
      ...cluster.manualOverrides,
      membershipLocked: true,
    };
    await cluster.save();
    await recalculateCluster(String(cluster._id));

    const newCluster = await Cluster.create({
      title: newTitle || pp.painStatement.slice(0, 80),
      summary: pp.painStatement,
      memberIds: [pp._id],
      distinctItems: 1,
      distinctSources: 1,
      avgPain: pp.painIntensity,
      score: 1,
      firstSeen: pp.createdAt,
      lastSeen: pp.createdAt,
      manualOverrides: {
        titleLocked: Boolean(newTitle),
        membershipLocked: true,
      },
    });
    pp.clusterId = newCluster._id;
    pp.manualClusterId = newCluster._id;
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
