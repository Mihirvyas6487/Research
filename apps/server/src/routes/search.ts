import { Item, PainPoint, ProblemLogEntry, SavedSearch } from '@painradar/db';
import { CreateSavedSearchSchema } from '@painradar/shared';
import { Router, type Router as ExpressRouter } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';

export const searchRouter: ExpressRouter = Router();
searchRouter.use(requireAuth);

export const savedSearchesRouter: ExpressRouter = Router();
savedSearchesRouter.use(requireAuth);

searchRouter.get('/', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({ items: [], painPoints: [], logEntries: [] });
      return;
    }

    const [items, painPoints, logEntries] = await Promise.all([
      Item.find({ $text: { $search: q } }).limit(20).lean(),
      PainPoint.find({ $text: { $search: q } }).limit(20).lean(),
      ProblemLogEntry.find({ $text: { $search: q } }).limit(20).lean(),
    ]);

    res.json({
      items: items.map((i) => ({
        id: String(i._id),
        title: i.title,
        source: i.source,
        url: i.url,
        signalScore: i.signalScore,
      })),
      painPoints: painPoints.map((p) => ({
        id: String(p._id),
        who: p.who,
        problem: p.problem,
        painLevel: p.painLevel,
        evidenceQuote: p.evidenceQuote,
      })),
      logEntries: logEntries.map((l) => ({
        id: String(l._id),
        title: l.title,
        status: l.status,
        totalScore: l.totalScore,
      })),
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

savedSearchesRouter.post('/', validateBody(CreateSavedSearchSchema), async (req: AuthenticatedRequest, res, next) => {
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
});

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
