import { JobRun } from '@painradar/db';
import { Router, type Router as ExpressRouter } from 'express';
import { requireAuth } from '../middleware/auth.js';

export const jobsRouter: ExpressRouter = Router();
jobsRouter.use(requireAuth);

jobsRouter.get('/', async (_req, res, next) => {
  try {
    const runs = await JobRun.find().sort({ startedAt: -1 }).limit(30).lean();
    res.json({
      jobs: runs.map((r) => ({
        id: String(r._id),
        queue: r.queue,
        jobName: r.jobName,
        targetId: r.targetId ? String(r.targetId) : null,
        status: r.status,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
        stats: r.stats,
        error: r.error ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});
