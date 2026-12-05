import { Item, OpportunityBrief } from '@painradar/db';
import type { Queue } from 'bullmq';
import type { Logger } from 'pino';

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

export async function processRetryFailedJob(deps: {
  extractQueue: Queue;
  brainQueue?: Queue;
  logger: Logger;
  now?: Date;
}): Promise<{
  requeued: number;
  markedPermanent: number;
  brainRequeued: number;
  brainMarkedPermanent: number;
}> {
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

  let brainRequeued = 0;
  let brainMarkedPermanent = 0;

  if (deps.brainQueue) {
    const failedBriefs = await OpportunityBrief.find({ status: 'failed_retryable' });
    for (const brief of failedBriefs) {
      const failedSince = brief.firstFailedAt ?? brief.lastAttemptAt ?? brief.updatedAt ?? now;
      if (failedSince.getTime() < cutoff.getTime()) {
        brief.status = 'failed_permanent';
        await brief.save();
        brainMarkedPermanent += 1;
        continue;
      }

      await deps.brainQueue.add(
        'retry-failed-brain',
        { clusterId: String(brief.clusterId) },
        { jobId: `retry-brain-${String(brief.clusterId)}-${now.toISOString().slice(0, 10)}` },
      );
      brainRequeued += 1;
    }

    // Retry only failed Phase 3 stages without altering analysis verdict/status
    const failedPhase3Briefs = await OpportunityBrief.find({
      isDryRun: { $ne: true },
      $or: [
        { conceptsStatus: 'failed_retryable' },
        { evidencePlanStatus: 'failed_retryable' },
        { 'concepts.criticStatus': 'failed_retryable' },
        { 'concepts.validationStatus': 'failed_retryable' },
      ],
    });
    for (const brief of failedPhase3Briefs) {
      await deps.brainQueue.add(
        'retry-failed-phase3',
        {
          clusterId: String(brief.clusterId),
          briefId: String(brief._id),
          jobType: 'phase3',
          stage: brief.verdict === 'hold' ? 'evidence_plan' : 'concepts',
        },
        {
          jobId: `retry-phase3-${String(brief._id)}-${now.toISOString().slice(0, 10)}`,
        },
      );
      brainRequeued += 1;
    }
  }

  deps.logger.info(
    { requeued, markedPermanent, brainRequeued, brainMarkedPermanent },
    'Nightly failed_retryable sweep complete',
  );
  return { requeued, markedPermanent, brainRequeued, brainMarkedPermanent };
}
