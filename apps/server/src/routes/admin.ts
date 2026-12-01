import { AuditLog, Item, Source } from '@painradar/db';
import { SourceNameSchema } from '@painradar/shared';
import { Router, type Router as ExpressRouter } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';

export const adminRouter: ExpressRouter = Router();
adminRouter.use(requireAuth);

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
