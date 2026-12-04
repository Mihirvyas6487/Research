import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { Redis } from 'ioredis';
import mongoose from 'mongoose';
import pino from 'pino';
import { Item, PainRecord } from '@painradar/db';
import { decodeHtmlEntities, GeminiGateway, processExtractJob } from '@painradar/worker';

dotenv.config({ path: '../../.env' });
dotenv.config();

const AUDIT_THREAD_PATTERNS = [
  "Ask HN: How do you manage your AI agents' context",
  'Ask HN: Am I the only one whose AI hype is cooling down',
  'Show HN: Pryzmera',
  'Launch HN: Pomerado',
];

function csvEscape(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function matchAuthorToUnitIndex(authorLabel: string): number | null {
  const norm = authorLabel.trim().toLowerCase();
  if (norm === 'post author' || norm === 'post_author') return 0;
  const m = norm.match(/commenter[_\s-]*(\d+)/);
  if (m?.[1]) {
    return Number.parseInt(m[1], 10);
  }
  return null;
}

async function runCommentAudit(): Promise<void> {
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
  const model = process.env.LLM_MODEL?.trim() || 'gemini-3.5-flash-lite';
  const gateway = new GeminiGateway({ redis, defaultModel: model });

  const items = [];
  for (const pattern of AUDIT_THREAD_PATTERNS) {
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const found = await Item.findOne({ title: { $regex: escaped, $options: 'i' } })
      .sort({ createdAt: -1 })
      .lean();
    if (!found) {
      console.warn(`Thread not found for pattern: ${pattern}`);
      continue;
    }
    items.push(found);
  }

  const headers = [
    'thread',
    'unit_index',
    'author_label',
    'full_text',
    'v2_flagged',
    'v21_flagged',
    'human_pain',
    'human_scope',
    'human_notes',
  ];
  const rows: string[] = [headers.join(',')];

  for (const item of items) {
    const itemId = String(item._id);
    // Run v2 first, then v2.1 — saved as separate generations tagged by promptVersion
    await processExtractJob(
      { itemId, force: true, modelOverride: model, promptVersionOverride: 'v2' },
      { gateway, logger },
    );
    const v2Records = await PainRecord.find({
      itemId: item._id,
      promptVersion: 'v2',
      isLatest: true,
    }).lean();

    await processExtractJob(
      { itemId, force: true, modelOverride: model, promptVersionOverride: 'v2.1' },
      { gateway, logger },
    );
    const v21Records = await PainRecord.find({
      itemId: item._id,
      promptVersion: 'v2.1',
      isLatest: true,
    }).lean();

    const v2ByUnit = new Map<number, string[]>();
    for (const r of v2Records) {
      const idx = matchAuthorToUnitIndex(r.authorLabel);
      if (idx !== null) {
        const arr = v2ByUnit.get(idx) ?? [];
        arr.push(r.painStatement);
        v2ByUnit.set(idx, arr);
      }
    }

    const v21ByUnit = new Map<number, string[]>();
    for (const r of v21Records) {
      const idx = matchAuthorToUnitIndex(r.authorLabel);
      if (idx !== null) {
        const arr = v21ByUnit.get(idx) ?? [];
        arr.push(r.painStatement);
        v21ByUnit.set(idx, arr);
      }
    }

    const units: Array<{ unitIndex: number; authorLabel: string; text: string }> = [
      {
        unitIndex: 0,
        authorLabel: 'post author',
        text: decodeHtmlEntities(item.body || item.title),
      },
      ...(item.topComments ?? []).map((c, idx) => ({
        unitIndex: idx + 1,
        authorLabel: `commenter_${idx + 1}`,
        text: decodeHtmlEntities(c.text),
      })),
    ];

    for (const u of units) {
      const v2List = v2ByUnit.get(u.unitIndex) ?? [];
      const v21List = v21ByUnit.get(u.unitIndex) ?? [];
      const v2Flagged = v2List.length > 0 ? `yes: ${v2List.join(' | ')}` : 'no';
      const v21Flagged = v21List.length > 0 ? `yes: ${v21List.join(' | ')}` : 'no';

      rows.push(
        [
          item.title,
          u.unitIndex,
          u.authorLabel,
          u.text,
          v2Flagged,
          v21Flagged,
          '',
          '',
          '',
        ]
          .map(csvEscape)
          .join(','),
      );
    }
  }

  const reportsDir = path.resolve(process.cwd(), '../../reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  const dateTag = new Date().toISOString().slice(0, 10);
  const outPath = path.join(reportsDir, `comment-audit-${dateTag}.csv`);
  fs.writeFileSync(outPath, rows.join('\n'), 'utf8');
  console.log(`Comment audit sheet written: ${outPath} (${rows.length - 1} units)`);

  await redis.quit();
  await mongoose.disconnect();
}

runCommentAudit().catch((err) => {
  console.error('Comment audit failed:', err);
  process.exit(1);
});
