import { Queue, Worker } from 'bullmq';
import dotenv from 'dotenv';
import { Redis } from 'ioredis';
import mongoose from 'mongoose';
import pino from 'pino';
import { GoogleSheetsConnector } from './connectors/googlesheets.js';
import { HackerNewsConnector } from './connectors/hn.js';
import { StackExchangeConnector } from './connectors/stackexchange.js';
import type { Connector } from './connectors/types.js';
import { processFetchJob, type FetchJobPayload } from './jobs/fetchJob.js';
import { processFilterJob, type FilterJobPayload } from './jobs/filterJob.js';
import { enqueueDueTargets } from './jobs/scheduler.js';
import { getWorkerSummary } from './queues/registry.js';

dotenv.config({ path: '../../.env' });
dotenv.config();

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
});

async function main(): Promise<void> {
  const mongoUri = process.env.MONGO_URI;
  const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
  if (!mongoUri) {
    throw new Error('MONGO_URI is required for worker');
  }

  await mongoose.connect(mongoUri);
  logger.info('Worker connected to MongoDB');

  const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
  await redis.ping();
  logger.info('Worker connected to Redis');

  const fetchQueue = new Queue('fetch', { connection: redis });
  const filterQueue = new Queue('filter', { connection: redis });

  const connectors = new Map<string, Connector>();
  const hnConnector = new HackerNewsConnector({ redis });
  const seConnector = new StackExchangeConnector();
  const sheetsConnector = new GoogleSheetsConnector();
  connectors.set(hnConnector.name, hnConnector);
  connectors.set(seConnector.name, seConnector);
  connectors.set(sheetsConnector.name, sheetsConnector);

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
      await processFilterJob(job.data, logger);
    },
    { connection: redis, concurrency: 5 },
  );

  fetchWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Fetch job failed');
  });
  filterWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Filter job failed');
  });

  // Run scheduler every 5 minutes
  const schedulerInterval = setInterval(() => {
    void enqueueDueTargets(fetchQueue, logger).catch((err) => {
      logger.error({ err }, 'Scheduler tick failed');
    });
  }, 5 * 60 * 1000);

  const summary = getWorkerSummary(new Date());
  logger.info({ queues: summary.queues }, 'PainRadar worker ready');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down worker');
    clearInterval(schedulerInterval);
    await fetchWorker.close();
    await filterWorker.close();
    await fetchQueue.close();
    await filterQueue.close();
    await redis.quit();
    await mongoose.disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error({ err }, 'Fatal worker startup error');
  process.exit(1);
});
