import dotenv from 'dotenv';
import { Redis } from 'ioredis';
import mongoose from 'mongoose';
import pino from 'pino';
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

  const summary = getWorkerSummary(new Date());
  logger.info({ queues: summary.queues }, 'PainRadar worker ready');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down worker');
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
