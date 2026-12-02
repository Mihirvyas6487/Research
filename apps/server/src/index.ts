import { startWorker } from '@painradar/worker';
import { createApp } from './app.js';
import { connectMongo, disconnectMongo } from './config/db.js';
import { getEnv } from './config/env.js';
import { logger } from './config/logger.js';
import { closeRedis, getRedis } from './config/redis.js';

async function main(): Promise<void> {
  const env = getEnv();
  await connectMongo(env.MONGO_URI);
  const redis = getRedis(env.REDIS_URL);
  if (redis.status === 'wait') {
    await redis.connect();
  }

  let stopWorker: (() => Promise<void>) | null = null;
  if (process.env.RUN_WORKER === 'true') {
    stopWorker = await startWorker({ skipMongoConnect: true });
    logger.info('Combined mode: BullMQ worker started inside API server process');
  }

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'PainRadar API server listening');
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down API server');
    if (stopWorker) {
      await stopWorker();
    }
    server.close(async () => {
      await disconnectMongo();
      await closeRedis();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error({ err }, 'Fatal server startup error');
  process.exit(1);
});
