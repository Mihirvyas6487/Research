import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { Queue } from 'bullmq';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { getEnv } from './config/env.js';
import { logger } from './config/logger.js';
import { getRedis } from './config/redis.js';
import { requireAuth } from './middleware/auth.js';
import { adminRouter } from './routes/admin.js';
import { authRouter } from './routes/auth.js';
import { brainRouter } from './routes/brain.js';
import { clustersRouter } from './routes/clusters.js';
import { dashboardRouter } from './routes/dashboard.js';
import { exportRouter } from './routes/export.js';
import { extractionRouter } from './routes/extraction.js';
import { goldenSetRouter } from './routes/goldenSet.js';
import { healthRouter } from './routes/health.js';
import { itemsRouter } from './routes/items.js';
import { jobsRouter } from './routes/jobs.js';
import { alertRulesRouter, notificationsRouter, pushRouter } from './routes/notifications.js';
import { painPointsRouter } from './routes/painPoints.js';
import { problemLogRouter } from './routes/problemLog.js';
import { savedSearchesRouter, searchRouter } from './routes/search.js';
import { llmRouter, settingsRouter } from './routes/settings.js';
import { sourcesRouter } from './routes/sources.js';
import { targetsRouter } from './routes/targets.js';
import { AppError, errorHandler } from './utils/errors.js';

export function createApp(options?: { enableBullBoard?: boolean }): Express {
  const env = getEnv();
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(
    pinoHttp({
      logger,
      autoLogging: env.NODE_ENV !== 'test',
    }),
  );

  // Health & Readiness (unauthenticated for Docker/Nginx probes)
  app.use('/', healthRouter);

  // REST API v1
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/sources', sourcesRouter);
  app.use('/api/v1/targets', targetsRouter);
  app.use('/api/v1/items', itemsRouter);
  app.use('/api/v1/pain-points', painPointsRouter);
  app.use('/api/v1/clusters', clustersRouter);
  app.use('/api/v1/log', problemLogRouter);
  app.use('/api/v1/search', searchRouter);
  app.use('/api/v1/saved-searches', savedSearchesRouter);
  app.use('/api/v1/export', exportRouter);
  app.use('/api/v1/golden-set', goldenSetRouter);
  app.use('/api/v1/brain', brainRouter);
  app.use('/api/brain', brainRouter);
  app.use('/api/v1/extraction', extractionRouter);
  app.use('/api/extraction', extractionRouter);
  app.use('/api/v1/notifications', notificationsRouter);
  app.use('/api/v1/alert-rules', alertRulesRouter);
  app.use('/api/v1/push', pushRouter);
  app.use('/api/v1/settings', settingsRouter);
  app.use('/api/v1/llm', llmRouter);
  app.use('/api/v1', adminRouter);
  app.use('/api/v1/dashboard', dashboardRouter);
  app.use('/api/v1/jobs', jobsRouter);

  // Bull Board behind auth
  if (options?.enableBullBoard !== false && env.NODE_ENV !== 'test') {
    const serverAdapter = new ExpressAdapter();
    serverAdapter.setBasePath('/api/v1/admin/queues');
    const connection = getRedis(env.REDIS_URL);
    const defaultQueues = ['fetch', 'filter', 'extract', 'cluster', 'notify', 'digest'].map(
      (name) => new BullMQAdapter(new Queue(name, { connection })),
    );
    createBullBoard({
      queues: defaultQueues,
      serverAdapter,
    });
    app.use('/api/v1/admin/queues', requireAuth, serverAdapter.getRouter());
  }

  app.use((_req, _res, next) => {
    next(new AppError(404, 'NOT_FOUND', 'Endpoint not found'));
  });

  app.use(errorHandler);
  return app;
}
