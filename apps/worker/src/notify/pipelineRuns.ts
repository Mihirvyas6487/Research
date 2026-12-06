import {
  PipelineRun,
  type IPipelineRun,
  type PipelineJobType,
  type PipelineRunCounts,
  type PipelineTrigger,
} from '@painradar/db';
import type { Redis } from 'ioredis';
import { defaultEmailCoordinator } from './emailService.js';

export async function startPipelineRun(
  trigger: PipelineTrigger,
  jobType: PipelineJobType,
): Promise<IPipelineRun> {
  return PipelineRun.create({
    trigger,
    jobType,
    startedAt: new Date(),
    status: 'running',
    counts: {
      fetchedBySource: {},
      passedFilter: 0,
      extracted: 0,
      painRecords: 0,
      failedExtractions: 0,
      clustersCreatedOrChanged: 0,
      newlyEligibleClusters: 0,
      briefsAnalyzed: 0,
      llmCallsUsed: 0,
    },
    errorMessages: [],
  });
}

export async function finishPipelineRun(
  runId: string,
  params: {
    status: 'completed' | 'failed';
    counts?: Partial<PipelineRunCounts>;
    errors?: string[];
  },
): Promise<IPipelineRun | null> {
  const finishedAt = new Date();
  const existing = await PipelineRun.findById(runId);
  if (!existing) return null;

  const mergedCounts: PipelineRunCounts = {
    fetchedBySource: params.counts?.fetchedBySource ?? existing.counts?.fetchedBySource ?? {},
    passedFilter: params.counts?.passedFilter ?? existing.counts?.passedFilter ?? 0,
    extracted: params.counts?.extracted ?? existing.counts?.extracted ?? 0,
    painRecords: params.counts?.painRecords ?? existing.counts?.painRecords ?? 0,
    failedExtractions: params.counts?.failedExtractions ?? existing.counts?.failedExtractions ?? 0,
    clustersCreatedOrChanged:
      params.counts?.clustersCreatedOrChanged ?? existing.counts?.clustersCreatedOrChanged ?? 0,
    newlyEligibleClusters:
      params.counts?.newlyEligibleClusters ?? existing.counts?.newlyEligibleClusters ?? 0,
    briefsAnalyzed: params.counts?.briefsAnalyzed ?? existing.counts?.briefsAnalyzed ?? 0,
    llmCallsUsed: params.counts?.llmCallsUsed ?? existing.counts?.llmCallsUsed ?? 0,
  };

  existing.finishedAt = finishedAt;
  existing.status = params.status;
  existing.counts = mergedCounts;
  if (params.errors && params.errors.length > 0) {
    existing.errorMessages = params.errors;
  }
  await existing.save();

  const durationSeconds = Math.max(
    0,
    Math.round((finishedAt.getTime() - existing.startedAt.getTime()) / 1000),
  );

  const fetchedTotal = Object.values(mergedCounts.fetchedBySource).reduce((a, b) => a + b, 0);
  const summaryLines = [
    `Status: ${params.status} (${durationSeconds}s)`,
    `Fetched: ${fetchedTotal} | Passed filter: ${mergedCounts.passedFilter} | Extracted: ${mergedCounts.extracted} | Pain records: ${mergedCounts.painRecords}`,
    `Failed extractions: ${mergedCounts.failedExtractions} | Clusters changed: ${mergedCounts.clustersCreatedOrChanged} | Newly eligible: ${mergedCounts.newlyEligibleClusters}`,
    `Briefs analyzed: ${mergedCounts.briefsAnalyzed} | LLM calls used: ${mergedCounts.llmCallsUsed}`,
  ];

  if (existing.trigger === 'scheduled') {
    await defaultEmailCoordinator.enqueueEvent(
      {
        eventKey: `pipeline-run:${String(existing._id)}`,
        eventType: 'pipelineRunFinished',
        title: `Scheduled pipeline run ${params.status}`,
        summaryLines,
        linkPath: '/',
      },
      { flushImmediately: true },
    );
  } else {
    await defaultEmailCoordinator.enqueueEvent({
      eventKey: `manual-job:${String(existing._id)}`,
      eventType: 'longManualJobFinished',
      title: `Manual ${existing.jobType} ${params.status}`,
      summaryLines,
      linkPath: existing.jobType === 'brain_run' ? '/brain' : '/clusters',
      durationSeconds,
    });
  }

  return existing;
}

export async function initBatchPipelineRun(
  jobType: Extract<PipelineJobType, 'brain_run' | 'golden_set'>,
  totalJobs: number,
  redis: Redis,
): Promise<IPipelineRun> {
  const run = await startPipelineRun('manual', jobType);
  await redis.set(`pipeline:batch:remaining:${String(run._id)}`, String(totalJobs), 'EX', 86400);
  return run;
}

export async function recordBatchJobCompletion(
  runId: string,
  redis: Redis,
  delta: Partial<Omit<PipelineRunCounts, 'fetchedBySource'>>,
  error?: string,
): Promise<void> {
  const incOps: Record<string, number> = {};
  for (const [k, v] of Object.entries(delta)) {
    if (typeof v === 'number' && v !== 0) {
      incOps[`counts.${k}`] = v;
    }
  }
  const update: Record<string, unknown> = {};
  if (Object.keys(incOps).length > 0) update.$inc = incOps;
  if (error) update.$push = { errorMessages: error };
  if (Object.keys(update).length > 0) {
    await PipelineRun.updateOne({ _id: runId }, update);
  }

  const remaining = await redis.decr(`pipeline:batch:remaining:${runId}`);
  if (remaining <= 0) {
    await redis.del(`pipeline:batch:remaining:${runId}`);
    const doc = await PipelineRun.findById(runId).lean();
    await finishPipelineRun(runId, {
      status: doc && doc.errorMessages?.length > 0 ? 'failed' : 'completed',
    });
  }
}
