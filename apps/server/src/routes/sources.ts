import { AuditLog, Item, Source, WatchTarget } from '@painradar/db';
import { SourceNameSchema, UpdateSourceSchema } from '@painradar/shared';
import {
  StackExchangeConnector,
  ensureDefaultBlueskyTargets,
  ensureDefaultCfpbTargets,
  ensureDefaultDiscourseTargets,
  ensureDefaultStackExchangeTargets,
  ensureDefaultYouTubeTargets,
  finishPipelineRun,
  startPipelineRun,
} from '@painradar/worker';
import { Queue } from 'bullmq';
import { Router, type Router as ExpressRouter } from 'express';
import { getEnv } from '../config/env.js';
import { getRedis } from '../config/redis.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';

export const sourcesRouter: ExpressRouter = Router();
sourcesRouter.use(requireAuth);

function computeIdleReason(
  src: { enabled: boolean; lastStatus: string; lastError?: string | null },
  enabledTargetCount: number,
): string | null {
  if (!src.enabled) return 'Connector disabled';
  if (enabledTargetCount === 0) return 'No enabled watch targets configured';
  if (src.lastStatus === 'error') return src.lastError || 'Last run failed';
  if (src.lastStatus === 'idle') return 'Waiting for next scheduled or manual run';
  return null;
}

sourcesRouter.get('/', async (_req, res, next) => {
  try {
    await Promise.all([
      Source.deleteOne({ name: 'appstore' }),
      WatchTarget.deleteMany({ sourceName: 'appstore' }),
      Item.deleteMany({ source: 'appstore' }),
    ]).catch(() => undefined);

    const existingCount = await Source.countDocuments();
    if (existingCount < SourceNameSchema.options.length) {
      for (const name of SourceNameSchema.options) {
        const defaultEnabled =
          name === 'youtube' ? Boolean(process.env.YOUTUBE_API_KEY?.trim()) : true;
        await Source.updateOne(
          { name },
          { $setOnInsert: { name, enabled: defaultEnabled, lastStatus: 'idle' } },
          { upsert: true },
        ).catch(() => undefined);
      }
    }

    for (const [srcName, ensureFn] of [
      ['stackexchange', ensureDefaultStackExchangeTargets],
      ['discourse', ensureDefaultDiscourseTargets],
      ['cfpb', ensureDefaultCfpbTargets],
      ['youtube', ensureDefaultYouTubeTargets],
      ['bluesky', ensureDefaultBlueskyTargets],
    ] as const) {
      const count = await WatchTarget.countDocuments({ sourceName: srcName });
      if (count === 0) {
        await ensureFn().catch(() => undefined);
      }
    }

    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [sources, counts, enabledTargets] = await Promise.all([
      Source.find().sort({ name: 1 }).lean(),
      Item.aggregate<{ _id: string; count: number }>([
        { $match: { createdAt: { $gte: since7d } } },
        { $group: { _id: '$source', count: { $sum: 1 } } },
      ]),
      WatchTarget.find({ enabled: true }).sort({ createdAt: -1 }).lean(),
    ]);
    const countMap = new Map(counts.map((c) => [c._id, c.count]));
    const targetCountMap = new Map<string, number>();
    for (const t of enabledTargets) {
      targetCountMap.set(t.sourceName, (targetCountMap.get(t.sourceName) ?? 0) + 1);
    }

    res.json({
      sources: sources.map((s) => ({
        name: s.name,
        enabled: s.enabled,
        lastRunAt: s.lastRunAt ? s.lastRunAt.toISOString() : null,
        lastSuccessAt: s.lastSuccessAt ? s.lastSuccessAt.toISOString() : null,
        lastFetchedCount: s.lastFetchedCount ?? null,
        lastStatus: s.lastStatus,
        lastError: s.lastError ?? null,
        idleReason: computeIdleReason(s, targetCountMap.get(s.name) ?? 0),
        quota: s.quota ?? null,
        itemsLast7d: countMap.get(s.name) ?? 0,
      })),
    });
  } catch (err) {
    next(err);
  }
});

sourcesRouter.post('/run-all', async (req: AuthenticatedRequest, res, next) => {
  try {
    const enabledSources = await Source.find({ enabled: true }).select({ name: 1 }).lean();
    const enabledNames = enabledSources.map((s) => s.name);
    if (enabledNames.length === 0) {
      res.status(202).json({ queuedSources: 0, queuedTargets: 0, status: 'queued' });
      return;
    }

    const targets = await WatchTarget.find({
      sourceName: { $in: enabledNames },
      enabled: true,
    }).lean();
    if (targets.length === 0) {
      res.status(202).json({ queuedSources: enabledNames.length, queuedTargets: 0, status: 'queued' });
      return;
    }

    const connection = getRedis(getEnv().REDIS_URL);
    const fetchQueue = new Queue('fetch', { connection });
    const ts = Date.now();
    const sourceSet = new Set<string>();
    for (const t of targets) {
      sourceSet.add(t.sourceName);
      const targetId = String(t._id);
      await fetchQueue.add(
        'fetch-target',
        { targetId },
        { jobId: `manual-all-${targetId}-${ts}` },
      );
    }
    await fetchQueue.close();

    await AuditLog.create({
      event: 'source.run_all',
      userId: req.user?.id,
      metadata: { queuedSources: sourceSet.size, queuedTargets: targets.length },
    });

    res.status(202).json({
      queuedSources: sourceSet.size,
      queuedTargets: targets.length,
      status: 'queued',
    });
  } catch (err) {
    next(err);
  }
});

sourcesRouter.post('/:name/run', async (req: AuthenticatedRequest, res, next) => {
  try {
    const name = SourceNameSchema.parse(req.params.name);
    const src = await Source.findOne({ name }).lean();
    if (!src) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', `Source '${name}' not found`);
    }

    const targets = await WatchTarget.find({ sourceName: name, enabled: true }).lean();
    if (targets.length === 0) {
      throw new AppError(
        400,
        'NO_ENABLED_TARGETS',
        `No enabled watch targets configured for '${name}'`,
      );
    }

    const connection = getRedis(getEnv().REDIS_URL);
    const fetchQueue = new Queue('fetch', { connection });
    const jobIds: string[] = [];
    for (const t of targets) {
      const targetId = String(t._id);
      const job = await fetchQueue.add(
        'fetch-target',
        { targetId },
        { jobId: `manual-src-${targetId}-${Date.now()}` },
      );
      if (job.id) jobIds.push(job.id);
    }
    await fetchQueue.close();

    await AuditLog.create({
      event: 'source.run_now',
      userId: req.user?.id,
      metadata: { source: name, queuedTargets: targets.length },
    });

    res.status(202).json({ queued: targets.length, jobIds, status: 'queued' });
  } catch (err) {
    next(err);
  }
});

sourcesRouter.post('/stackexchange/backfill', async (req: AuthenticatedRequest, res, next) => {
  try {
    const src = await Source.findOne({ name: 'stackexchange' }).lean();
    if (!src) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', 'Stack Exchange source not found');
    }
    if (src.config?.backfill30dDone && !req.body?.force) {
      res.json({ alreadyDone: true, fetched: 0, newCount: 0 });
      return;
    }

    const enabledTargets = await WatchTarget.find({
      sourceName: 'stackexchange',
      enabled: true,
    }).lean();
    const sites = enabledTargets.map((t) => t.value);
    if (sites.length === 0) {
      throw new AppError(400, 'NO_ENABLED_TARGETS', 'No enabled Stack Exchange sites');
    }

    const pipelineRun = await startPipelineRun('manual', 'backfill');
    let items: Awaited<ReturnType<StackExchangeConnector['fetchBackfill']>> = [];
    let newCount = 0;

    try {
      const connector = new StackExchangeConnector();
      items = await connector.fetchBackfill(sites, { days: 30, maxItems: 300 });

      const connection = getRedis(getEnv().REDIS_URL);
      const filterQueue = new Queue('filter', { connection });

      for (const item of items) {
        const existing = await Item.findOne({
          source: item.source,
          externalId: item.externalId,
        }).lean();
        if (!existing) {
          const created = await Item.create({ ...item, status: 'new' });
          newCount += 1;
          await filterQueue.add(
            'filter-item',
            { itemId: String(created._id) },
            { jobId: `filter-${String(created._id)}` },
          );
        }
      }
      await filterQueue.close();

      await finishPipelineRun(String(pipelineRun._id), {
        status: 'completed',
        counts: { fetchedBySource: { stackexchange: items.length } },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await finishPipelineRun(String(pipelineRun._id), {
        status: 'failed',
        errors: [msg],
      }).catch(() => undefined);
      throw err;
    }

    const now = new Date();
    await Source.updateOne(
      { name: 'stackexchange' },
      {
        $set: {
          lastRunAt: now,
          lastSuccessAt: now,
          lastFetchedCount: items.length,
          lastStatus: 'ok',
          'config.backfill30dDone': true,
          'config.backfill30dAt': now.toISOString(),
        },
        $unset: { lastError: 1 },
      },
    );

    await AuditLog.create({
      event: 'source.stackexchange_backfill',
      userId: req.user?.id,
      metadata: { sites, fetched: items.length, newCount },
    });

    res.status(200).json({ fetched: items.length, newCount, sites });
  } catch (err) {
    next(err);
  }
});

sourcesRouter.patch('/:name', validateBody(UpdateSourceSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const name = SourceNameSchema.parse(req.params.name);
    const body = req.body as { enabled?: boolean; config?: Record<string, unknown> };
    const updated = await Source.findOneAndUpdate(
      { name },
      { $set: body },
      { new: true },
    ).lean();
    if (!updated) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', `Source '${name}' not found`);
    }

    await AuditLog.create({
      event: 'source.updated',
      userId: req.user?.id,
      metadata: { source: name, enabled: updated.enabled },
    });

    res.json({
      source: {
        name: updated.name,
        enabled: updated.enabled,
        lastRunAt: updated.lastRunAt ? updated.lastRunAt.toISOString() : null,
        lastSuccessAt: updated.lastSuccessAt ? updated.lastSuccessAt.toISOString() : null,
        lastFetchedCount: updated.lastFetchedCount ?? null,
        lastStatus: updated.lastStatus,
        lastError: updated.lastError ?? null,
        quota: updated.quota ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
});

sourcesRouter.get('/:name/health', async (req, res, next) => {
  try {
    const name = SourceNameSchema.parse(req.params.name);
    const src = await Source.findOne({ name }).lean();
    if (!src) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', `Source '${name}' not found`);
    }
    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [itemsLast7d, enabledTargetCount] = await Promise.all([
      Item.countDocuments({
        source: name,
        createdAt: { $gte: since7d },
      }),
      WatchTarget.countDocuments({ sourceName: name, enabled: true }),
    ]);
    res.json({
      name: src.name,
      enabled: src.enabled,
      lastRunAt: src.lastRunAt ? src.lastRunAt.toISOString() : null,
      lastSuccessAt: src.lastSuccessAt ? src.lastSuccessAt.toISOString() : null,
      lastFetchedCount: src.lastFetchedCount ?? null,
      lastStatus: src.lastStatus,
      lastError: src.lastError ?? null,
      idleReason: computeIdleReason(src, enabledTargetCount),
      quota: src.quota ?? null,
      itemsLast7d,
    });
  } catch (err) {
    next(err);
  }
});
