import { Item, Settings } from '@painradar/db';
import type { FilterAuditResultDto } from '@painradar/shared';
import type { Logger } from 'pino';
import { QuotaPausedError, type GeminiGateway } from '../llm/gateway.js';
import { processExtractJob } from './extractJob.js';

export async function runFilterAudit(deps: {
  gateway: GeminiGateway;
  logger: Logger;
  sampleSize?: number;
}): Promise<FilterAuditResultDto> {
  const size = deps.sampleSize ?? 20;
  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const llmTier = settings?.llmTier ?? (process.env.LLM_TIER === 'paid' ? 'paid' : 'free');

  const sampled = await Item.aggregate<{ _id: unknown; isPrivate?: boolean }>([
    { $match: { status: 'filtered_out' } },
    { $sample: { size } },
    { $project: { _id: 1, isPrivate: 1 } },
  ]);

  let extractedCount = 0;
  let itemsYieldingRecords = 0;
  let totalRecordsExtracted = 0;
  let skippedPrivate = 0;
  let failedCount = 0;

  for (const row of sampled) {
    if (llmTier === 'free' && row.isPrivate) {
      skippedPrivate += 1;
      continue;
    }

    try {
      const res = await processExtractJob(
        { itemId: String(row._id), force: true },
        { gateway: deps.gateway, logger: deps.logger },
      );
      extractedCount += 1;
      if (res.extractedCount > 0) {
        itemsYieldingRecords += 1;
        totalRecordsExtracted += res.extractedCount;
      }
    } catch (err) {
      if (err instanceof QuotaPausedError) {
        failedCount += 1;
        break;
      }
      failedCount += 1;
    }
  }

  const result: FilterAuditResultDto = {
    sampledCount: sampled.length,
    extractedCount,
    itemsYieldingRecords,
    totalRecordsExtracted,
    skippedPrivate,
    failedCount,
    ranAt: new Date().toISOString(),
  };

  await Settings.updateOne(
    { singletonKey: 'global' },
    { $set: { filterAuditLastResult: result } },
    { upsert: true },
  );

  return result;
}
