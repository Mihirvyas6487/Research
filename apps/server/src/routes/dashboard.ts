import {
  Cluster,
  Item,
  LlmUsage,
  PainRecord,
  Settings,
  Source,
  WatchTarget,
} from '@painradar/db';
import { getPacificDateKey } from '@painradar/worker';
import { Router, type Router as ExpressRouter } from 'express';
import { requireAuth } from '../middleware/auth.js';

export const dashboardRouter: ExpressRouter = Router();
dashboardRouter.use(requireAuth);

dashboardRouter.get('/summary', async (_req, res, next) => {
  try {
    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const todayDate = getPacificDateKey();

    const [
      itemsLast7d,
      newPainPoints7d,
      activeClusters,
      queuedForExtraction,
      filteredOut,
      failedExtractions,
      activeTargets,
      sources,
      sourceCounts,
      settings,
      todaySpendAgg,
    ] = await Promise.all([
      Item.countDocuments({ createdAt: { $gte: since7d } }),
      PainRecord.countDocuments({
        createdAt: { $gte: since7d },
        isLatest: true,
        legacy: { $ne: true },
      }),
      Cluster.countDocuments(),
      Item.countDocuments({ status: 'queued_for_extraction' }),
      Item.countDocuments({ status: 'filtered_out' }),
      Item.countDocuments({
        $or: [
          { status: 'extraction_failed' },
          { extractionStatus: { $in: ['failed_retryable', 'failed_permanent'] } },
        ],
      }),
      WatchTarget.countDocuments({ enabled: true }),
      Source.find().sort({ name: 1 }).lean(),
      Item.aggregate<{ _id: string; count: number }>([
        { $match: { createdAt: { $gte: since7d } } },
        { $group: { _id: '$source', count: { $sum: 1 } } },
      ]),
      Settings.findOne({ singletonKey: 'global' }).lean(),
      LlmUsage.aggregate<{ total: number }>([
        { $match: { date: todayDate } },
        { $group: { _id: null, total: { $sum: '$estimatedCost' } } },
      ]),
    ]);

    const countMap = new Map(sourceCounts.map((c) => [c._id, c.count]));
    res.json({
      itemsLast7d,
      newPainPoints7d,
      activeClusters,
      queuedForExtraction,
      filteredOut,
      failedExtractions,
      activeTargets,
      llmSpendTodayUsd: Number((todaySpendAgg[0]?.total ?? 0).toFixed(4)),
      llmDailyBudgetUsd: settings?.budgetCaps?.dailyUsdCap ?? 2.0,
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

dashboardRouter.get('/top-clusters', async (_req, res, next) => {
  try {
    const top = await Cluster.find().sort({ score: -1 }).limit(10).lean();
    res.json({
      clusters: top.map((c) => ({
        id: String(c._id),
        title: c.title,
        score: c.score,
        distinctItems: c.distinctItems,
        distinctSources: c.distinctSources,
      })),
    });
  } catch (err) {
    next(err);
  }
});

dashboardRouter.get('/feed', async (_req, res, next) => {
  try {
    const recent = await PainRecord.find({ isLatest: true, legacy: { $ne: true } })
      .sort({ painIntensity: -1, createdAt: -1 })
      .limit(10)
      .lean();
    const itemIds = Array.from(new Set(recent.map((p) => String(p.itemId))));
    const items = await Item.find({ _id: { $in: itemIds } })
      .select({ source: 1, url: 1, title: 1 })
      .lean();
    const itemMap = new Map(items.map((i) => [String(i._id), i]));

    res.json({
      feed: recent.map((p) => {
        const parent = itemMap.get(String(p.itemId));
        return {
          id: String(p._id),
          itemId: String(p.itemId),
          who: p.whoHasIt || p.authorLabel,
          problem: p.painStatement,
          painLevel: p.painIntensity,
          payingSignal: p.paySignal || 'none',
          evidenceQuote: p.verbatimQuote,
          quoteVerified: p.quoteVerified,
          source: parent?.source ?? 'unknown',
          sourceUrl: parent?.url ?? '#',
          createdAt: p.createdAt.toISOString(),
        };
      }),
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
        manual: 0,
        googlesheets: 0,
      };
      const src = row._id.source as 'hn' | 'stackexchange' | 'manual' | 'googlesheets';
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

async function computeYieldWindow(days: number) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const items = await Item.find({ createdAt: { $gte: since } })
    .select({ _id: 1, source: 1, communityLabel: 1, status: 1, extractionStatus: 1 })
    .lean();

  const itemIds = items.map((i) => i._id);
  const records =
    itemIds.length > 0
      ? await PainRecord.find({
          itemId: { $in: itemIds },
          isLatest: true,
          legacy: { $ne: true },
          notRelevant: { $ne: true },
        })
          .select({ itemId: 1, evidenceVoice: 1, paySignal: 1 })
          .lean()
      : [];

  const recordsByItem = new Map<string, Array<{ evidenceVoice?: string | null; paySignal?: string | null }>>();
  for (const r of records) {
    const k = String(r.itemId);
    const list = recordsByItem.get(k) ?? [];
    list.push(r);
    recordsByItem.set(k, list);
  }

  const buckets = new Map<
    string,
    {
      itemsCollected: number;
      passedFilter: number;
      extracted: number;
      painRecords: number;
      nonBuilderCount: number;
      paySignalCount: number;
    }
  >();

  for (const item of items) {
    const sourceKey =
      item.source === 'stackexchange' && item.communityLabel
        ? `stackexchange:${item.communityLabel}`
        : item.source;
    const b = buckets.get(sourceKey) ?? {
      itemsCollected: 0,
      passedFilter: 0,
      extracted: 0,
      painRecords: 0,
      nonBuilderCount: 0,
      paySignalCount: 0,
    };
    b.itemsCollected += 1;
    if (item.status !== 'filtered_out' && item.status !== 'new') {
      b.passedFilter += 1;
    }
    if (
      item.extractionStatus === 'done_with_records' ||
      item.extractionStatus === 'done_empty'
    ) {
      b.extracted += 1;
    }
    const recs = recordsByItem.get(String(item._id)) ?? [];
    b.painRecords += recs.length;
    for (const r of recs) {
      if (r.evidenceVoice !== 'builder_pitch') b.nonBuilderCount += 1;
      if (r.paySignal && r.paySignal !== 'none') b.paySignalCount += 1;
    }
    buckets.set(sourceKey, b);
  }

  return Array.from(buckets.entries())
    .sort((a, b) => b[1].itemsCollected - a[1].itemsCollected)
    .map(([sourceKey, b]) => ({
      sourceKey,
      itemsCollected: b.itemsCollected,
      passedFilter: b.passedFilter,
      extracted: b.extracted,
      painRecords: b.painRecords,
      nonBuilderShare:
        b.painRecords > 0 ? Math.round((b.nonBuilderCount / b.painRecords) * 100) : 0,
      paySignalShare:
        b.painRecords > 0 ? Math.round((b.paySignalCount / b.painRecords) * 100) : 0,
    }));
}

dashboardRouter.get('/yield', async (_req, res, next) => {
  try {
    const [yield7d, yield30d] = await Promise.all([
      computeYieldWindow(7),
      computeYieldWindow(30),
    ]);
    res.json({ yield7d, yield30d });
  } catch (err) {
    next(err);
  }
});
