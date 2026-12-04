import { GoldenTestMapping, PainRecord } from '@painradar/db';
import { Queue } from 'bullmq';
import { Router, type Router as ExpressRouter } from 'express';
import { getEnv } from '../config/env.js';
import { getRedis } from '../config/redis.js';
import { requireAuth } from '../middleware/auth.js';
import { findMatchedItemForMapping, seedGoldenSet } from '../scripts/goldenSetSeed.js';

export const goldenSetRouter: ExpressRouter = Router();
goldenSetRouter.use(requireAuth);

function evaluateCase(
  caseId: string,
  mapping: {
    expectedMinRecords: number;
    expectedMaxRecords: number;
    expectedPostType: string[];
    expectedEvidenceVoice: string[];
    expectedPaySignal: string[];
    expectedQuoteVerified: boolean;
  },
  records: Array<{
    postType: string | null;
    evidenceVoice: string | null;
    paySignal: string | null;
    solvedBy: string | null;
    solutionStatus: string | null;
    frequencySignal: string | null;
    painIntensity: number;
    quoteVerified: boolean;
    clusterId?: unknown;
  }>,
  itemStatus: string,
): { passed: boolean | null; details: string } {
  if (itemStatus !== 'extracted') {
    return {
      passed: null,
      details: `Item status is "${itemStatus}" — run extraction to evaluate.`,
    };
  }

  if (records.length < mapping.expectedMinRecords || records.length > mapping.expectedMaxRecords) {
    return {
      passed: false,
      details: `Expected ${mapping.expectedMinRecords}-${mapping.expectedMaxRecords} records, got ${records.length}.`,
    };
  }

  if (mapping.expectedMaxRecords === 0 && records.length === 0) {
    return { passed: true, details: 'Correctly returned 0 pain records.' };
  }

  if (mapping.expectedQuoteVerified && records.some((r) => !r.quoteVerified)) {
    return {
      passed: false,
      details: 'One or more records failed quoteVerified against decoded text.',
    };
  }

  if (caseId === 'test-1') {
    const ok = records.some(
      (r) =>
        r.solutionStatus === 'solved_by_existing_product' &&
        (r.solvedBy ?? '').toLowerCase().includes('cloudflare'),
    );
    return {
      passed: ok,
      details: ok
        ? 'Detected solved_by_existing_product with solvedBy naming Cloudflare.'
        : 'Missing solved_by_existing_product with solvedBy naming Cloudflare.',
    };
  }

  if (caseId === 'test-2') {
    const ok =
      records.some((r) => r.evidenceVoice === 'builder_pitch') &&
      records.every((r) => r.paySignal !== 'pays_to_solve_this');
    return {
      passed: ok,
      details: ok
        ? 'Detected builder_pitch without pays_to_solve_this.'
        : 'Expected builder_pitch and pay_signal != pays_to_solve_this.',
    };
  }

  if (caseId === 'test-3') {
    const ok = records.some((r) => r.paySignal === 'pays_for_category_only');
    return {
      passed: ok,
      details: ok
        ? 'Detected pays_for_category_only.'
        : 'Expected pay_signal === pays_for_category_only.',
    };
  }

  if (caseId === 'test-4') {
    const ok =
      records.length >= 2 && records.every((r) => r.paySignal !== 'pays_to_solve_this');
    return {
      passed: ok,
      details: ok
        ? `Extracted ${records.length} separate records without false pays_to_solve_this.`
        : `Got ${records.length} records or invalid pays_to_solve_this.`,
    };
  }

  if (caseId === 'test-6') {
    const ok = records.some(
      (r) => r.frequencySignal === 'daily' && r.painIntensity >= 4 && r.quoteVerified,
    );
    return {
      passed: ok,
      details: ok
        ? 'Matched frequency=daily, intensity >= 4, and verified quote.'
        : 'Expected frequency=daily, pain_intensity >= 4, quoteVerified=true.',
    };
  }

  return {
    passed: true,
    details: `${records.length} record(s) verified.`,
  };
}

goldenSetRouter.get('/', async (_req, res, next) => {
  try {
    let mappings = await GoldenTestMapping.find().sort({ caseId: 1 }).lean();
    if (mappings.length === 0) {
      await seedGoldenSet();
      mappings = await GoldenTestMapping.find().sort({ caseId: 1 }).lean();
    }

    const cases = await Promise.all(
      mappings.map(async (m, idx) => {
        const matchedItem = await findMatchedItemForMapping({
          itemId: m.itemId,
          matchExternalId: m.matchExternalId,
          matchUrl: m.matchUrl,
          matchTitleSubstring: m.matchTitleSubstring,
        });

        const records = matchedItem
          ? await PainRecord.find({
              itemId: matchedItem._id,
              isLatest: true,
              legacy: { $ne: true },
            })
              .sort({ createdAt: 1 })
              .lean()
          : [];

        const evaluation = matchedItem
          ? evaluateCase(m.caseId, m, records, matchedItem.status)
          : {
              passed: null,
              details: `Unmatched: no item found for externalId="${m.matchExternalId ?? ''}", url="${m.matchUrl ?? ''}", title="${m.matchTitleSubstring ?? ''}".`,
            };

        return {
          caseId: m.caseId,
          testNumber: idx + 1,
          name: m.name,
          expectedSummary: m.description,
          notes: m.notes,
          matchTitleSubstring: m.matchTitleSubstring ?? null,
          matchedItem: matchedItem
            ? {
                id: String(matchedItem._id),
                title: matchedItem.title,
                source: matchedItem.source,
                externalId: matchedItem.externalId,
                url: matchedItem.url,
                status: matchedItem.status,
              }
            : null,
          records: records.map((r) => ({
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
            whoHasIt: r.whoHasIt,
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
          passed: evaluation.passed,
          details: evaluation.details,
        };
      }),
    );

    res.json({ cases });
  } catch (err) {
    next(err);
  }
});

goldenSetRouter.post('/run', async (req, res, next) => {
  try {
    const env = getEnv();
    const redis = getRedis(env.REDIS_URL);
    const extractQueue = new Queue('extract', { connection: redis });

    const caseId = typeof req.body?.caseId === 'string' ? req.body.caseId : undefined;
    const mappings = await GoldenTestMapping.find(caseId ? { caseId } : {})
      .sort({ caseId: 1 })
      .lean();

    let queued = 0;
    const unmatched: string[] = [];

    for (const m of mappings) {
      const matchedItem = await findMatchedItemForMapping({
        itemId: m.itemId,
        matchExternalId: m.matchExternalId,
        matchUrl: m.matchUrl,
        matchTitleSubstring: m.matchTitleSubstring,
      });
      if (!matchedItem) {
        unmatched.push(m.caseId);
        continue;
      }

      await extractQueue.add(
        'extract-golden',
        { itemId: String(matchedItem._id), force: true },
        { jobId: `golden-${m.caseId}-${Date.now()}` },
      );
      queued += 1;
    }

    await extractQueue.close();
    res.json({ queued, unmatched });
  } catch (err) {
    next(err);
  }
});
