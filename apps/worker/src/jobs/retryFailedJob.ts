import { Item } from '@painradar/db';
import type { Queue } from 'bullmq';
import type { Logger } from 'pino';

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

export async function processRetryFailedJob(deps: {
  extractQueue: Queue;
  logger: Logger;
  now?: Date;
}): Promise<{ requeued: number; markedPermanent: number }> {
  const now = deps.now ?? new Date();
  const cutoff = new Date(now.getTime() - THREE_DAYS_MS);

  const retryableItems = await Item.find({
    extractionStatus: 'failed_retryable',
  });

  let requeued = 0;
  let markedPermanent = 0;

  for (const item of retryableItems) {
    const failedSince = item.firstFailedAt ?? item.lastAttemptAt ?? item.updatedAt ?? now;
    if (failedSince.getTime() < cutoff.getTime()) {
      item.extractionStatus = 'failed_permanent';
      item.status = 'extraction_failed';
      await item.save();
      markedPermanent += 1;
      continue;
    }

    item.status = 'queued_for_extraction';
    await item.save();
    await deps.extractQueue.add(
      'retry-failed-extract',
      { itemId: String(item._id) },
      { jobId: `retry-${String(item._id)}-${now.toISOString().slice(0, 10)}` },
    );
    requeued += 1;
  }

  deps.logger.info(
    { requeued, markedPermanent },
    'Nightly failed_retryable extraction sweep complete',
  );
  return { requeued, markedPermanent };
}
