import crypto from 'node:crypto';
import { AuditLog, ExtractionTrace, Item, PainPoint, PainRecord } from '@painradar/db';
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
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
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
  authorHandle?: string | null;
  isPrivate?: boolean;
  topComments: Array<{ text: string; score: number; authorHandle?: string | null }>;
  score: number;
  commentCount: number;
  createdAtSource: Date;
  fetchedAt: Date;
  communityLabel: string;
  contentHash: string;
  license?: string;
  status: string;
  extractionStatus?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  attempts?: number;
  lastAttemptAt?: Date | null;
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
    authorHandle: doc.authorHandle ?? null,
    isPrivate: Boolean(doc.isPrivate),
    topComments: doc.topComments,
    score: doc.score,
    commentCount: doc.commentCount,
    createdAtSource: doc.createdAtSource.toISOString(),
    fetchedAt: doc.fetchedAt.toISOString(),
    communityLabel: doc.communityLabel,
    contentHash: doc.contentHash,
    license: doc.license,
    status: doc.status,
    extractionStatus: doc.extractionStatus ?? null,
    errorCode: doc.errorCode ?? null,
    errorMessage: doc.errorMessage ?? null,
    attempts: doc.attempts ?? 0,
    lastAttemptAt: doc.lastAttemptAt ? doc.lastAttemptAt.toISOString() : null,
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
    if (query.needsReview) {
      const reviewItemIds = await PainRecord.distinct('itemId', {
        isLatest: true,
        quoteVerified: false,
        legacy: { $ne: true },
      });
      filter._id = {
        ...(typeof filter._id === 'object' && filter._id !== null ? filter._id : {}),
        $in: reviewItemIds,
      };
    }
    if (query.failedOnly) {
      filter.$or = [
        { status: 'extraction_failed' },
        { extractionStatus: { $in: ['failed_retryable', 'failed_permanent'] } },
      ];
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
        isPrivate: body.isPrivate ?? true,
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

itemsRouter.post('/refilter', async (req: AuthenticatedRequest, res, next) => {
  try {
    const sourceRaw = typeof req.body?.source === 'string' ? req.body.source.trim() : '';
    const filter: Record<string, unknown> = { status: 'filtered_out' };
    if (sourceRaw) {
      filter.source = sourceRaw;
    }

    const items = await Item.find(filter).select({ _id: 1 }).lean();
    if (items.length === 0) {
      res.status(202).json({ queued: 0, status: 'queued' });
      return;
    }

    const connection = getRedis(getEnv().REDIS_URL);
    const filterQueue = new Queue('filter', { connection });
    const ts = Date.now();
    for (const item of items) {
      const id = String(item._id);
      await filterQueue.add('filter-item', { itemId: id }, { jobId: `refilter-${id}-${ts}` });
    }
    await filterQueue.close();

    await AuditLog.create({
      event: 'items.refilter',
      userId: req.user?.id,
      metadata: { source: sourceRaw || 'all', queued: items.length },
    });

    res.status(202).json({ queued: items.length, status: 'queued' });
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
    const [painPoints, painRecords, latestTrace] = await Promise.all([
      PainPoint.find({ itemId: item._id }).lean(),
      PainRecord.find({ itemId: item._id }).sort({ generation: -1, createdAt: 1 }).lean(),
      item.isPrivate
        ? Promise.resolve(null)
        : ExtractionTrace.findOne({ itemId: item._id }).sort({ generation: -1, createdAt: -1 }).lean(),
    ]);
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
      painRecords: painRecords.map((r) => ({
        id: String(r._id),
        itemId: String(r.itemId),
        clusterId: r.clusterId ? String(r.clusterId) : null,
        authorLabel: r.authorLabel,
        authorHandle: r.authorHandle,
        authorKey: r.authorKey,
        postType: r.postType,
        evidenceVoice: r.evidenceVoice,
        painStatement: r.painStatement,
        verbatimQuote: r.verbatimQuote,
        quoteVerified: r.quoteVerified,
        quoteFragmented: Boolean(r.quoteFragmented),
        payDowngraded: Boolean(r.payDowngraded),
        whoHasIt: r.whoHasIt,
        affectedPopulation: r.affectedPopulation ?? null,
        problemScope: r.problemScope ?? null,
        currentWorkaround: r.currentWorkaround,
        tools: r.tools,
        solutionStatus: r.solutionStatus,
        solvedBy: r.solvedBy,
        paySignal: r.paySignal,
        payEvidence: r.payEvidence,
        frequencySignal: r.frequencySignal,
        painIntensity: r.painIntensity,
        confidence: r.confidence,
        reason: r.reason,
        generation: r.generation,
        isLatest: r.isLatest,
        legacy: r.legacy,
        promptVersion: r.promptVersion,
        model: r.model,
        createdAt: r.createdAt.toISOString(),
      })),
      latestTrace: latestTrace
        ? {
            generation: latestTrace.generation,
            model: latestTrace.model,
            promptVersion: latestTrace.promptVersion,
            rawInput: latestTrace.rawInput,
            rawOutput: latestTrace.rawOutput,
            cached: latestTrace.cached,
            createdAt: latestTrace.createdAt.toISOString(),
          }
        : null,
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
      { itemId: String(item._id), force: true },
      { jobId: `reextract-${String(item._id)}-${Date.now()}`, attempts: 2 },
    );
    await extractQueue.close();

    res.status(202).json({ jobId: job.id, status: 'queued_for_extraction' });
  } catch (err) {
    next(err);
  }
});
