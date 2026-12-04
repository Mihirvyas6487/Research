import dotenv from 'dotenv';
import { Redis } from 'ioredis';
import mongoose from 'mongoose';
import pino from 'pino';
import { GoldenTestMapping, Item, LlmUsage, PainRecord, Settings } from '@painradar/db';
import { GeminiGateway, processExtractJob } from '@painradar/worker';
import { evaluateGoldenCase } from '../routes/goldenSet.js';
import { findMatchedItemForMapping, GOLDEN_SET_CASES } from './goldenSetSeed.js';

dotenv.config({ path: '../../.env' });
dotenv.config();

interface ModelComparisonMetrics {
  model: string;
  testsPassed: number;
  totalGoldenTests: number;
  quoteVerifiedShare: number;
  avgRecordsPerItem: number;
  paysToSolveThisCount: number;
  requestsUsed: number;
  tokensUsed: number;
}

function parseArgList(prefix: string): string[] {
  const arg = process.argv.find((a) => a.startsWith(prefix));
  if (!arg) return [];
  return arg
    .slice(prefix.length)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

async function runComparison(): Promise<void> {
  const mongoUri = process.env.MONGO_URI;
  const redisUrl = process.env.REDIS_URL;
  if (!mongoUri || !redisUrl) {
    throw new Error('MONGO_URI and REDIS_URL are required');
  }

  await mongoose.connect(mongoUri);
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const logger = pino({ level: 'warn' });
  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();

  const argModels = parseArgList('--models=');
  const models =
    argModels.length >= 2
      ? argModels.slice(0, 2)
      : [
          settings?.llmModels?.extraction?.trim() || process.env.LLM_MODEL || '',
          settings?.llmModels?.comparison?.trim() || '',
        ].filter(Boolean);

  if (models.length === 0) {
    throw new Error(
      'Specify two models via --models=modelA,modelB or configure llmModels.extraction and llmModels.comparison in Settings.',
    );
  }

  const mappings = await GoldenTestMapping.find().sort({ caseId: 1 }).lean();
  const seedMap = new Map(GOLDEN_SET_CASES.map((c) => [c.caseId, c]));
  const goldenItemMap = new Map<string, string>();
  for (const m of mappings) {
    const seedDef = seedMap.get(m.caseId);
    const matched = await findMatchedItemForMapping({
      itemId: m.itemId,
      matchExternalId: m.matchExternalId,
      matchUrl: m.matchUrl,
      matchTitleSubstring: m.matchTitleSubstring,
      requireMinComments: seedDef?.requireMinComments,
    });
    if (matched) {
      goldenItemMap.set(m.caseId, String(matched._id));
    }
  }

  const argItems = parseArgList('--items=');
  const extraItems =
    argItems.length > 0
      ? argItems.slice(0, 20)
      : (
          await Item.find({ isPrivate: false })
            .sort({ createdAt: -1 })
            .limit(20)
            .select({ _id: 1 })
            .lean()
        ).map((i) => String(i._id));

  const targetItemIds = Array.from(new Set([...goldenItemMap.values(), ...extraItems]));
  const gateway = new GeminiGateway({ redis });

  const results: ModelComparisonMetrics[] = [];

  for (const model of models) {
    const runStart = new Date();
    let totalRecords = 0;
    let verifiedRecords = 0;
    let paysToSolveCount = 0;

    for (const itemId of targetItemIds) {
      await processExtractJob(
        { itemId, force: true, modelOverride: model },
        { gateway, logger },
      );

      const recs = await PainRecord.find({ itemId, isLatest: true, legacy: { $ne: true } }).lean();
      totalRecords += recs.length;
      verifiedRecords += recs.filter((r) => r.quoteVerified).length;
      paysToSolveCount += recs.filter((r) => r.paySignal === 'pays_to_solve_this').length;
    }

    let testsPassed = 0;
    for (const m of mappings) {
      const itemId = goldenItemMap.get(m.caseId);
      if (!itemId) continue;
      const item = await Item.findById(itemId).lean();
      const recs = await PainRecord.find({ itemId, isLatest: true, legacy: { $ne: true } }).lean();
      if (item && evaluateGoldenCase(m.caseId, m, recs, item.status).passed) {
        testsPassed += 1;
      }
    }

    const usageRows = await LlmUsage.find({
      model,
      createdAt: { $gte: runStart },
    }).lean();

    const requestsUsed = usageRows.filter((u) => !u.cached).length;
    const tokensUsed = usageRows.reduce(
      (sum, u) => sum + (u.inputTokens ?? 0) + (u.outputTokens ?? 0),
      0,
    );

    results.push({
      model,
      testsPassed,
      totalGoldenTests: mappings.length,
      quoteVerifiedShare:
        totalRecords > 0 ? Number((verifiedRecords / totalRecords).toFixed(3)) : 0,
      avgRecordsPerItem:
        targetItemIds.length > 0 ? Number((totalRecords / targetItemIds.length).toFixed(2)) : 0,
      paysToSolveThisCount: paysToSolveCount,
      requestsUsed,
      tokensUsed,
    });
  }

  console.table(results);
  await redis.quit();
  await mongoose.disconnect();
}

runComparison().catch((err) => {
  console.error('Model comparison failed:', err);
  process.exit(1);
});
