import { Cluster, Item, LlmUsage, PainRecord, Settings } from '@painradar/db';
import {
  finishPipelineRun,
  recordBatchJobCompletion,
  startPipelineRun,
} from './notify/pipelineRuns.js';
import { Queue, Worker } from 'bullmq';
import dotenv from 'dotenv';
import { Redis } from 'ioredis';
import mongoose from 'mongoose';
import pino from 'pino';
export {
  GeminiGateway,
  GatewayHttpError,
  QuotaPausedError,
  PrivateInputRefusedError,
  getPacificDateKey,
  PAUSE_UNTIL_KEY,
  PAUSE_REASON_KEY,
  requireLlmModel,
} from './llm/gateway.js';
export { processExtractJob } from './jobs/extractJob.js';
export { processBrainJob } from './jobs/brainJob.js';
export { processClusterJob } from './jobs/clusterJob.js';
export { simulateClustering } from './clustering/similarity.js';
export { runFilterAudit } from './jobs/filterAuditJob.js';
export { buildClusterDossier } from './brain/dossier.js';
export {
  EmailNotificationCoordinator,
  defaultEmailCoordinator,
  renderEmailContent,
  type EmailEventInput,
  type EmailEventType,
} from './notify/emailService.js';
export { createEmailProvider, getEmailConfigStatus } from './notify/emailProvider.js';
export {
  startPipelineRun,
  finishPipelineRun,
  initBatchPipelineRun,
  recordBatchJobCompletion,
} from './notify/pipelineRuns.js';
export {
  runPhase3ForBrief,
  runSpeculativeConceptsDryRun,
  validateConceptsOutput,
  validateAndNormalizeCriticOutput,
  validateValidationPlanOutput,
  validateEvidencePlanOutput,
  detectSolutionWordWarnings,
  checkConceptsOverlap,
} from './brain/phase3.js';
export {
  verifyV2Quote,
  verifyV2QuoteWithDetails,
  verifyEvidenceQuote,
  normalizeForQuoteMatch,
  trimQuoteTo40Words,
  containsPurchaseLanguage,
  isFirstPersonStatement,
} from './llm/evidence.js';
export { decodeHtmlEntities, stripHtmlToText, computeContentHash } from './utils/hash.js';
export { loadPrompt } from './llm/promptRegistry.js';
export {
  StackExchangeConnector,
  DEFAULT_STACKEXCHANGE_TARGETS,
  ensureDefaultStackExchangeTargets,
} from './connectors/stackexchange.js';
export {
  AppStoreConnector,
  DEFAULT_APPSTORE_TARGETS,
  ensureDefaultAppStoreTargets,
  parseAppStoreTarget,
} from './connectors/appstore.js';
export {
  DiscourseConnector,
  DEFAULT_DISCOURSE_TARGETS,
  ensureDefaultDiscourseTargets,
  normalizeDiscourseEndpoint,
  parseRssFeedItems,
} from './connectors/discourse.js';
export {
  CfpbConnector,
  DEFAULT_CFPB_TARGETS,
  ensureDefaultCfpbTargets,
  parseCfpbTarget,
} from './connectors/cfpb.js';
export {
  YouTubeConnector,
  DEFAULT_YOUTUBE_TARGETS,
  ensureDefaultYouTubeTargets,
} from './connectors/youtube.js';
export {
  BlueskyConnector,
  DEFAULT_BLUESKY_TARGETS,
  ensureDefaultBlueskyTargets,
  atUriToBskyUrl,
} from './connectors/bluesky.js';
import { AppStoreConnector, ensureDefaultAppStoreTargets } from './connectors/appstore.js';
import { BlueskyConnector, ensureDefaultBlueskyTargets } from './connectors/bluesky.js';
import { CfpbConnector, ensureDefaultCfpbTargets } from './connectors/cfpb.js';
import { DiscourseConnector, ensureDefaultDiscourseTargets } from './connectors/discourse.js';
import { GoogleSheetsConnector } from './connectors/googlesheets.js';
import { HackerNewsConnector } from './connectors/hn.js';
import {
  StackExchangeConnector,
  ensureDefaultStackExchangeTargets,
} from './connectors/stackexchange.js';
import { YouTubeConnector, ensureDefaultYouTubeTargets } from './connectors/youtube.js';
import type { Connector } from './connectors/types.js';
import { processBrainJob, type BrainJobPayload } from './jobs/brainJob.js';
import { processClusterJob } from './jobs/clusterJob.js';
import { processDigestJob } from './jobs/digestJob.js';
import { processExtractJob, type ExtractJobPayload } from './jobs/extractJob.js';
import { processFetchJob, type FetchJobPayload } from './jobs/fetchJob.js';
import { processFilterJob, type FilterJobPayload } from './jobs/filterJob.js';
import { processNotifyJob, type NotifyJobPayload } from './jobs/notifyJob.js';
import { processRetentionJob } from './jobs/retentionJob.js';
import { processRetryFailedJob } from './jobs/retryFailedJob.js';
import { enqueueDueTargets } from './jobs/scheduler.js';
import { GeminiGateway } from './llm/gateway.js';
import { getWorkerSummary } from './queues/registry.js';

dotenv.config({ path: '../../.env' });
dotenv.config();

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
});

export async function startWorker(options?: {
  skipMongoConnect?: boolean;
}): Promise<() => Promise<void>> {
  const mongoUri = process.env.MONGO_URI;
  const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
  if (!mongoUri) {
    throw new Error('MONGO_URI is required for worker');
  }

  if (!options?.skipMongoConnect && mongoose.connection.readyState !== 1) {
    await mongoose.connect(mongoUri);
    logger.info('Worker connected to MongoDB');
  }

  const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
  await redis.ping();
  logger.info('Worker connected to Redis');

  const fetchQueue = new Queue('fetch', { connection: redis });
  const filterQueue = new Queue('filter', { connection: redis });
  const extractQueue = new Queue('extract', { connection: redis });
  const clusterQueue = new Queue('cluster', { connection: redis });
  const notifyQueue = new Queue('notify', { connection: redis });
  const digestQueue = new Queue('digest', { connection: redis });
  const retentionQueue = new Queue('retention', { connection: redis });
  const brainQueue = new Queue('brain', { connection: redis });
  const gateway = new GeminiGateway({ redis, extractQueue });
  await gateway.syncQueuePauseState();
  await Promise.all([
    ensureDefaultStackExchangeTargets(),
    ensureDefaultAppStoreTargets(),
    ensureDefaultDiscourseTargets(),
    ensureDefaultCfpbTargets(),
    ensureDefaultYouTubeTargets(),
    ensureDefaultBlueskyTargets(),
  ]);

  const connectors = new Map<string, Connector>();
  const hnConnector = new HackerNewsConnector({ redis });
  const seConnector = new StackExchangeConnector();
  const sheetsConnector = new GoogleSheetsConnector();
  const appStoreConnector = new AppStoreConnector({ redis });
  const discourseConnector = new DiscourseConnector({ redis });
  const cfpbConnector = new CfpbConnector({ redis });
  const youtubeConnector = new YouTubeConnector({ redis });
  const blueskyConnector = new BlueskyConnector({ redis });
  connectors.set(hnConnector.name, hnConnector);
  connectors.set(seConnector.name, seConnector);
  connectors.set(sheetsConnector.name, sheetsConnector);
  connectors.set(appStoreConnector.name, appStoreConnector);
  connectors.set(discourseConnector.name, discourseConnector);
  connectors.set(cfpbConnector.name, cfpbConnector);
  connectors.set(youtubeConnector.name, youtubeConnector);
  connectors.set(blueskyConnector.name, blueskyConnector);

  const fetchWorker = new Worker<FetchJobPayload>(
    'fetch',
    async (job) => {
      await processFetchJob(job.data, { connectors, filterQueue, logger });
    },
    { connection: redis, concurrency: 2 },
  );

  const filterWorker = new Worker<FilterJobPayload>(
    'filter',
    async (job) => {
      await processFilterJob(job.data, logger, extractQueue);
    },
    { connection: redis, concurrency: 5 },
  );

  const extractWorker = new Worker<ExtractJobPayload>(
    'extract',
    async (job) => {
      try {
        await processExtractJob(job.data, { gateway, extractQueue, logger });
        if (job.data.pipelineRunId) {
          await recordBatchJobCompletion(job.data.pipelineRunId, redis, { extracted: 1 });
        }
      } catch (err) {
        if (job.data.pipelineRunId) {
          const msg = err instanceof Error ? err.message : String(err);
          await recordBatchJobCompletion(
            job.data.pipelineRunId,
            redis,
            { failedExtractions: 1 },
            msg,
          );
        }
        throw err;
      }
    },
    { connection: redis, concurrency: 1 },
  );

  const clusterWorker = new Worker(
    'cluster',
    async (job) => {
      const isScheduled = job.name === 'nightly-cluster';
      const run = await startPipelineRun(
        isScheduled ? 'scheduled' : 'manual',
        isScheduled ? 'scheduled_cycle' : 'clustering',
      );
      try {
        const res = await processClusterJob({ logger });
        const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const [sourceAgg, passedFilter, extracted, failedExtractions, painRecords, usageAgg] =
          await Promise.all([
            Item.aggregate<{ _id: string; count: number }>([
              { $match: { createdAt: { $gte: since24h } } },
              { $group: { _id: '$source', count: { $sum: 1 } } },
            ]),
            Item.countDocuments({
              createdAt: { $gte: since24h },
              status: { $in: ['queued_for_extraction', 'extracted', 'extraction_failed'] },
            }),
            Item.countDocuments({ createdAt: { $gte: since24h }, status: 'extracted' }),
            Item.countDocuments({ createdAt: { $gte: since24h }, status: 'extraction_failed' }),
            PainRecord.countDocuments({ createdAt: { $gte: since24h }, isLatest: true }),
            LlmUsage.aggregate<{ totalCalls: number }>([
              { $match: { createdAt: { $gte: since24h } } },
              { $group: { _id: null, totalCalls: { $sum: '$requests' } } },
            ]),
          ]);

        const fetchedBySource: Record<string, number> = {};
        for (const row of sourceAgg) {
          fetchedBySource[row._id] = row.count;
        }

        await finishPipelineRun(String(run._id), {
          status: 'completed',
          counts: {
            fetchedBySource,
            passedFilter,
            extracted,
            painRecords,
            failedExtractions,
            clustersCreatedOrChanged: res.clustersCreated + res.clustersUpdated,
            newlyEligibleClusters: res.newlyEligibleClusters,
            llmCallsUsed: usageAgg[0]?.totalCalls ?? 0,
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await finishPipelineRun(String(run._id), { status: 'failed', errors: [msg] });
        throw err;
      }
    },
    { connection: redis, concurrency: 1 },
  );

  const notifyWorker = new Worker<NotifyJobPayload>(
    'notify',
    async (job) => {
      await processNotifyJob(job.data, { redis, logger });
    },
    { connection: redis, concurrency: 3 },
  );

  const digestWorker = new Worker(
    'digest',
    async () => {
      await processDigestJob(logger);
    },
    { connection: redis, concurrency: 1 },
  );

  const retentionWorker = new Worker(
    'retention',
    async (job) => {
      if (job.name === 'retry-failed-extractions') {
        await processRetryFailedJob({ extractQueue, brainQueue, logger });
        return;
      }
      if (job.name === 'nightly-brain') {
        const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
        if (!settings?.brainNightlyEnabled) {
          logger.info('Nightly brain job skipped (brainNightlyEnabled=false)');
          return;
        }
        const topK = settings.brainNightlyTopK ?? 5;
        const clusters = await Cluster.find().sort({ score: -1 }).limit(50).lean();
        let queued = 0;
        for (const c of clusters) {
          if (queued >= topK) break;
          await brainQueue.add(
            'analyze-cluster',
            { clusterId: String(c._id) },
            { jobId: `nightly-brain-${String(c._id)}-${new Date().toISOString().slice(0, 10)}` },
          );
          queued += 1;
        }
        logger.info({ queued }, 'Nightly brain analysis jobs enqueued');
        return;
      }
      await processRetentionJob(logger);
    },
    { connection: redis, concurrency: 1 },
  );

  const brainWorker = new Worker<BrainJobPayload>(
    'brain',
    async (job) => {
      try {
        await processBrainJob(job.data, { gateway, extractQueue, brainQueue, logger });
        if (job.data.pipelineRunId) {
          await recordBatchJobCompletion(job.data.pipelineRunId, redis, { briefsAnalyzed: 1 });
        }
      } catch (err) {
        if (job.data.pipelineRunId) {
          const msg = err instanceof Error ? err.message : String(err);
          await recordBatchJobCompletion(job.data.pipelineRunId, redis, {}, msg);
        }
        throw err;
      }
    },
    { connection: redis, concurrency: 1 },
  );

  await clusterQueue.add(
    'nightly-cluster',
    {},
    { repeat: { pattern: '0 2 * * *' }, jobId: 'nightly-cluster' },
  );

  await retentionQueue.add(
    'daily-retention',
    {},
    { repeat: { pattern: '0 3 * * *' }, jobId: 'daily-retention' },
  );

  await retentionQueue.add(
    'retry-failed-extractions',
    {},
    { repeat: { pattern: '0 4 * * *' }, jobId: 'retry-failed-extractions' },
  );

  await retentionQueue.add(
    'nightly-brain',
    {},
    { repeat: { pattern: '0 5 * * *' }, jobId: 'nightly-brain' },
  );

  await digestQueue.add(
    'weekly-digest',
    {},
    { repeat: { pattern: '0 9 * * 0' }, jobId: 'weekly-digest' },
  );

  fetchWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Fetch job failed');
  });
  filterWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Filter job failed');
  });
  extractWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Extract job failed');
  });

  // Run scheduler every 5 minutes
  const schedulerInterval = setInterval(() => {
    void enqueueDueTargets(fetchQueue, logger).catch((err) => {
      logger.error({ err }, 'Scheduler tick failed');
    });
  }, 5 * 60 * 1000);

  // Check persistent Redis pause/resume state every 2 minutes
  const quotaResumeInterval = setInterval(() => {
    void gateway.syncQueuePauseState().catch((err) => {
      logger.error({ err }, 'Quota resume check failed');
    });
  }, 2 * 60 * 1000);

  const summary = getWorkerSummary(new Date());
  logger.info({ queues: summary.queues }, 'PainRadar worker ready');

  return async () => {
    logger.info('Shutting down worker');
    clearInterval(schedulerInterval);
    clearInterval(quotaResumeInterval);
    await fetchWorker.close();
    await filterWorker.close();
    await extractWorker.close();
    await clusterWorker.close();
    await notifyWorker.close();
    await digestWorker.close();
    await retentionWorker.close();
    await brainWorker.close();
    await fetchQueue.close();
    await filterQueue.close();
    await extractQueue.close();
    await clusterQueue.close();
    await notifyQueue.close();
    await digestQueue.close();
    await retentionQueue.close();
    await brainQueue.close();
    await redis.quit();
    if (!options?.skipMongoConnect) {
      await mongoose.disconnect();
    }
  };
}

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('index.ts') || process.argv[1].endsWith('index.js'));

if (isDirectRun) {
  startWorker()
    .then((stopWorker) => {
      const shutdown = async (signal: string) => {
        logger.info({ signal }, 'Received shutdown signal');
        await stopWorker();
        process.exit(0);
      };
      process.on('SIGINT', () => void shutdown('SIGINT'));
      process.on('SIGTERM', () => void shutdown('SIGTERM'));
    })
    .catch((err) => {
      logger.error({ err }, 'Fatal worker startup error');
      process.exit(1);
    });
}
