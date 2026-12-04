import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { Redis } from 'ioredis';
import mongoose from 'mongoose';
import pino from 'pino';
import { GoldenTestMapping, Item, LlmUsage, PainRecord, Settings } from '@painradar/db';
import { GeminiGateway, processExtractJob, QuotaPausedError } from '@painradar/worker';
import { evaluateGoldenCase } from '../routes/goldenSet.js';
import { findMatchedItemForMapping, GOLDEN_SET_CASES } from './goldenSetSeed.js';

dotenv.config({ path: '../../.env' });
dotenv.config();

interface RecordSnapshot {
  authorLabel: string;
  authorKey: string;
  postType: string | null;
  evidenceVoice: string | null;
  painStatement: string;
  verbatimQuote: string;
  quoteVerified: boolean;
  quoteFragmented: boolean;
  solutionStatus: string | null;
  paySignal: string | null;
  payDowngraded: boolean;
  confidence: string;
}

interface ModelComparisonMetrics {
  model: string;
  itemsEvaluated: number;
  totalRecords: number;
  recordsPerItem: number;
  emptyItemsShare: number;
  quoteVerifiedShare: number;
  quoteFragmentedVerifiedCount: number;
  paysToSolveThisCount: number;
  paysToSolveThisList: Array<{ itemId: string; title: string; authorLabel: string; quote: string }>;
  authorDuplicatesRemaining: number;
  testsPassed: number;
  totalGoldenTests: number;
  requestsUsed: number;
  tokensUsed: number;
  avgLatencyMs: number;
  configuredRpdLimit: number;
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

function csvEscape(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

async function runComparison(): Promise<void> {
  const mongoUri = process.env.MONGO_URI;
  const rawRedisUrl = process.env.REDIS_URL;
  if (!mongoUri || !rawRedisUrl) {
    throw new Error('MONGO_URI and REDIS_URL are required');
  }
  const redisUrl = rawRedisUrl
    .replace(/^redis:\/\/redis-cli\s+-u\s+/i, '')
    .replace(/^redis-cli\s+-u\s+/i, '')
    .trim();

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

  const reportsDir = path.resolve(process.cwd(), '../../reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  const holdoutFile = path.join(reportsDir, 'holdout-seed.json');

  let holdoutIds: string[] = [];
  if (fs.existsSync(holdoutFile)) {
    const parsed = JSON.parse(fs.readFileSync(holdoutFile, 'utf8')) as {
      items?: Array<{ id: string }>;
    };
    holdoutIds = (parsed.items ?? []).map((i) => i.id);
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
  const extraItems = argItems.length > 0 ? argItems : holdoutIds;
  const targetItemIds = Array.from(new Set([...goldenItemMap.values(), ...extraItems]));
  const holdoutSet = new Set(holdoutIds);

  const itemsMeta = await Item.find({ _id: { $in: targetItemIds } })
    .select({ _id: 1, title: 1, source: 1, topComments: 1 })
    .lean();
  const itemMetaMap = new Map(itemsMeta.map((i) => [String(i._id), i]));

  const gateway = new GeminiGateway({ redis });
  const perItemRecords = new Map<string, Map<string, RecordSnapshot[]>>();
  const summaryResults: ModelComparisonMetrics[] = [];

  for (const model of models) {
    const runStart = new Date();
    const modelRecordsMap = new Map<string, RecordSnapshot[]>();
    perItemRecords.set(model, modelRecordsMap);

    let totalRecords = 0;
    let emptyItems = 0;
    let verifiedRecords = 0;
    let fragmentedVerified = 0;
    let authorDuplicates = 0;
    const paysToSolveList: ModelComparisonMetrics['paysToSolveThisList'] = [];
    const latencies: number[] = [];

    for (const itemId of targetItemIds) {
      const startMs = Date.now();
      try {
        await processExtractJob(
          { itemId, force: true, modelOverride: model, promptVersionOverride: 'v2.1' },
          { gateway, logger },
        );
      } catch (err) {
        if (err instanceof QuotaPausedError) {
          console.warn(`Model ${model} paused at item ${itemId}: ${err.message}`);
          break;
        }
        console.error(`Extraction error for ${model} on ${itemId}:`, err);
      }
      latencies.push(Date.now() - startMs);

      const recs = await PainRecord.find({ itemId, isLatest: true, legacy: { $ne: true } }).lean();
      if (recs.length === 0) emptyItems += 1;

      const seenAuthors = new Set<string>();
      const snapshots: RecordSnapshot[] = [];
      for (const r of recs) {
        totalRecords += 1;
        if (r.quoteVerified) verifiedRecords += 1;
        if (r.quoteVerified && r.quoteFragmented) fragmentedVerified += 1;
        if (seenAuthors.has(r.authorKey)) authorDuplicates += 1;
        seenAuthors.add(r.authorKey);

        if (r.paySignal === 'pays_to_solve_this') {
          paysToSolveList.push({
            itemId,
            title: itemMetaMap.get(itemId)?.title ?? '',
            authorLabel: r.authorLabel,
            quote: r.verbatimQuote,
          });
        }

        snapshots.push({
          authorLabel: r.authorLabel,
          authorKey: r.authorKey,
          postType: r.postType,
          evidenceVoice: r.evidenceVoice,
          painStatement: r.painStatement,
          verbatimQuote: r.verbatimQuote,
          quoteVerified: r.quoteVerified,
          quoteFragmented: Boolean(r.quoteFragmented),
          solutionStatus: r.solutionStatus,
          paySignal: r.paySignal,
          payDowngraded: Boolean(r.payDowngraded),
          confidence: r.confidence,
        });
      }
      modelRecordsMap.set(itemId, snapshots);
    }

    let testsPassed = 0;
    const goldenResults = new Map<string, boolean>();
    for (const m of mappings) {
      const itemId = goldenItemMap.get(m.caseId);
      if (!itemId) continue;
      const item = await Item.findById(itemId).lean();
      const recs = await PainRecord.find({ itemId, isLatest: true, legacy: { $ne: true } }).lean();
      const passed = Boolean(item && evaluateGoldenCase(m.caseId, m, recs, item.status).passed);
      goldenResults.set(m.caseId, passed);
    }
    for (const m of mappings) {
      let passed = goldenResults.get(m.caseId) ?? false;
      if (m.caseId === 'test-4') {
        passed =
          passed &&
          Boolean(goldenResults.get('test-4b')) &&
          Boolean(goldenResults.get('test-4c'));
      }
      if (passed) testsPassed += 1;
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
    const avgLatencyMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : 0;
    const configuredRpdLimit =
      settings?.geminiLimits?.[model]?.rpd ?? settings?.geminiLimits?.default?.rpd ?? 20;

    summaryResults.push({
      model,
      itemsEvaluated: latencies.length,
      totalRecords,
      recordsPerItem:
        latencies.length > 0 ? Number((totalRecords / latencies.length).toFixed(2)) : 0,
      emptyItemsShare:
        latencies.length > 0 ? Number((emptyItems / latencies.length).toFixed(3)) : 0,
      quoteVerifiedShare:
        totalRecords > 0 ? Number((verifiedRecords / totalRecords).toFixed(3)) : 0,
      quoteFragmentedVerifiedCount: fragmentedVerified,
      paysToSolveThisCount: paysToSolveList.length,
      paysToSolveThisList: paysToSolveList,
      authorDuplicatesRemaining: authorDuplicates,
      testsPassed,
      totalGoldenTests: mappings.length,
      requestsUsed,
      tokensUsed,
      avgLatencyMs,
      configuredRpdLimit,
    });
  }

  // Nightly projection from last 7 days of collected items
  const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [total7d, queued7d] = await Promise.all([
    Item.countDocuments({ createdAt: { $gte: since7d } }),
    Item.countDocuments({
      createdAt: { $gte: since7d },
      status: { $in: ['queued_for_extraction', 'extracted'] },
    }),
  ]);
  const projectedDailyAll = Math.ceil(total7d / 7);
  const projectedDailyFiltered = Math.ceil(queued7d / 7);

  const dateTag = new Date().toISOString().slice(0, 10);
  const csvPath = path.join(reportsDir, `holdout-${dateTag}.csv`);
  const mdPath = path.join(reportsDir, `holdout-${dateTag}.md`);

  // Write CSV
  const csvHeaders = [
    'set',
    'item_id',
    'title',
    'source',
    'stored_comment_count',
    'model',
    'author_label',
    'post_type',
    'evidence_voice',
    'pain_statement',
    'verbatim_quote',
    'quote_verified',
    'quote_fragmented',
    'solution_status',
    'pay_signal',
    'pay_downgraded',
    'confidence',
    'human_label',
    'human_notes',
  ];
  const csvLines: string[] = [csvHeaders.join(',')];

  for (const itemId of targetItemIds) {
    const meta = itemMetaMap.get(itemId);
    const setLabel = holdoutSet.has(itemId) ? 'holdout' : 'golden';
    for (const model of models) {
      const recs = perItemRecords.get(model)?.get(itemId) ?? [];
      if (recs.length === 0) {
        csvLines.push(
          [
            setLabel,
            itemId,
            meta?.title ?? '',
            meta?.source ?? '',
            meta?.topComments?.length ?? 0,
            model,
            '',
            '',
            '',
            '(empty)',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
          ]
            .map(csvEscape)
            .join(','),
        );
      } else {
        for (const r of recs) {
          csvLines.push(
            [
              setLabel,
              itemId,
              meta?.title ?? '',
              meta?.source ?? '',
              meta?.topComments?.length ?? 0,
              model,
              r.authorLabel,
              r.postType ?? '',
              r.evidenceVoice ?? '',
              r.painStatement,
              r.verbatimQuote,
              r.quoteVerified,
              r.quoteFragmented,
              r.solutionStatus ?? '',
              r.paySignal ?? '',
              r.payDowngraded,
              r.confidence,
              '',
              '',
            ]
              .map(csvEscape)
              .join(','),
          );
        }
      }
    }
  }
  fs.writeFileSync(csvPath, csvLines.join('\n'), 'utf8');

  // Write Markdown Report
  const md: string[] = [
    `# Holdout & Golden-Set Model Comparison (${dateTag})`,
    '',
    `Prompt: \`extraction.v2.1.md\` · Holdout items: **${holdoutIds.length}** · Total evaluated items: **${targetItemIds.length}**`,
    '',
    '## Per-Model Summary',
    '',
    '| Metric | ' + summaryResults.map((s) => s.model).join(' | ') + ' |',
    '| --- | ' + summaryResults.map(() => '---').join(' | ') + ' |',
    '| Items evaluated | ' + summaryResults.map((s) => s.itemsEvaluated).join(' | ') + ' |',
    '| Records per item | ' + summaryResults.map((s) => s.recordsPerItem).join(' | ') + ' |',
    '| Share returning empty | ' + summaryResults.map((s) => s.emptyItemsShare).join(' | ') + ' |',
    '| Share quoteVerified=true | ' + summaryResults.map((s) => s.quoteVerifiedShare).join(' | ') + ' |',
    '| quoteFragmented-verified count | ' +
      summaryResults.map((s) => s.quoteFragmentedVerifiedCount).join(' | ') +
      ' |',
    '| pays_to_solve_this count | ' +
      summaryResults.map((s) => s.paysToSolveThisCount).join(' | ') +
      ' |',
    '| Author duplicates remaining | ' +
      summaryResults.map((s) => s.authorDuplicatesRemaining).join(' | ') +
      ' |',
    '| Golden-set tests passed | ' +
      summaryResults.map((s) => `${s.testsPassed}/${s.totalGoldenTests}`).join(' | ') +
      ' |',
    '| Requests used | ' + summaryResults.map((s) => s.requestsUsed).join(' | ') + ' |',
    '| Tokens used | ' + summaryResults.map((s) => s.tokensUsed).join(' | ') + ' |',
    '| Avg latency (ms) | ' + summaryResults.map((s) => s.avgLatencyMs).join(' | ') + ' |',
    '',
    '## Nightly Request Projection (Last 7 Days)',
    `- Items collected in last 7d: **${total7d}** (~**${projectedDailyAll}/day** if extracting all)`,
    `- Items passing filter in last 7d: **${queued7d}** (~**${projectedDailyFiltered}/day** if extracting filtered only)`,
  ];

  for (const s of summaryResults) {
    md.push(
      `- **${s.model}** configured RPD limit: **${s.configuredRpdLimit}/day** (projected filtered load: ${projectedDailyFiltered}/${s.configuredRpdLimit} RPD)`,
    );
  }

  md.push('', '## `pays_to_solve_this` Records');
  for (const s of summaryResults) {
    md.push(`### ${s.model} (${s.paysToSolveThisCount})`);
    if (s.paysToSolveThisList.length === 0) {
      md.push('- None');
    } else {
      for (const p of s.paysToSolveThisList) {
        md.push(`- [${p.itemId}] **${p.title}** (${p.authorLabel}): "${p.quote}"`);
      }
    }
  }

  md.push('', '## Per-Item Results (Fill `human_label` in CSV)');
  for (const itemId of targetItemIds) {
    const meta = itemMetaMap.get(itemId);
    const setLabel = holdoutSet.has(itemId) ? 'HOLDOUT' : 'GOLDEN';
    md.push(
      `### [${setLabel}] ${meta?.title ?? itemId} (\`${itemId}\` · ${meta?.source ?? ''} · ${meta?.topComments?.length ?? 0} comments)`,
    );
    for (const model of models) {
      const recs = perItemRecords.get(model)?.get(itemId) ?? [];
      md.push(`- **${model}** (${recs.length} record(s)):`);
      for (const r of recs) {
        md.push(
          `  - \`${r.authorLabel}\` | ${r.postType} | ${r.evidenceVoice} | ${r.solutionStatus} | ${r.paySignal}${r.payDowngraded ? ' (downgraded)' : ''} | conf=${r.confidence} | verified=${r.quoteVerified}${r.quoteFragmented ? ' (fragmented)' : ''} — "${r.painStatement}" ("${r.verbatimQuote}")`,
        );
      }
    }
  }

  fs.writeFileSync(mdPath, md.join('\n'), 'utf8');
  console.table(
    summaryResults.map((s) => ({
      model: s.model,
      items: s.itemsEvaluated,
      recPerItem: s.recordsPerItem,
      emptyShare: s.emptyItemsShare,
      verifiedShare: s.quoteVerifiedShare,
      fragVerified: s.quoteFragmentedVerifiedCount,
      paySolve: s.paysToSolveThisCount,
      authorDups: s.authorDuplicatesRemaining,
      golden: `${s.testsPassed}/${s.totalGoldenTests}`,
      reqs: s.requestsUsed,
      tokens: s.tokensUsed,
      avgMs: s.avgLatencyMs,
    })),
  );
  console.log(`Reports written:\n- ${mdPath}\n- ${csvPath}`);

  await redis.quit();
  await mongoose.disconnect();
}

runComparison().catch((err) => {
  console.error('Model comparison failed:', err);
  process.exit(1);
});
