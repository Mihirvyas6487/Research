import { WatchTarget } from '@painradar/db';
import {
  BulkCreateTargetsSchema,
  CreateWatchTargetSchema,
  UpdateWatchTargetSchema,
} from '@painradar/shared';
import { Queue } from 'bullmq';
import { Router, type Router as ExpressRouter } from 'express';
import { getEnv } from '../config/env.js';
import { getRedis } from '../config/redis.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';

export const targetsRouter: ExpressRouter = Router();
targetsRouter.use(requireAuth);

function toDto(t: {
  _id: unknown;
  sourceName: string;
  type: string;
  value: string;
  enabled: boolean;
  frequencyMinutes: number;
  lastRunAt?: Date;
  lastError?: string;
  createdAt: Date;
}) {
  return {
    id: String(t._id),
    sourceName: t.sourceName,
    type: t.type,
    value: t.value,
    enabled: t.enabled,
    frequencyMinutes: t.frequencyMinutes,
    lastRunAt: t.lastRunAt ? t.lastRunAt.toISOString() : null,
    lastError: t.lastError ?? null,
    createdAt: t.createdAt.toISOString(),
  };
}

targetsRouter.get('/', async (_req, res, next) => {
  try {
    const targets = await WatchTarget.find().sort({ sourceName: 1, createdAt: -1 }).lean();
    res.json({ targets: targets.map(toDto) });
  } catch (err) {
    next(err);
  }
});

targetsRouter.post('/', validateBody(CreateWatchTargetSchema), async (req, res, next) => {
  try {
    const created = await WatchTarget.create(req.body);
    res.status(201).json({ target: toDto(created) });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      next(new AppError(409, 'DUPLICATE_TARGET', 'Watch target already exists for this source'));
      return;
    }
    next(err);
  }
});

targetsRouter.post('/bulk', validateBody(BulkCreateTargetsSchema), async (req, res, next) => {
  try {
    const { sourceName, type, lines, frequencyMinutes } = req.body as {
      sourceName: string;
      type: string;
      lines: string;
      frequencyMinutes: number;
    };
    const values = Array.from(
      new Set(
        lines
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean),
      ),
    );
    let createdCount = 0;
    for (const value of values) {
      const result = await WatchTarget.updateOne(
        { sourceName, value },
        { $setOnInsert: { sourceName, type, value, enabled: true, frequencyMinutes } },
        { upsert: true },
      );
      if (result.upsertedCount > 0) createdCount += 1;
    }
    res.status(201).json({ totalLines: values.length, createdCount });
  } catch (err) {
    next(err);
  }
});

targetsRouter.patch('/:id', validateBody(UpdateWatchTargetSchema), async (req, res, next) => {
  try {
    const updated = await WatchTarget.findByIdAndUpdate(
      req.params.id,
      { $set: req.body },
      { new: true },
    ).lean();
    if (!updated) {
      throw new AppError(404, 'TARGET_NOT_FOUND', 'Watch target not found');
    }
    res.json({ target: toDto(updated) });
  } catch (err) {
    next(err);
  }
});

targetsRouter.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await WatchTarget.findByIdAndDelete(req.params.id).lean();
    if (!deleted) {
      throw new AppError(404, 'TARGET_NOT_FOUND', 'Watch target not found');
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

targetsRouter.post('/:id/run', async (req, res, next) => {
  try {
    const target = await WatchTarget.findById(req.params.id).lean();
    if (!target) {
      throw new AppError(404, 'TARGET_NOT_FOUND', 'Watch target not found');
    }
    const connection = getRedis(getEnv().REDIS_URL);
    const fetchQueue = new Queue('fetch', { connection });
    const job = await fetchQueue.add(
      'fetch-target',
      { targetId: String(target._id) },
      { attempts: 3, backoff: { type: 'exponential', delay: 5000 } },
    );
    await fetchQueue.close();
    res.status(202).json({ jobId: job.id, status: 'queued' });
  } catch (err) {
    next(err);
  }
});
