import { AuditLog, Item, Source } from '@painradar/db';
import { SourceNameSchema, UpdateSourceSchema } from '@painradar/shared';
import { Router, type Router as ExpressRouter } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';

export const sourcesRouter: ExpressRouter = Router();
sourcesRouter.use(requireAuth);

sourcesRouter.get('/', async (_req, res, next) => {
  try {
    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [sources, counts] = await Promise.all([
      Source.find().sort({ name: 1 }).lean(),
      Item.aggregate<{ _id: string; count: number }>([
        { $match: { createdAt: { $gte: since7d } } },
        { $group: { _id: '$source', count: { $sum: 1 } } },
      ]),
    ]);
    const countMap = new Map(counts.map((c) => [c._id, c.count]));
    res.json({
      sources: sources.map((s) => ({
        name: s.name,
        enabled: s.enabled,
        lastRunAt: s.lastRunAt ? s.lastRunAt.toISOString() : null,
        lastStatus: s.lastStatus,
        lastError: s.lastError ?? null,
        quota: s.quota ?? null,
        itemsLast7d: countMap.get(s.name) ?? 0,
      })),
    });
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
    const itemsLast7d = await Item.countDocuments({
      source: name,
      createdAt: { $gte: since7d },
    });
    res.json({
      name: src.name,
      enabled: src.enabled,
      lastRunAt: src.lastRunAt ? src.lastRunAt.toISOString() : null,
      lastStatus: src.lastStatus,
      lastError: src.lastError ?? null,
      quota: src.quota ?? null,
      itemsLast7d,
    });
  } catch (err) {
    next(err);
  }
});
