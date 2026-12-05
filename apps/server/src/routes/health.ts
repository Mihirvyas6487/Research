import { Router, type Router as ExpressRouter } from 'express';
import { isMongoReady } from '../config/db.js';
import { isRedisReady } from '../config/redis.js';

export const healthRouter: ExpressRouter = Router();

healthRouter.get('/', (_req, res) => {
  res.json({ status: 'ok', service: 'painradar-server', timestamp: new Date().toISOString() });
});

healthRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'painradar-server', timestamp: new Date().toISOString() });
});

healthRouter.get('/ready', async (_req, res) => {
  const mongo = isMongoReady();
  const redis = await isRedisReady();
  const ready = mongo && redis;

  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    checks: { mongo, redis },
  });
});
