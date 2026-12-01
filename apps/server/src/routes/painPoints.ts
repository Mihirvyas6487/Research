import { Item, PainPoint } from '@painradar/db';
import { PainPointsQuerySchema, UpdatePainPointSchema } from '@painradar/shared';
import { Router, type Router as ExpressRouter } from 'express';
import mongoose from 'mongoose';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';

export const painPointsRouter: ExpressRouter = Router();
painPointsRouter.use(requireAuth);

painPointsRouter.get('/', async (req, res, next) => {
  try {
    const query = PainPointsQuerySchema.parse(req.query);
    const filter: Record<string, unknown> = {};

    if (query.minPain !== undefined) filter.painLevel = { $gte: query.minPain };
    if (query.payingSignal) filter.payingSignal = query.payingSignal;
    if (query.q) filter.$text = { $search: query.q };
    if (query.cursor && mongoose.isValidObjectId(query.cursor)) {
      filter._id = { $lt: new mongoose.Types.ObjectId(query.cursor) };
    }

    const docs = await PainPoint.find(filter)
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      .lean();

    const hasMore = docs.length > query.limit;
    const pageDocs = hasMore ? docs.slice(0, query.limit) : docs;
    const nextCursor = hasMore ? String(pageDocs[pageDocs.length - 1]?._id) : null;

    const itemIds = Array.from(new Set(pageDocs.map((p) => String(p.itemId))));
    const items = await Item.find({ _id: { $in: itemIds } })
      .select({ source: 1, url: 1 })
      .lean();
    const itemMap = new Map(items.map((i) => [String(i._id), i]));

    res.json({
      painPoints: pageDocs.map((p) => {
        const parent = itemMap.get(String(p.itemId));
        return {
          id: String(p._id),
          itemId: String(p.itemId),
          clusterId: p.clusterId ? String(p.clusterId) : null,
          who: p.who,
          problem: p.problem,
          workaround: p.workaround,
          toolsMentioned: p.toolsMentioned,
          painLevel: p.painLevel,
          payingSignal: p.payingSignal,
          evidenceQuote: p.evidenceQuote,
          model: p.model,
          promptVersion: p.promptVersion,
          confidence: p.confidence,
          source: parent?.source,
          sourceUrl: parent?.url,
          createdAt: p.createdAt.toISOString(),
        };
      }),
      nextCursor,
    });
  } catch (err) {
    next(err);
  }
});

painPointsRouter.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid pain point ID');
    }
    const p = await PainPoint.findById(req.params.id).lean();
    if (!p) {
      throw new AppError(404, 'PAIN_POINT_NOT_FOUND', 'Pain point not found');
    }
    const parent = await Item.findById(p.itemId).select({ source: 1, url: 1 }).lean();
    res.json({
      painPoint: {
        id: String(p._id),
        itemId: String(p.itemId),
        clusterId: p.clusterId ? String(p.clusterId) : null,
        who: p.who,
        problem: p.problem,
        workaround: p.workaround,
        toolsMentioned: p.toolsMentioned,
        painLevel: p.painLevel,
        payingSignal: p.payingSignal,
        evidenceQuote: p.evidenceQuote,
        model: p.model,
        promptVersion: p.promptVersion,
        confidence: p.confidence,
        source: parent?.source,
        sourceUrl: parent?.url,
        createdAt: p.createdAt.toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
});

painPointsRouter.patch('/:id', validateBody(UpdatePainPointSchema), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid pain point ID');
    }
    const updated = await PainPoint.findByIdAndUpdate(
      req.params.id,
      { $set: req.body },
      { new: true },
    ).lean();
    if (!updated) {
      throw new AppError(404, 'PAIN_POINT_NOT_FOUND', 'Pain point not found');
    }
    res.json({ painPoint: { id: String(updated._id), ...updated } });
  } catch (err) {
    next(err);
  }
});
