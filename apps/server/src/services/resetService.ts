import {
  AuditLog,
  BrainRun,
  Cluster,
  ExtractionTrace,
  GoldenTestMapping,
  Item,
  JobRun,
  Notification,
  NotificationLog,
  OpportunityBrief,
  PainPoint,
  PainRecord,
  PipelineRun,
  Source,
  SpeculativeConceptRun,
  WatchTarget,
} from '@painradar/db';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export interface ResetSummary {
  deleted: {
    items: number;
    painPoints: number;
    painRecords: number;
    extractionTraces: number;
    clusters: number;
    brainRuns: number;
    briefs: number;
    speculativeRuns: number;
    jobRuns: number;
    pipelineRuns: number;
    notifications: number;
    notificationLogs: number;
  };
  clearedQueues: number;
}

const QUEUE_NAMES = ['fetch', 'filter', 'extract', 'cluster', 'brain'] as const;

export async function resetPipelineData(options: {
  redis?: Redis;
  userId?: string;
}): Promise<ResetSummary> {
  const [
    items,
    painPoints,
    painRecords,
    extractionTraces,
    clusters,
    brainRuns,
    briefs,
    speculativeRuns,
    jobRuns,
    pipelineRuns,
    notifications,
    notificationLogs,
  ] = await Promise.all([
    Item.deleteMany({}),
    PainPoint.deleteMany({}),
    PainRecord.deleteMany({}),
    ExtractionTrace.deleteMany({}),
    Cluster.deleteMany({}),
    BrainRun.deleteMany({}),
    OpportunityBrief.deleteMany({}),
    SpeculativeConceptRun.deleteMany({}),
    JobRun.deleteMany({}),
    PipelineRun.deleteMany({}),
    Notification.deleteMany({}),
    NotificationLog.deleteMany({}),
  ]);

  await Promise.all([
    GoldenTestMapping.updateMany({}, { $set: { itemId: null } }),
    Source.updateMany(
      {},
      {
        $set: { lastStatus: 'idle', lastFetchedCount: 0, lastError: null, idleReason: null },
        $unset: { lastRunAt: 1, lastSuccessAt: 1 },
      },
    ),
    WatchTarget.updateMany({}, { $unset: { lastRunAt: 1 } }),
  ]);

  let clearedQueues = 0;
  if (options.redis) {
    for (const qName of QUEUE_NAMES) {
      const q = new Queue(qName, { connection: options.redis });
      try {
        await q.obliterate({ force: true });
        clearedQueues += 1;
      } finally {
        await q.close();
      }
    }
    const batchKeys = await options.redis.keys('pipeline:batch:remaining:*');
    if (batchKeys.length > 0) {
      await options.redis.del(...batchKeys);
    }
  }

  const deleted = {
    items: items.deletedCount ?? 0,
    painPoints: painPoints.deletedCount ?? 0,
    painRecords: painRecords.deletedCount ?? 0,
    extractionTraces: extractionTraces.deletedCount ?? 0,
    clusters: clusters.deletedCount ?? 0,
    brainRuns: brainRuns.deletedCount ?? 0,
    briefs: briefs.deletedCount ?? 0,
    speculativeRuns: speculativeRuns.deletedCount ?? 0,
    jobRuns: jobRuns.deletedCount ?? 0,
    pipelineRuns: pipelineRuns.deletedCount ?? 0,
    notifications: notifications.deletedCount ?? 0,
    notificationLogs: notificationLogs.deletedCount ?? 0,
  };

  await AuditLog.create({
    event: 'admin.pipeline_reset',
    userId: options.userId,
    metadata: { deleted, clearedQueues },
  });

  return { deleted, clearedQueues };
}
