import { ProblemLogEntry, User } from '@painradar/db';
import {
  AddInterviewSchema,
  AddLogNoteSchema,
  CreateProblemLogSchema,
  ProblemLogScoresSchema,
  UpdateProblemLogSchema,
  computeProblemLogTotalScore,
  type ProblemLogScores,
} from '@painradar/shared';
import { Router, type Router as ExpressRouter } from 'express';
import mongoose from 'mongoose';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';

export const problemLogRouter: ExpressRouter = Router();
problemLogRouter.use(requireAuth);

function toDto(doc: {
  _id: unknown;
  title: string;
  who: string;
  problem: string;
  currentWorkaround: string;
  toolsMentioned: string[];
  frequency: string;
  pain: number;
  willingnessToPay: string;
  linkedEvidence: Array<{ itemId?: unknown; url: string; quote: string }>;
  status: string;
  scores: ProblemLogScores;
  totalScore: number;
  linkedClusterIds: unknown[];
  linkedPainPointIds: unknown[];
  tags: string[];
  ownerId: unknown;
  notes: Array<{ authorId: unknown; authorName: string; text: string; createdAt: Date }>;
  interviews: Array<{
    contactName?: string;
    date: string;
    notes: string;
    signalStrength: 'low' | 'medium' | 'high';
  }>;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: String(doc._id),
    title: doc.title,
    who: doc.who,
    problem: doc.problem,
    currentWorkaround: doc.currentWorkaround,
    toolsMentioned: doc.toolsMentioned,
    frequency: doc.frequency,
    pain: doc.pain,
    willingnessToPay: doc.willingnessToPay,
    linkedEvidence: doc.linkedEvidence.map((e) => ({
      itemId: e.itemId ? String(e.itemId) : undefined,
      url: e.url,
      quote: e.quote,
    })),
    status: doc.status,
    scores: doc.scores,
    totalScore: doc.totalScore,
    linkedClusterIds: doc.linkedClusterIds.map(String),
    linkedPainPointIds: doc.linkedPainPointIds.map(String),
    tags: doc.tags,
    ownerId: String(doc.ownerId),
    notes: doc.notes.map((n) => ({
      authorId: String(n.authorId),
      authorName: n.authorName,
      text: n.text,
      createdAt: n.createdAt.toISOString(),
    })),
    interviews: doc.interviews,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

problemLogRouter.get('/', async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = {};
    if (typeof req.query.status === 'string' && req.query.status) {
      filter.status = req.query.status;
    }
    const entries = await ProblemLogEntry.find(filter)
      .sort({ totalScore: -1, updatedAt: -1 })
      .lean();
    res.json({ entries: entries.map(toDto) });
  } catch (err) {
    next(err);
  }
});

problemLogRouter.post('/', validateBody(CreateProblemLogSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = req.body as Record<string, unknown>;
    const scores = ProblemLogScoresSchema.parse(body.scores ?? {});
    const totalScore = computeProblemLogTotalScore(scores);

    const created = await ProblemLogEntry.create({
      ...body,
      scores,
      totalScore,
      ownerId: req.user!.id,
    });
    res.status(201).json({ entry: toDto(created) });
  } catch (err) {
    next(err);
  }
});

problemLogRouter.get('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid problem log ID');
    }
    const entry = await ProblemLogEntry.findById(req.params.id).lean();
    if (!entry) {
      throw new AppError(404, 'LOG_NOT_FOUND', 'Problem log entry not found');
    }
    res.json({ entry: toDto(entry) });
  } catch (err) {
    next(err);
  }
});

problemLogRouter.patch('/:id', validateBody(UpdateProblemLogSchema), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid problem log ID');
    }
    const body = req.body as Record<string, unknown>;
    const updateData: Record<string, unknown> = { ...body };
    if (body.scores) {
      const scores = ProblemLogScoresSchema.parse(body.scores);
      updateData.scores = scores;
      updateData.totalScore = computeProblemLogTotalScore(scores);
    }
    const updated = await ProblemLogEntry.findByIdAndUpdate(
      req.params.id,
      { $set: updateData },
      { new: true },
    ).lean();
    if (!updated) {
      throw new AppError(404, 'LOG_NOT_FOUND', 'Problem log entry not found');
    }
    res.json({ entry: toDto(updated) });
  } catch (err) {
    next(err);
  }
});

problemLogRouter.delete('/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid problem log ID');
    }
    const deleted = await ProblemLogEntry.findByIdAndDelete(req.params.id).lean();
    if (!deleted) {
      throw new AppError(404, 'LOG_NOT_FOUND', 'Problem log entry not found');
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

problemLogRouter.post('/:id/notes', validateBody(AddLogNoteSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = await User.findById(req.user?.id).select({ name: 1 }).lean();
    const { text } = req.body as { text: string };
    const updated = await ProblemLogEntry.findByIdAndUpdate(
      req.params.id,
      {
        $push: {
          notes: {
            authorId: req.user!.id,
            authorName: user?.name ?? 'Founder',
            text,
            createdAt: new Date(),
          },
        },
      },
      { new: true },
    ).lean();
    if (!updated) {
      throw new AppError(404, 'LOG_NOT_FOUND', 'Problem log entry not found');
    }
    res.status(201).json({ entry: toDto(updated) });
  } catch (err) {
    next(err);
  }
});

problemLogRouter.post('/:id/interviews', validateBody(AddInterviewSchema), async (req, res, next) => {
  try {
    const updated = await ProblemLogEntry.findByIdAndUpdate(
      req.params.id,
      { $push: { interviews: req.body } },
      { new: true },
    ).lean();
    if (!updated) {
      throw new AppError(404, 'LOG_NOT_FOUND', 'Problem log entry not found');
    }
    res.status(201).json({ entry: toDto(updated) });
  } catch (err) {
    next(err);
  }
});
