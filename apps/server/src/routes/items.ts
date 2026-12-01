import { Item } from '@painradar/db';
import { ItemsQuerySchema } from '@painradar/shared';
import { Router, type Router as ExpressRouter } from 'express';
import mongoose from 'mongoose';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../utils/errors.js';

export const itemsRouter: ExpressRouter = Router();
itemsRouter.use(requireAuth);

function toItemDto(doc: {
  _id: unknown;
  source: string;
  externalId: string;
  url: string;
  title: string;
  body: string;
  topComments: Array<{ text: string; score: number }>;
  score: number;
  commentCount: number;
  createdAtSource: Date;
  fetchedAt: Date;
  communityLabel: string;
  contentHash: string;
  license?: string;
  status: string;
  signalScore: number;
  signalMatches: string[];
}) {
  return {
    id: String(doc._id),
    source: doc.source,
    externalId: doc.externalId,
    url: doc.url,
    title: doc.title,
    body: doc.body,
    topComments: doc.topComments,
    score: doc.score,
    commentCount: doc.commentCount,
    createdAtSource: doc.createdAtSource.toISOString(),
    fetchedAt: doc.fetchedAt.toISOString(),
    communityLabel: doc.communityLabel,
    contentHash: doc.contentHash,
    license: doc.license,
    status: doc.status,
    signalScore: doc.signalScore,
    signalMatches: doc.signalMatches,
  };
}

itemsRouter.get('/', async (req, res, next) => {
  try {
    const query = ItemsQuerySchema.parse(req.query);
    const filter: Record<string, unknown> = {};

    if (query.source) filter.source = query.source;
    if (query.status) filter.status = query.status;
    if (query.community) filter.communityLabel = query.community;
    if (query.minSignal !== undefined) filter.signalScore = { $gte: query.minSignal };
    if (query.q) {
      filter.$text = { $search: query.q };
    }
    if (query.cursor && mongoose.isValidObjectId(query.cursor)) {
      filter._id = { $lt: new mongoose.Types.ObjectId(query.cursor) };
    }

    const docs = await Item.find(filter)
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      .lean();

    const hasMore = docs.length > query.limit;
    const pageDocs = hasMore ? docs.slice(0, query.limit) : docs;
    const nextCursor = hasMore ? String(pageDocs[pageDocs.length - 1]?._id) : null;

    res.json({
      items: pageDocs.map(toItemDto),
      nextCursor,
    });
  } catch (err) {
    next(err);
  }
});

itemsRouter.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid item ID');
    }
    const item = await Item.findById(req.params.id).lean();
    if (!item) {
      throw new AppError(404, 'ITEM_NOT_FOUND', 'Item not found');
    }
    res.json({ item: toItemDto(item) });
  } catch (err) {
    next(err);
  }
});
