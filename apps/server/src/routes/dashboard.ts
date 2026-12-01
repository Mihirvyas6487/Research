import { Item, Source, WatchTarget } from '@painradar/db';
import { Router, type Router as ExpressRouter } from 'express';
import { requireAuth } from '../middleware/auth.js';

export const dashboardRouter: ExpressRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get('/summary', async (_req, res, next) => {
  try {
    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [itemsLast7d, queuedForExtraction, filteredOut, activeTargets, sources, sourceCounts] =
      await Promise.all([
        Item.countDocuments({ createdAt: { $gte: since7d } }),
        Item.countDocuments({ status: 'queued_for_extraction' }),
        Item.countDocuments({ status: 'filtered_out' }),
        WatchTarget.countDocuments({ enabled: true }),
        Source.find().sort({ name: 1 }).lean(),
        Item.aggregate<{ _id: string; count: number }>([
          { $match: { createdAt: { $gte: since7d } } },
          { $group: { _id: '$source', count: { $sum: 1 } } },
        ]),
      ]);

    const countMap = new Map(sourceCounts.map((c) => [c._id, c.count]));
    res.json({
      itemsLast7d,
      queuedForExtraction,
      filteredOut,
      activeTargets,
      connectors: sources.map((s) => ({
        name: s.name,
        enabled: s.enabled,
        lastRunAt: s.lastRunAt ? s.lastRunAt.toISOString() : null,
        lastStatus: s.lastStatus,
        lastError: s.lastError ?? null,
        itemsLast7d: countMap.get(s.name) ?? 0,
      })),
      lastUpdated: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

dashboardRouter.get('/timeseries', async (req, res, next) => {
  try {
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 7));
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const rows = await Item.aggregate<{
      _id: { date: string; source: string };
      count: number;
    }>([
      { $match: { createdAtSource: { $gte: since } } },
      {
        $group: {
          _id: {
            date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAtSource' } },
            source: '$source',
          },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.date': 1 } },
    ]);

    const byDate = new Map<
      string,
      {
        date: string;
        hn: number;
        stackexchange: number;
        reddit: number;
        manual: number;
        googlesheets: number;
      }
    >();

    for (const row of rows) {
      const date = row._id.date;
      const entry = byDate.get(date) ?? {
        date,
        hn: 0,
        stackexchange: 0,
        reddit: 0,
        manual: 0,
        googlesheets: 0,
      };
      const src = row._id.source as 'hn' | 'stackexchange' | 'reddit' | 'manual' | 'googlesheets';
      if (src in entry) {
        entry[src] = row.count;
      }
      byDate.set(date, entry);
    }

    res.json({ series: Array.from(byDate.values()) });
  } catch (err) {
    next(err);
  }
});
