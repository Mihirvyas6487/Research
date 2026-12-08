import { AuditLog, Item, Source } from '@painradar/db';
import { SourceNameSchema } from '@painradar/shared';
import { Router, type Router as ExpressRouter } from 'express';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { getRedis } from '../config/redis.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { resetPipelineData } from '../services/resetService.js';

export const adminRouter: ExpressRouter = Router();
adminRouter.use(requireAuth);

const ResetPipelineSchema = z.object({
  confirmText: z.literal('RESET', {
    errorMap: () => ({ message: 'Type RESET to confirm pipeline data erasure' }),
  }),
});

adminRouter.delete('/data/source/:name', async (req: AuthenticatedRequest, res, next) => {
  try {
    const name = SourceNameSchema.parse(req.params.name);
    const result = await Item.deleteMany({ source: name });

    await Source.updateOne(
      { name },
      { $set: { lastStatus: 'idle' }, $unset: { lastRunAt: 1, lastError: 1 } },
    );

    await AuditLog.create({
      event: 'admin.source_data_deleted',
      userId: req.user?.id,
      metadata: { source: name, deletedItems: result.deletedCount },
    });

    res.json({ source: name, deletedItems: result.deletedCount });
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  '/data/reset',
  validateBody(ResetPipelineSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const redis = getRedis(getEnv().REDIS_URL);
      const summary = await resetPipelineData({
        redis,
        userId: req.user?.id,
      });
      res.json({ ok: true, ...summary });
    } catch (err) {
      next(err);
    }
  },
);
