import {
  Cluster,
  Item,
  OpportunityBrief,
  PainRecord,
  ProblemLogEntry,
  SavedSearch,
} from '@painradar/db';
import { CreateSavedSearchSchema } from '@painradar/shared';
import { Router, type Router as ExpressRouter } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';

export const searchRouter: ExpressRouter = Router();
searchRouter.use(requireAuth);

export const savedSearchesRouter: ExpressRouter = Router();
savedSearchesRouter.use(requireAuth);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

searchRouter.get('/', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({
        items: [],
        painRecords: [],
        clusters: [],
        briefs: [],
        logEntries: [],
        painPoints: [],
      });
      return;
    }

    const regex = new RegExp(escapeRegex(q), 'i');

    const [items, painRecords, clusters, briefs, logEntries] = await Promise.all([
      Item.find({ $or: [{ title: regex }, { body: regex }] })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
      PainRecord.find({
        isLatest: true,
        legacy: { $ne: true },
        $or: [{ painStatement: regex }, { verbatimQuote: regex }, { whoHasIt: regex }],
      })
        .sort({ painIntensity: -1, createdAt: -1 })
        .limit(8)
        .lean(),
      Cluster.find({ $or: [{ title: regex }, { summary: regex }] })
        .sort({ score: -1 })
        .limit(8)
        .lean(),
      OpportunityBrief.find({
        $or: [
          { 'analysis.cluster_label': regex },
          { 'analysis.problem_as_job_to_be_done': regex },
          { verdictReason: regex },
        ],
      })
        .sort({ updatedAt: -1 })
        .limit(8)
        .lean(),
      ProblemLogEntry.find({ $or: [{ title: regex }, { problem: regex }] })
        .sort({ updatedAt: -1 })
        .limit(8)
        .lean(),
    ]);

    res.json({
      items: items.map((i) => ({
        id: String(i._id),
        title: i.title,
        source: i.source,
        url: i.url,
        signalScore: i.signalScore,
      })),
      painRecords: painRecords.map((r) => ({
        id: String(r._id),
        itemId: String(r.itemId),
        painStatement: r.painStatement,
        verbatimQuote: r.verbatimQuote,
        painIntensity: r.painIntensity,
        evidenceVoice: r.evidenceVoice,
      })),
      clusters: clusters.map((c) => ({
        id: String(c._id),
        title: c.title,
        score: c.score,
        memberCount: c.memberIds.length,
      })),
      briefs: briefs.map((b) => ({
        id: String(b._id),
        title: b.analysis?.cluster_label || b.verdictReason || 'Opportunity Brief',
        verdict: b.verdict,
        status: b.status,
      })),
      logEntries: logEntries.map((l) => ({
        id: String(l._id),
        title: l.title,
        status: l.status,
        totalScore: l.totalScore,
      })),
      painPoints: [],
    });
  } catch (err) {
    next(err);
  }
});

savedSearchesRouter.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const docs = await SavedSearch.find({ userId: req.user!.id })
      .sort({ createdAt: -1 })
      .lean();
    res.json({
      savedSearches: docs.map((s) => ({
        id: String(s._id),
        name: s.name,
        query: s.query,
        filters: s.filters,
        notify: s.notify,
        createdAt: s.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

savedSearchesRouter.post(
  '/',
  validateBody(CreateSavedSearchSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const created = await SavedSearch.create({
        ...(req.body as Record<string, unknown>),
        userId: req.user!.id,
      });
      res.status(201).json({
        savedSearch: {
          id: String(created._id),
          name: created.name,
          query: created.query,
          filters: created.filters,
          notify: created.notify,
          createdAt: created.createdAt.toISOString(),
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

savedSearchesRouter.delete('/:id', async (req: AuthenticatedRequest, res, next) => {
  try {
    const deleted = await SavedSearch.findOneAndDelete({
      _id: req.params.id,
      userId: req.user!.id,
    }).lean();
    if (!deleted) {
      throw new AppError(404, 'SAVED_SEARCH_NOT_FOUND', 'Saved search not found');
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
