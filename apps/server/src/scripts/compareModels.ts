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
  solvedBy: string | null;
  solvedByIsAnnouncedProduct: boolean;
  paySignal: string | null;
  payEvidence: string | null;
  payDowngraded: boolean;
  confidence: string;
}

interface ItemRunOutcome {
  extractionStatus: string;
  errorCode: string | null;
  errorMessage: string | null;
  attempts: number;
  records: RecordSnapshot[];
}

interface ModelComparisonMetrics {
  model: string;
  itemsEvaluated: number;
  completedItems: number;
  failedItems: number;
  failureByErrorCode: Record<string, number>;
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
  goldenResults: Array<{ caseId: string; name: string; passed: boolean | null; details: string }>;
  requestsUsed: number;
  tokensUsed: number;
  avgLatencyMs: number;
  configuredRpdLimit: number;
}

function parseArgValue(prefix: string): string {
  const arg = process.argv.find((a) => a.startsWith(prefix));
  return arg ? arg.slice(prefix.length).trim() : '';
}

function parseArgList(prefix: string): string[] {
  const val = parseArgValue(prefix);
  if (!val) return [];
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQ = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQ = true;
      } else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
  }
  out.push(cur);
  return out;
}

function loadHumanLabels(filePath: string): Map<string, { label: string; notes: string }> {
  const map = new Map<string, { label: string; notes: string }>();
  if (!fs.existsSync(filePath)) return map;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return map;
  const headers = parseCsvRow(lines[0]!).map((h) => h.trim());
  const idIdx = headers.indexOf('item_id');
  const labelIdx = headers.indexOf('human_label');
  const notesIdx = headers.indexOf('human_notes');
  if (idIdx === -1 || labelIdx === -1) return map;

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i]!);
    const id = cols[idIdx]?.trim();
    const label = cols[labelIdx]?.trim() ?? '';
    const notes = notesIdx >= 0 ? (cols[notesIdx]?.trim() ?? '') : '';
    if (id && (label || notes)) {
      map.set(id, { label, notes });
    }
  }
  return map;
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
    argModels.length >= 1
      ? argModels
      : [
          settings?.llmModels?.extraction?.trim() || process.env.LLM_MODEL || '',
          settings?.llmModels?.comparison?.trim() || '',
        ].filter(Boolean);

  if (models.length === 0) {
    throw new Error(
      'Specify at least one model via --models=modelA or configure llmModels.extraction in Settings.',
    );
  }

  const reportsDir = path.resolve(process.cwd(), '../../reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  const holdoutFile = path.join(reportsDir, 'holdout-seed.json');
  const labelsFile = path.join(reportsDir, 'holdout-labels.csv');
  const humanLabels = loadHumanLabels(labelsFile);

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
  const perItemOutcomes = new Map<string, Map<string, ItemRunOutcome>>();
  const summaryResults: ModelComparisonMetrics[] = [];

  for (const model of models) {
    const runStart = new Date();
    const modelOutcomes = new Map<string, ItemRunOutcome>();
    perItemOutcomes.set(model, modelOutcomes);

    let completedItems = 0;
    let failedItems = 0;
    const failureByErrorCode: Record<string, number> = {};
    let totalRecords = 0;
    let emptyCompletedItems = 0;
    let verifiedRecords = 0;
    let fragmentedVerified = 0;
    let authorDuplicates = 0;
    const paysToSolveList: ModelComparisonMetrics['paysToSolveThisList'] = [];
    const latencies: number[] = [];

    for (const itemId of targetItemIds) {
      const startMs = Date.now();
      try {
        const res = await processExtractJob(
          { itemId, force: true, modelOverride: model, promptVersionOverride: 'v2.1' },
          { gateway, logger },
        );
        if (res.stages) {
          console.log(
            `[STAGES] ${itemId} (${itemMetaMap.get(itemId)?.title?.slice(0, 45) ?? ''}):`,
            res.stages,
          );
        }
      } catch (err) {
        if (err instanceof QuotaPausedError) {
          console.warn(`Model ${model} paused at item ${itemId}: ${err.message}`);
          break;
        }
        console.error(`Extraction error for ${model} on ${itemId}:`, err);
      }
      latencies.push(Date.now() - startMs);

      const updatedItem = await Item.findById(itemId)
        .select({ extractionStatus: 1, errorCode: 1, errorMessage: 1, attempts: 1, status: 1 })
        .lean();
      const extStatus =
        updatedItem?.extractionStatus ??
        (updatedItem?.status === 'extracted' ? 'done_with_records' : 'failed_retryable');
      const isCompleted = extStatus === 'done_with_records' || extStatus === 'done_empty';

      const recs = isCompleted
        ? await PainRecord.find({ itemId, isLatest: true, legacy: { $ne: true } }).lean()
        : [];

      if (isCompleted) {
        completedItems += 1;
        if (recs.length === 0) emptyCompletedItems += 1;
      } else {
        failedItems += 1;
        const code = updatedItem?.errorCode || 'UNKNOWN_ERROR';
        failureByErrorCode[code] = (failureByErrorCode[code] ?? 0) + 1;
      }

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
          solvedBy: r.solvedBy ?? null,
          solvedByIsAnnouncedProduct: Boolean(r.solvedByIsAnnouncedProduct),
          paySignal: r.paySignal,
          payEvidence: r.payEvidence ?? null,
          payDowngraded: Boolean(r.payDowngraded),
          confidence: r.confidence,
        });
      }

      modelOutcomes.set(itemId, {
        extractionStatus: extStatus,
        errorCode: updatedItem?.errorCode ?? null,
        errorMessage: updatedItem?.errorMessage ?? null,
        attempts: updatedItem?.attempts ?? 0,
        records: snapshots,
      });
    }

    let testsPassed = 0;
    const goldenResults: ModelComparisonMetrics['goldenResults'] = [];
    const evalMap = new Map<string, { passed: boolean | null; details: string }>();

    for (const m of mappings) {
      const itemId = goldenItemMap.get(m.caseId);
      if (!itemId) continue;
      const item = await Item.findById(itemId).lean();
      const recs = await PainRecord.find({ itemId, isLatest: true, legacy: { $ne: true } }).lean();
      const evalRes = item
        ? evaluateGoldenCase(m.caseId, m, recs, item.status)
        : { passed: null, details: 'Item missing' };
      evalMap.set(m.caseId, evalRes);
    }

    for (const m of mappings) {
      const base = evalMap.get(m.caseId) ?? { passed: null, details: 'Not evaluated' };
      let passed = base.passed;
      let details = base.details;
      if (m.caseId === 'test-4') {
        const b = evalMap.get('test-4b')?.passed;
        const c = evalMap.get('test-4c')?.passed;
        if (passed === true && !(b === true && c === true)) {
          passed = false;
          details = `${details} (Sibling instances: 4b=${String(b)}, 4c=${String(c)})`;
        }
      }
      if (passed === true) testsPassed += 1;
      goldenResults.push({ caseId: m.caseId, name: m.name, passed, details });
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
      completedItems,
      failedItems,
      failureByErrorCode,
      totalRecords,
      recordsPerItem:
        completedItems > 0 ? Number((totalRecords / completedItems).toFixed(2)) : 0,
      emptyItemsShare:
        completedItems > 0 ? Number((emptyCompletedItems / completedItems).toFixed(3)) : 0,
      quoteVerifiedShare:
        totalRecords > 0 ? Number((verifiedRecords / totalRecords).toFixed(3)) : 0,
      quoteFragmentedVerifiedCount: fragmentedVerified,
      paysToSolveThisCount: paysToSolveList.length,
      paysToSolveThisList: paysToSolveList,
      authorDuplicatesRemaining: authorDuplicates,
      testsPassed,
      totalGoldenTests: mappings.length,
      goldenResults,
      requestsUsed,
      tokensUsed,
      avgLatencyMs,
      configuredRpdLimit,
    });
  }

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

  const dateTag = parseArgValue('--tag=') || new Date().toISOString().slice(0, 10);
  let suffix = dateTag;
  if (fs.existsSync(path.join(reportsDir, `holdout-${suffix}.md`))) {
    suffix = `${dateTag}-r2`;
  }
  const csvPath = path.join(reportsDir, `holdout-${suffix}.csv`);
  const mdPath = path.join(reportsDir, `holdout-${suffix}.md`);

  const csvHeaders = [
    'set',
    'item_id',
    'title',
    'source',
    'stored_comment_count',
    'model',
    'extraction_status',
    'error_code',
    'attempts',
    'author_label',
    'post_type',
    'evidence_voice',
    'pain_statement',
    'verbatim_quote',
    'quote_verified',
    'quote_fragmented',
    'solution_status',
    'solved_by',
    'solved_by_is_announced_product',
    'pay_signal',
    'pay_evidence',
    'pay_downgraded',
    'confidence',
    'human_label',
    'human_notes',
  ];
  const csvLines: string[] = [csvHeaders.join(',')];

  for (const itemId of targetItemIds) {
    const meta = itemMetaMap.get(itemId);
    const setLabel = holdoutSet.has(itemId) ? 'holdout' : 'golden';
    const existingHuman = humanLabels.get(itemId);
    const hLabel = existingHuman?.label ?? '';
    const hNotes = existingHuman?.notes ?? '';

    for (const model of models) {
      const outcome = perItemOutcomes.get(model)?.get(itemId);
      const recs = outcome?.records ?? [];
      if (recs.length === 0) {
        const marker =
          outcome && outcome.extractionStatus.startsWith('failed')
            ? `(failed: ${outcome.errorCode ?? 'ERROR'})`
            : '(empty)';
        csvLines.push(
          [
            setLabel,
            itemId,
            meta?.title ?? '',
            meta?.source ?? '',
            meta?.topComments?.length ?? 0,
            model,
            outcome?.extractionStatus ?? '',
            outcome?.errorCode ?? '',
            outcome?.attempts ?? 0,
            '',
            '',
            '',
            marker,
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            hLabel,
            hNotes,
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
              outcome?.extractionStatus ?? '',
              outcome?.errorCode ?? '',
              outcome?.attempts ?? 0,
              r.authorLabel,
              r.postType ?? '',
              r.evidenceVoice ?? '',
              r.painStatement,
              r.verbatimQuote,
              r.quoteVerified,
              r.quoteFragmented,
              r.solutionStatus ?? '',
              r.solvedBy ?? '',
              r.solvedByIsAnnouncedProduct,
              r.paySignal ?? '',
              r.payEvidence ?? '',
              r.payDowngraded,
              r.confidence,
              hLabel,
              hNotes,
            ]
              .map(csvEscape)
              .join(','),
          );
        }
      }
    }
  }
  fs.writeFileSync(csvPath, csvLines.join('\n'), 'utf8');

  const md: string[] = [
    `# Holdout & Golden-Set Report (${suffix})`,
    '',
    `Prompt: \`extraction.v2.1.md\` · Holdout items: **${holdoutIds.length}** · Total evaluated items: **${targetItemIds.length}**`,
    '',
    '## Per-Model Summary (Rates computed over completed items only)',
    '',
    '| Metric | ' + summaryResults.map((s) => s.model).join(' | ') + ' |',
    '| --- | ' + summaryResults.map(() => '---').join(' | ') + ' |',
    '| Items evaluated | ' + summaryResults.map((s) => s.itemsEvaluated).join(' | ') + ' |',
    '| Completed items | ' + summaryResults.map((s) => s.completedItems).join(' | ') + ' |',
    '| Failed items | ' + summaryResults.map((s) => s.failedItems).join(' | ') + ' |',
    '| Records per completed item | ' + summaryResults.map((s) => s.recordsPerItem).join(' | ') + ' |',
    '| Share completed returning empty | ' + summaryResults.map((s) => s.emptyItemsShare).join(' | ') + ' |',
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
    '## Failures & Error Codes',
  ];

  for (const s of summaryResults) {
    md.push(`### ${s.model} (failed: ${s.failedItems})`);
    const entries = Object.entries(s.failureByErrorCode);
    if (entries.length === 0) {
      md.push('- None');
    } else {
      for (const [code, count] of entries) {
        md.push(`- \`${code}\`: ${count}`);
      }
    }
  }

  md.push('', '## Golden-Set Results');
  for (const s of summaryResults) {
    md.push(`### ${s.model} (${s.testsPassed}/${s.totalGoldenTests})`);
    for (const g of s.goldenResults) {
      md.push(`- **${g.caseId}** (${g.name}): **${g.passed ? 'PASS' : 'FAIL'}** — ${g.details}`);
    }
  }

  md.push(
    '',
    '## Nightly Request Projection (Last 7 Days)',
    `- Items collected in last 7d: **${total7d}** (~**${projectedDailyAll}/day** if extracting all)`,
    `- Items passing filter in last 7d: **${queued7d}** (~**${projectedDailyFiltered}/day** if extracting filtered only)`,
  );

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

  fs.writeFileSync(mdPath, md.join('\n'), 'utf8');
  console.table(
    summaryResults.map((s) => ({
      model: s.model,
      completed: s.completedItems,
      failed: s.failedItems,
      recPerItem: s.recordsPerItem,
      emptyShare: s.emptyItemsShare,
      verifiedShare: s.quoteVerifiedShare,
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
