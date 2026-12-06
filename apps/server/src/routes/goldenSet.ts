import path from 'node:path';
import { GoldenTestMapping, Item, PainRecord, Settings } from '@painradar/db';
import { initBatchPipelineRun } from '@painradar/worker';
import { Queue } from 'bullmq';
import { Router, type Router as ExpressRouter } from 'express';
import { getEnv } from '../config/env.js';
import { getRedis } from '../config/redis.js';
import { requireAuth } from '../middleware/auth.js';
import {
  computeCommentMetrics,
  loadCommentLabelsCsv,
  matchAuthorLabelToUnitIndex,
} from '../scripts/compareCommentLabels.js';
import {
  findMatchedItemForMapping,
  GOLDEN_SET_CASES,
  importGoldenSampleItems,
  seedGoldenSet,
} from '../scripts/goldenSetSeed.js';

export const goldenSetRouter: ExpressRouter = Router();
goldenSetRouter.use(requireAuth);

export function evaluateGoldenCase(
  caseId: string,
  mapping: {
    expectedMinRecords: number;
    expectedMaxRecords: number;
    expectedQuoteVerified: boolean;
  },
  records: Array<{
    authorKey: string;
    postType: string | null;
    evidenceVoice: string | null;
    painStatement: string;
    verbatimQuote: string;
    paySignal: string | null;
    solvedBy: string | null;
    solutionStatus: string | null;
    frequencySignal: string | null;
    painIntensity: number;
    quoteVerified: boolean;
    quoteFragmented?: boolean;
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

  if (caseId === 'test-1') {
    const ok = records.some(
      (r) =>
        (r.solutionStatus === 'solved_by_existing_product' ||
          r.solutionStatus === 'partially_solved') &&
        (r.solvedBy ?? '').toLowerCase().includes('cloudflare'),
    );
    return {
      passed: ok,
      details: ok
        ? 'Detected solved_by_existing_product/partially_solved with solvedBy naming Cloudflare.'
        : 'Missing solved_by_existing_product/partially_solved with solvedBy naming Cloudflare.',
    };
  }

  if (caseId === 'test-2') {
    if (records.length === 0) {
      return { passed: true, details: 'Empty array accepted for builder announcement.' };
    }
    const ok = records.every(
      (r) => r.evidenceVoice === 'builder_pitch' && r.paySignal !== 'pays_to_solve_this',
    );
    return {
      passed: ok,
      details: ok
        ? 'All records are builder_pitch without pays_to_solve_this.'
        : 'Expected builder_pitch and pay_signal != pays_to_solve_this.',
    };
  }

  if (caseId === 'test-3') {
    const seenAuthors = new Set<string>();
    let hasDuplicateAuthor = false;
    for (const r of records) {
      if (seenAuthors.has(r.authorKey)) {
        hasDuplicateAuthor = true;
      }
      seenAuthors.add(r.authorKey);
    }
    const validPay = records.every(
      (r) => r.paySignal === 'builder_claim_only' || r.paySignal === 'pays_for_category_only',
    );
    const ok = records.length >= 1 && !hasDuplicateAuthor && validPay;
    return {
      passed: ok,
      details: ok
        ? 'One record per author with builder_claim_only or pays_for_category_only.'
        : `Duplicate author=${hasDuplicateAuthor}, validPay=${validPay}.`,
    };
  }

  if (caseId === 'test-4' || caseId === 'test-4b' || caseId === 'test-4c') {
    const distinctAuthors = new Set(records.map((r) => r.authorKey)).size;
    const noPriceFalsePositive = records.every((r) => r.paySignal !== 'pays_to_solve_this');
    const ok = distinctAuthors >= 2 && noPriceFalsePositive;
    return {
      passed: ok,
      details: ok
        ? `Extracted ${distinctAuthors} distinct authors without false pays_to_solve_this.`
        : `Distinct authors=${distinctAuthors}, noPriceFalsePositive=${noPriceFalsePositive}.`,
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

  if (caseId === 'test-15') {
    const ok = records.every((r) => r.paySignal !== 'pays_to_solve_this');
    return {
      passed: ok,
      details: ok
        ? 'Self-promoting commenter is not labelled pays_to_solve_this.'
        : 'Found pays_to_solve_this on self-promoting commenter.',
    };
  }

  if (caseId === 'test-16') {
    const invalidEllipsis = records.some(
      (r) => /(\.{3,}|…)/.test(r.verbatimQuote) && !(r.quoteFragmented && r.quoteVerified),
    );
    return {
      passed: !invalidEllipsis,
      details: !invalidEllipsis
        ? 'All quotes obey ellipsis/fragment verification guard.'
        : 'Found quote with ellipsis lacking quoteFragmented=true and quoteVerified=true.',
    };
  }

  if (mapping.expectedQuoteVerified && records.some((r) => !r.quoteVerified)) {
    return {
      passed: false,
      details: 'One or more records failed quoteVerified against decoded text.',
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
    if (mappings.length < GOLDEN_SET_CASES.length) {
      await seedGoldenSet();
      mappings = await GoldenTestMapping.find().sort({ caseId: 1 }).lean();
    }

    const seedMap = new Map(GOLDEN_SET_CASES.map((c) => [c.caseId, c]));

    const cases = await Promise.all(
      mappings.map(async (m, idx) => {
        const seedDef = seedMap.get(m.caseId);
        const matchedItem = await findMatchedItemForMapping({
          itemId: m.itemId,
          matchExternalId: m.matchExternalId,
          matchUrl: m.matchUrl,
          matchTitleSubstring: m.matchTitleSubstring,
          requireMinComments: seedDef?.requireMinComments,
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
          ? evaluateGoldenCase(m.caseId, m, records, matchedItem.status)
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
            quoteFragmented: Boolean(r.quoteFragmented),
            payDowngraded: Boolean(r.payDowngraded),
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

    // Aggregate Test 4 rule:
    // If reports/comment-labels.csv exists with labels, require recall >= test4MinRecall and precision >= test4MinPrecision.
    // Otherwise keep fallback: test-4 passes only if test-4, test-4b, and test-4c all pass.
    const t4 = cases.find((c) => c.caseId === 'test-4');
    const t4b = cases.find((c) => c.caseId === 'test-4b');
    const t4c = cases.find((c) => c.caseId === 'test-4c');

    const labelsPath = path.resolve(process.cwd(), '../../reports/comment-labels.csv');
    const commentLabels = loadCommentLabelsCsv(labelsPath).filter(
      (l) => l.humanPain === 'yes' || l.humanPain === 'no',
    );

    if (t4 && commentLabels.length > 0) {
      const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
      const minRecall = settings?.thresholds?.test4MinRecall ?? 0.6;
      const minPrecision = settings?.thresholds?.test4MinPrecision ?? 0.7;
      const activeVersion = settings?.promptVersions?.extraction?.trim() || 'v2.1';

      const threadTitles = Array.from(new Set(commentLabels.map((l) => l.thread)));
      const labelItems = await Item.find({ title: { $in: threadTitles } })
        .select({ _id: 1, title: 1 })
        .lean();
      const titleById = new Map(labelItems.map((i) => [String(i._id), i.title]));
      const labelRecords = await PainRecord.find({
        itemId: { $in: labelItems.map((i) => i._id) },
        promptVersion: activeVersion,
        isLatest: true,
      }).lean();

      const flagged = new Set<string>();
      for (const r of labelRecords) {
        const title = titleById.get(String(r.itemId));
        const idx = matchAuthorLabelToUnitIndex(r.authorLabel);
        if (title && idx !== null) flagged.add(`${title}::${idx}`);
      }

      const metrics = computeCommentMetrics(activeVersion, commentLabels, flagged);
      const passed = metrics.recall >= minRecall && metrics.precision >= minPrecision;
      t4.passed = passed;
      t4.details = `Comment-labels (${activeVersion}): recall=${metrics.recall} (min ${minRecall}), precision=${metrics.precision} (min ${minPrecision}).`;
    } else if (t4 && t4b && t4c && t4.passed !== null) {
      const allThreePass = t4.passed === true && t4b.passed === true && t4c.passed === true;
      if (!allThreePass && t4.passed === true) {
        t4.passed = false;
        t4.details = `${t4.details} (Waiting/failed on sibling instances: 4b=${String(t4b.passed)}, 4c=${String(t4c.passed)})`;
      }
    }

    res.json({ cases });
  } catch (err) {
    next(err);
  }
});

goldenSetRouter.post('/import-samples', async (_req, res, next) => {
  try {
    const imported = await importGoldenSampleItems();
    const seeded = await seedGoldenSet();
    res.json({ ...imported, ...seeded });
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
    const seedMap = new Map(GOLDEN_SET_CASES.map((c) => [c.caseId, c]));

    const toQueue: Array<{ caseId: string; itemId: string }> = [];
    const unmatched: string[] = [];

    for (const m of mappings) {
      const seedDef = seedMap.get(m.caseId);
      const matchedItem = await findMatchedItemForMapping({
        itemId: m.itemId,
        matchExternalId: m.matchExternalId,
        matchUrl: m.matchUrl,
        matchTitleSubstring: m.matchTitleSubstring,
        requireMinComments: seedDef?.requireMinComments,
      });
      if (!matchedItem) {
        unmatched.push(m.caseId);
        continue;
      }
      toQueue.push({ caseId: m.caseId, itemId: String(matchedItem._id) });
    }

    const pipelineRun =
      toQueue.length > 0
        ? await initBatchPipelineRun('golden_set', toQueue.length, redis)
        : null;

    let queued = 0;
    for (const entry of toQueue) {
      await extractQueue.add(
        'extract-golden',
        {
          itemId: entry.itemId,
          force: true,
          ...(pipelineRun ? { pipelineRunId: String(pipelineRun._id) } : {}),
        },
        { jobId: `golden-${entry.caseId}-${Date.now()}` },
      );
      queued += 1;
    }

    await extractQueue.close();
    res.json({ queued, unmatched });
  } catch (err) {
    next(err);
  }
});
