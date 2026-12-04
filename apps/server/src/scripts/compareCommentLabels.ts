import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { Item, PainRecord } from '@painradar/db';

dotenv.config({ path: '../../.env' });
dotenv.config();

export interface CommentLabelRow {
  thread: string;
  unitIndex: number;
  humanPain: 'yes' | 'no' | 'unclear' | '';
  humanScope: 'market_problem' | 'product_feedback' | 'other' | '';
  humanNotes: string;
}

export interface CommentMetricsResult {
  promptVersion: string;
  precision: number;
  recall: number;
  productFeedbackShare: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  missed: Array<{ thread: string; unitIndex: number }>;
  extra: Array<{ thread: string; unitIndex: number; scope: string }>;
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

export function loadCommentLabelsCsv(filePath: string): CommentLabelRow[] {
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];

  const headers = parseCsvRow(lines[0]!).map((h) => h.trim());
  const threadIdx = headers.indexOf('thread');
  const unitIdx = headers.indexOf('unit_index');
  const painIdx = headers.indexOf('human_pain');
  const scopeIdx = headers.indexOf('human_scope');
  const notesIdx = headers.indexOf('human_notes');
  if (threadIdx === -1 || unitIdx === -1 || painIdx === -1) return [];

  const rows: CommentLabelRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i]!);
    const thread = cols[threadIdx]?.trim() ?? '';
    const unitIndex = Number.parseInt(cols[unitIdx]?.trim() ?? '', 10);
    const humanPain = (cols[painIdx]?.trim().toLowerCase() ?? '') as CommentLabelRow['humanPain'];
    const humanScope = (
      scopeIdx >= 0 ? cols[scopeIdx]?.trim().toLowerCase() ?? '' : ''
    ) as CommentLabelRow['humanScope'];
    const humanNotes = notesIdx >= 0 ? cols[notesIdx]?.trim() ?? '' : '';
    if (thread && Number.isFinite(unitIndex)) {
      rows.push({ thread, unitIndex, humanPain, humanScope, humanNotes });
    }
  }
  return rows;
}

export function matchAuthorLabelToUnitIndex(authorLabel: string): number | null {
  const norm = authorLabel.trim().toLowerCase();
  if (norm === 'post author' || norm === 'post_author') return 0;
  const m = norm.match(/commenter[_\s-]*(\d+)/);
  if (m?.[1]) {
    return Number.parseInt(m[1], 10);
  }
  return null;
}

export function computeCommentMetrics(
  promptVersion: string,
  labels: CommentLabelRow[],
  flaggedSet: Set<string>,
): CommentMetricsResult {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let flaggedTotal = 0;
  let productFeedbackCount = 0;
  const missed: CommentMetricsResult['missed'] = [];
  const extra: CommentMetricsResult['extra'] = [];

  for (const row of labels) {
    if (row.humanPain !== 'yes' && row.humanPain !== 'no') continue;
    const key = `${row.thread}::${row.unitIndex}`;
    const isFlagged = flaggedSet.has(key);

    if (isFlagged) {
      flaggedTotal += 1;
      if (row.humanScope === 'product_feedback') {
        productFeedbackCount += 1;
      }
    }

    if (row.humanPain === 'yes' && isFlagged) tp += 1;
    else if (row.humanPain === 'yes' && !isFlagged) {
      fn += 1;
      missed.push({ thread: row.thread, unitIndex: row.unitIndex });
    } else if (row.humanPain === 'no' && isFlagged) {
      fp += 1;
      extra.push({ thread: row.thread, unitIndex: row.unitIndex, scope: row.humanScope || 'unknown' });
    }
  }

  const precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(3)) : 0;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(3)) : 0;
  const productFeedbackShare =
    flaggedTotal > 0 ? Number((productFeedbackCount / flaggedTotal).toFixed(3)) : 0;

  return {
    promptVersion,
    precision,
    recall,
    productFeedbackShare,
    truePositives: tp,
    falsePositives: fp,
    falseNegatives: fn,
    missed,
    extra,
  };
}

async function main(): Promise<void> {
  const reportsDir = path.resolve(process.cwd(), '../../reports');
  const labelsPath = path.join(reportsDir, 'comment-labels.csv');
  const labels = loadCommentLabelsCsv(labelsPath);
  if (labels.length === 0) {
    console.log(`No labeled rows found in ${labelsPath}. Fill reports/comment-labels.csv first.`);
    return;
  }

  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) throw new Error('MONGO_URI is required');
  await mongoose.connect(mongoUri);

  const threadTitles = Array.from(new Set(labels.map((l) => l.thread)));
  const items = await Item.find({ title: { $in: threadTitles } })
    .select({ _id: 1, title: 1 })
    .lean();
  const titleById = new Map(items.map((i) => [String(i._id), i.title]));
  const itemIds = items.map((i) => i._id);

  for (const version of ['v2', 'v2.1']) {
    const records = await PainRecord.find({
      itemId: { $in: itemIds },
      promptVersion: version,
    })
      .sort({ generation: -1 })
      .lean();

    // Use latest generation per itemId for that promptVersion
    const latestGenByItem = new Map<string, number>();
    for (const r of records) {
      const idStr = String(r.itemId);
      const prev = latestGenByItem.get(idStr) ?? 0;
      if (r.generation > prev) latestGenByItem.set(idStr, r.generation);
    }

    const flagged = new Set<string>();
    for (const r of records) {
      const idStr = String(r.itemId);
      if (r.generation !== latestGenByItem.get(idStr)) continue;
      const title = titleById.get(idStr);
      const idx = matchAuthorLabelToUnitIndex(r.authorLabel);
      if (title && idx !== null) {
        flagged.add(`${title}::${idx}`);
      }
    }

    const metrics = computeCommentMetrics(version, labels, flagged);
    console.log(`\n=== Prompt ${version} ===`);
    console.log({
      precision: metrics.precision,
      recall: metrics.recall,
      productFeedbackShare: metrics.productFeedbackShare,
      tp: metrics.truePositives,
      fp: metrics.falsePositives,
      fn: metrics.falseNegatives,
      missed: metrics.missed,
      extra: metrics.extra,
    });
  }

  await mongoose.disconnect();
}

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].endsWith('compareCommentLabels.ts');

if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
