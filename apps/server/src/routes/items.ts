import crypto from 'node:crypto';
import { Item, PainPoint } from '@painradar/db';
import {
  ItemsQuerySchema,
  ManualImportRequestSchema,
  parseCsv,
  type ManualImportRequest,
} from '@painradar/shared';
import { Queue } from 'bullmq';
import { Router, type Router as ExpressRouter } from 'express';
import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { getRedis } from '../config/redis.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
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

function hashText(title: string, body: string): string {
  const normalized = `${title}\n${body}`.toLowerCase().replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

itemsRouter.post('/import', validateBody(ManualImportRequestSchema), async (req, res, next) => {
  try {
    const body = req.body as ManualImportRequest;
    const now = new Date();
    const candidates: Array<{
      title: string;
      text: string;
      url: string;
      sourceLabel: string;
      date: Date;
    }> = [];

    if (body.mode === 'paste') {
      const parsedDate = body.date ? new Date(body.date) : now;
      candidates.push({
        title: body.title?.trim() || body.text.slice(0, 80),
        text: body.text.trim(),
        url: body.url?.trim() || 'https://painradar.local/manual',
        sourceLabel: body.sourceLabel?.trim() || 'manual',
        date: Number.isNaN(parsedDate.getTime()) ? now : parsedDate,
      });
    } else {
      const { rows } = parseCsv(body.csvText);
      for (const row of rows) {
        const text = (row.text || row.body || '').trim();
        const title = (row.title || text.slice(0, 80)).trim();
        if (!title && !text) continue;
        const parsedDate = row.date ? new Date(row.date) : now;
        candidates.push({
          title,
          text,
          url: row.url?.trim() || 'https://painradar.local/manual',
          sourceLabel: row.source_label?.trim() || 'manual_csv',
          date: Number.isNaN(parsedDate.getTime()) ? now : parsedDate,
        });
      }
    }

    let createdCount = 0;
    let skippedCount = 0;
    const connection = getRedis(getEnv().REDIS_URL);
    const filterQueue = new Queue('filter', { connection });

    for (const c of candidates) {
      const contentHash = hashText(c.title, c.text);
      const externalId = `manual-${contentHash.slice(0, 20)}`;
      const existing = await Item.findOne({ source: 'manual', externalId }).lean();
      if (existing) {
        skippedCount += 1;
        continue;
      }

      const created = await Item.create({
        source: 'manual',
        externalId,
        url: c.url,
        title: c.title,
        body: c.text,
        topComments: [],
        score: 0,
        commentCount: 0,
        createdAtSource: c.date,
        fetchedAt: now,
        communityLabel: c.sourceLabel,
        contentHash,
        status: 'new',
      });
      createdCount += 1;
      await filterQueue.add(
        'filter-item',
        { itemId: String(created._id) },
        { jobId: `filter-${String(created._id)}` },
      );
    }

    await filterQueue.close();
    res.status(201).json({
      totalParsed: candidates.length,
      createdCount,
      skippedCount,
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
    const painPoints = await PainPoint.find({ itemId: item._id }).lean();
    res.json({
      item: toItemDto(item),
      painPoints: painPoints.map((p) => ({
        id: String(p._id),
        who: p.who,
        problem: p.problem,
        workaround: p.workaround,
        toolsMentioned: p.toolsMentioned,
        painLevel: p.painLevel,
        payingSignal: p.payingSignal,
        evidenceQuote: p.evidenceQuote,
        confidence: p.confidence,
      })),
    });
  } catch (err) {
    next(err);
  }
});

itemsRouter.post('/:id/reextract', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid item ID');
    }
    const item = await Item.findById(req.params.id);
    if (!item) {
      throw new AppError(404, 'ITEM_NOT_FOUND', 'Item not found');
    }
    item.status = 'queued_for_extraction';
    await item.save();

    const connection = getRedis(getEnv().REDIS_URL);
    const extractQueue = new Queue('extract', { connection });
    const job = await extractQueue.add(
      'extract-item',
      { itemId: String(item._id) },
      { attempts: 2 },
    );
    await extractQueue.close();

    res.status(202).json({ jobId: job.id, status: 'queued_for_extraction' });
  } catch (err) {
    next(err);
  }
});
