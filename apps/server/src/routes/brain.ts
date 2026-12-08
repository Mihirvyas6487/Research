import {
  BrainRun,
  Cluster,
  Item,
  KillLog,
  OpportunityBrief,
  PainRecord,
  Settings,
  SpeculativeConceptRun,
} from '@painradar/db';
import {
  BriefReviewSchema,
  buildProblemScopeMongoFilter,
  CreateFieldEvidenceNoteSchema,
  truncateAtWordBoundary,
} from '@painradar/shared';
import { buildClusterDossier, initBatchPipelineRun, loadPrompt } from '@painradar/worker';
import { Queue } from 'bullmq';
import { Router, type Router as ExpressRouter } from 'express';
import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { getRedis } from '../config/redis.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';

export const brainRouter: ExpressRouter = Router();
brainRouter.use(requireAuth);

function deriveItemKind(title: string): string {
  const lower = title.trim().toLowerCase();
  if (lower.startsWith('show hn')) return 'show_hn';
  if (lower.startsWith('ask hn')) return 'ask_hn';
  if (lower.startsWith('launch hn')) return 'launch_hn';
  return 'other';
}

brainRouter.get('/eligibility', async (_req, res, next) => {
  try {
    const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
    const scopeFilter = buildProblemScopeMongoFilter(settings?.scopeFiltering);
    const clusterIdsWithV2 = await PainRecord.distinct('clusterId', {
      promptVersion: { $in: ['v2.1', 'v2.2'] },
      isLatest: true,
      quoteVerified: true,
      legacy: { $ne: true },
      clusterId: { $ne: null },
      ...scopeFilter,
    });

    const clusters = await Cluster.find({ _id: { $in: clusterIdsWithV2 } })
      .sort({ score: -1 })
      .lean();

    const rows = [];
    let eligibleCount = 0;

    for (const c of clusters) {
      const built = await buildClusterDossier(String(c._id), { skipClusterUpdate: true });
      if (built.eligible) eligibleCount += 1;
      rows.push({
        clusterId: String(c._id),
        clusterTitle: c.title,
        clusterScore: c.score,
        recordCount: built.dossier.recordCount,
        distinctNonBuilderAuthors: built.dossier.distinctNonBuilderAuthors,
        distinctItems: built.dossier.distinctItems,
        eligibility: built.eligible ? 'eligible' : 'insufficient_evidence',
        eligibilityReason: built.eligibilityReason,
      });
    }

    res.json({
      summary: {
        eligibleCount,
        totalCount: rows.length,
      },
      clusters: rows,
    });
  } catch (err) {
    next(err);
  }
});

brainRouter.get('/clusters/:clusterId/dossier', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.clusterId)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid cluster ID');
    }
    const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
    const promptVersion = settings?.promptVersions?.analysis?.trim() || 'v2';
    const prompt = loadPrompt('analysis', promptVersion);
    const built = await buildClusterDossier(req.params.clusterId, { skipClusterUpdate: true });
    const dossierJson = JSON.stringify(built.dossier, null, 2);
    const clipboardText = `SYSTEM PROMPT (analysis.${prompt.version}.md):\n${prompt.content}\n\nCLUSTER DOSSIER:\n${dossierJson}`;

    res.json({
      dossier: built.dossier,
      dossierHash: built.dossierHash,
      eligible: built.eligible,
      eligibilityReason: built.eligibilityReason,
      promptVersion: prompt.version,
      analysisPrompt: prompt.content,
      clipboardText,
    });
  } catch (err) {
    next(err);
  }
});

brainRouter.post('/run', async (req, res, next) => {
  try {
    const env = getEnv();
    const redis = getRedis(env.REDIS_URL);
    const brainQueue = new Queue('brain', { connection: redis });

    const clusterId = typeof req.body?.clusterId === 'string' ? req.body.clusterId : undefined;
    const force = Boolean(req.body?.force);
    const dryRun = Boolean(req.body?.dryRun);

    if (clusterId) {
      if (!mongoose.isValidObjectId(clusterId)) {
        await brainQueue.close();
        throw new AppError(400, 'INVALID_ID', 'Invalid cluster ID');
      }
      const job = await brainQueue.add(
        'analyze-cluster',
        { clusterId, force, dryRun },
        { jobId: `brain-${dryRun ? 'dry-' : ''}${clusterId}-${Date.now()}` },
      );
      await brainQueue.close();
      res.status(202).json({ queued: 1, dryRun, jobIds: [job.id] });
      return;
    }

    const clusters = await Cluster.find().sort({ score: -1 }).lean();
    const eligibleClusterIds: string[] = [];
    let ineligible = 0;

    for (const c of clusters) {
      const built = await buildClusterDossier(String(c._id));
      if (!built.eligible) {
        ineligible += 1;
        continue;
      }
      eligibleClusterIds.push(String(c._id));
    }

    const pipelineRun =
      eligibleClusterIds.length > 0
        ? await initBatchPipelineRun('brain_run', eligibleClusterIds.length, redis)
        : null;

    const jobIds: string[] = [];
    for (const cid of eligibleClusterIds) {
      const job = await brainQueue.add(
        'analyze-cluster',
        {
          clusterId: cid,
          force,
          ...(pipelineRun ? { pipelineRunId: String(pipelineRun._id) } : {}),
        },
        { jobId: `brain-${cid}-${Date.now()}` },
      );
      if (job.id) jobIds.push(job.id);
    }

    await brainQueue.close();
    res.status(202).json({ queued: jobIds.length, ineligible, jobIds });
  } catch (err) {
    next(err);
  }
});

brainRouter.get('/briefs', async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = {};
    if (req.query.dryRun === 'true') {
      filter.isDryRun = true;
    } else if (req.query.dryRun === 'false') {
      filter.isDryRun = { $ne: true };
    }
    if (typeof req.query.verdict === 'string' && req.query.verdict) {
      filter.verdict = req.query.verdict;
    }
    if (typeof req.query.status === 'string' && req.query.status) {
      filter.status = req.query.status;
    }
    if (typeof req.query.holdType === 'string' && req.query.holdType) {
      filter.holdType = req.query.holdType;
    }

    const briefs = await OpportunityBrief.find(filter).sort({ updatedAt: -1 }).lean();
    const clusterIds = Array.from(new Set(briefs.map((b) => b.clusterId)));
    const clusters = await Cluster.find({ _id: { $in: clusterIds } })
      .select({ _id: 1, title: 1, score: 1 })
      .lean();
    const clusterMap = new Map(clusters.map((c) => [String(c._id), c]));

    res.json({
      briefs: briefs.map((b) => {
        const cl = clusterMap.get(String(b.clusterId));
        const briefTitle =
          b.analysis?.cluster_label?.trim() ||
          (cl?.title ? truncateAtWordBoundary(cl.title, 80) : 'Untitled Cluster');
        return {
          id: String(b._id),
          clusterId: String(b.clusterId),
          briefTitle,
          clusterTitle: cl?.title ?? 'Untitled Cluster',
          clusterScore: cl?.score ?? 0,
          dossierHash: b.dossierHash,
          analysis: b.analysis,
          verdict: b.verdict,
          holdType: b.holdType ?? b.analysis?.hold_type ?? null,
          verdictReason: b.verdictReason,
          downgradedFromProceed: Boolean(b.downgradedFromProceed),
          isDryRun: Boolean(b.isDryRun),
          ineligibilityReason: b.ineligibilityReason ?? null,
          status: b.status,
          conceptsStatus: b.conceptsStatus ?? null,
          evidencePlanStatus: b.evidencePlanStatus ?? null,
          concepts: b.concepts ?? [],
          evidencePlan: b.evidencePlan ?? null,
          evidencePlanWarnings: b.evidencePlanWarnings ?? [],
          evidencePlanError: b.evidencePlanError ?? null,
          phase3CallCount: b.phase3CallCount ?? 0,
          errorCode: b.errorCode ?? null,
          errorMessage: b.errorMessage ?? null,
          attempts: b.attempts ?? 0,
          promptVersions: b.promptVersions,
          model: b.model ?? null,
          createdAt: b.createdAt.toISOString(),
          updatedAt: b.updatedAt.toISOString(),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

brainRouter.get('/briefs/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid brief ID');
    }

    const brief = await OpportunityBrief.findById(req.params.id).lean();
    if (!brief) {
      throw new AppError(404, 'BRIEF_NOT_FOUND', 'Opportunity brief not found');
    }

    const [cluster, storedRecords, speculativeRuns] = await Promise.all([
      Cluster.findById(brief.clusterId).lean(),
      PainRecord.find({
        clusterId: brief.clusterId,
        isLatest: true,
        quoteVerified: true,
        legacy: { $ne: true },
        notRelevant: { $ne: true },
      })
        .sort({ painIntensity: -1, createdAt: -1 })
        .lean(),
      SpeculativeConceptRun.find({ briefId: brief._id })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
    ]);

    const itemIds = Array.from(new Set(storedRecords.map((r) => String(r.itemId))));
    const items = await Item.find({ _id: { $in: itemIds } })
      .select({ _id: 1, title: 1, source: 1, url: 1, isPrivate: 1 })
      .lean();
    const itemMap = new Map(items.map((i) => [String(i._id), i]));

    const briefTitle =
      brief.analysis?.cluster_label?.trim() ||
      (storedRecords[0]?.painStatement
        ? truncateAtWordBoundary(storedRecords[0].painStatement, 80)
        : cluster?.title) ||
      'Untitled Cluster';

    res.json({
      brief: {
        id: String(brief._id),
        clusterId: String(brief.clusterId),
        briefTitle,
        clusterTitle: cluster?.title ?? 'Untitled Cluster',
        clusterScore: cluster?.score ?? 0,
        dossierHash: brief.dossierHash,
        analysis: brief.analysis,
        verdict: brief.verdict,
        holdType: brief.holdType ?? brief.analysis?.hold_type ?? null,
        verdictReason: brief.verdictReason,
        downgradedFromProceed: Boolean(brief.downgradedFromProceed),
        isDryRun: Boolean(brief.isDryRun),
        ineligibilityReason: brief.ineligibilityReason ?? null,
        status: brief.status,
        conceptsStatus: brief.conceptsStatus ?? null,
        evidencePlanStatus: brief.evidencePlanStatus ?? null,
        concepts: brief.concepts ?? [],
        evidencePlan: brief.evidencePlan ?? null,
        evidencePlanWarnings: brief.evidencePlanWarnings ?? [],
        evidencePlanError: brief.evidencePlanError ?? null,
        fieldEvidenceNotes: brief.fieldEvidenceNotes ?? [],
        reviewerNote: brief.reviewerNote ?? null,
        killReason: brief.killReason ?? null,
        phase3CallCount: brief.phase3CallCount ?? 0,
        errorCode: brief.errorCode ?? null,
        errorMessage: brief.errorMessage ?? null,
        attempts: brief.attempts ?? 0,
        promptVersions: brief.promptVersions,
        model: brief.model ?? null,
        rawInput: brief.rawInput ?? null,
        rawOutput: brief.rawOutput ?? null,
        createdAt: brief.createdAt.toISOString(),
        updatedAt: brief.updatedAt.toISOString(),
      },
      storedRecords: storedRecords.map((r) => {
        const parent = itemMap.get(String(r.itemId));
        return {
          id: String(r._id),
          authorLabel: r.authorLabel,
          authorHandle: r.authorHandle,
          evidenceVoice: r.evidenceVoice,
          painStatement: r.painStatement,
          verbatimQuote: r.verbatimQuote,
          painIntensity: r.painIntensity,
          paySignal: r.paySignal,
          solutionStatus: r.solutionStatus,
          solvedBy: r.solvedBy,
          solvedByIsAnnouncedProduct: Boolean(r.solvedByIsAnnouncedProduct),
          source: parent?.source ?? 'unknown',
          itemTitle: parent?.title ?? '',
          itemUrl: parent?.url ?? '#',
        };
      }),
      sourceItems: items.map((i) => ({
        id: String(i._id),
        title: i.title,
        source: i.source,
        url: i.url,
        kind: deriveItemKind(i.title),
      })),
      speculativeRuns: speculativeRuns.map((sr) => ({
        id: String(sr._id),
        briefId: String(sr.briefId),
        clusterId: String(sr.clusterId),
        dossierHash: sr.dossierHash,
        isSpeculative: true as const,
        status: sr.status,
        concepts: sr.concepts ?? [],
        phase3CallCount: sr.phase3CallCount ?? 0,
        errorCode: sr.errorCode ?? null,
        errorMessage: sr.errorMessage ?? null,
        promptVersions: sr.promptVersions,
        model: sr.model ?? null,
        createdAt: sr.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

brainRouter.post('/concepts/dry-run', async (req, res, next) => {
  try {
    const { briefId } = req.body as { briefId?: string };
    if (!briefId || !mongoose.isValidObjectId(briefId)) {
      throw new AppError(400, 'INVALID_ID', 'Valid briefId is required');
    }

    const brief = await OpportunityBrief.findById(briefId).lean();
    if (!brief) {
      throw new AppError(404, 'BRIEF_NOT_FOUND', 'Opportunity brief not found');
    }

    const allowed =
      brief.status === 'hold' || (brief.status === 'dry_run' && brief.verdict === 'hold');
    if (!allowed) {
      throw new AppError(
        400,
        'INVALID_BRIEF_STATUS',
        'Speculative concepts dry-run is only allowed on hold briefs',
      );
    }

    const connection = getRedis(getEnv().REDIS_URL);
    const brainQueue = new Queue('brain', { connection });
    const job = await brainQueue.add('speculative-concepts', {
      clusterId: String(brief.clusterId),
      briefId: String(brief._id),
      jobType: 'speculative_concepts',
    });
    await brainQueue.close();

    res.status(202).json({ jobId: job.id, status: 'queued' });
  } catch (err) {
    next(err);
  }
});

brainRouter.patch(
  '/briefs/:id',
  validateBody(BriefReviewSchema),
  async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid brief ID');
      }

      const brief = await OpportunityBrief.findById(req.params.id);
      if (!brief) {
        throw new AppError(404, 'BRIEF_NOT_FOUND', 'Opportunity brief not found');
      }
      if (brief.isDryRun) {
        throw new AppError(400, 'DRY_RUN_READONLY', 'Dry-run briefs cannot be reviewed or killed');
      }

      const { status, reviewerNote, tags } = req.body as {
        status: 'shortlisted' | 'interviewing' | 'rejected' | 'killed';
        reviewerNote?: string;
        tags?: string[];
      };

      if ((status === 'rejected' || status === 'killed') && !reviewerNote?.trim()) {
        throw new AppError(
          400,
          'REVIEWER_NOTE_REQUIRED',
          `A reviewerNote is required when marking a brief as ${status}`,
        );
      }

      brief.status = status;
      if (reviewerNote !== undefined) {
        brief.reviewerNote = reviewerNote.trim() || null;
      }

      if (status === 'killed') {
        const reason = reviewerNote!.trim();
        brief.killReason = reason;
        const cluster = await Cluster.findById(brief.clusterId).select({ title: 1 }).lean();
        await KillLog.create({
          briefId: brief._id,
          clusterId: brief.clusterId,
          conceptOneLiner:
            brief.analysis?.problem_as_job_to_be_done ||
            brief.analysis?.cluster_label ||
            cluster?.title ||
            'Killed brief',
          reason,
          tags: tags ?? [],
          origin: 'human_kill',
          superseded: false,
        });
      }

      await brief.save();
      res.json({
        brief: {
          id: String(brief._id),
          status: brief.status,
          reviewerNote: brief.reviewerNote ?? null,
          killReason: brief.killReason ?? null,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

brainRouter.post(
  '/briefs/:id/evidence-notes',
  validateBody(CreateFieldEvidenceNoteSchema),
  async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw new AppError(400, 'INVALID_ID', 'Invalid brief ID');
      }
      const brief = await OpportunityBrief.findById(req.params.id);
      if (!brief) {
        throw new AppError(404, 'BRIEF_NOT_FOUND', 'Opportunity brief not found');
      }

      const body = req.body as {
        date: string;
        type: 'reddit' | 'upwork' | 'survey' | 'interview' | 'other';
        summary: string;
        responsesCount?: number;
        paidCount?: number;
      };

      const note = {
        id: new mongoose.Types.ObjectId().toString(),
        date: body.date,
        type: body.type,
        summary: body.summary,
        responsesCount: body.responsesCount ?? null,
        paidCount: body.paidCount ?? null,
        createdAt: new Date().toISOString(),
      };

      brief.fieldEvidenceNotes = [...(brief.fieldEvidenceNotes ?? []), note];
      brief.markModified('fieldEvidenceNotes');
      await brief.save();

      res.status(201).json({ note, fieldEvidenceNotes: brief.fieldEvidenceNotes });
    } catch (err) {
      next(err);
    }
  },
);

brainRouter.get('/kill-log', async (req, res, next) => {
  try {
    const filter: Record<string, unknown> = {};
    if (req.query.origin === 'human_kill' || req.query.origin === 'auto_drop') {
      filter.origin = req.query.origin;
    }

    const entries = await KillLog.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    res.json({
      killLog: entries.map((e) => ({
        id: String(e._id),
        briefId: String(e.briefId),
        briefUrl: `/brain/${String(e.briefId)}`,
        clusterId: String(e.clusterId),
        conceptOneLiner: e.conceptOneLiner,
        reason: e.reason,
        tags: e.tags,
        origin: e.origin ?? 'human_kill',
        superseded: Boolean(e.superseded),
        supersededAt: e.supersededAt ? e.supersededAt.toISOString() : null,
        createdAt: e.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

brainRouter.get('/runs', async (_req, res, next) => {
  try {
    const runs = await BrainRun.find().sort({ createdAt: -1 }).limit(50).lean();
    res.json({
      runs: runs.map((r) => ({
        id: String(r._id),
        type: r.type,
        clusterId: String(r.clusterId),
        promptVersion: r.promptVersion,
        model: r.model,
        inputHash: r.inputHash,
        dossierHash: r.dossierHash,
        status: r.status,
        tokensIn: r.tokensIn,
        tokensOut: r.tokensOut,
        errorCode: r.errorCode,
        error: r.error,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});
