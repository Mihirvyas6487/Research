import { GeminiGateway, runFilterAudit } from '@painradar/worker';
import { Queue } from 'bullmq';
import { Router, type Router as ExpressRouter } from 'express';
import { getEnv } from '../config/env.js';
import { logger } from '../config/logger.js';
import { getRedis } from '../config/redis.js';
import { requireAuth } from '../middleware/auth.js';

export const extractionRouter: ExpressRouter = Router();
extractionRouter.use(requireAuth);

extractionRouter.post('/audit-filtered', async (_req, res, next) => {
  try {
    const env = getEnv();
    const redis = getRedis(env.REDIS_URL);
    const extractQueue = new Queue('extract', { connection: redis });
    const gateway = new GeminiGateway({
      redis,
      apiKey: env.GEMINI_API_KEY,
      defaultModel: env.LLM_MODEL,
      defaultTier: env.LLM_TIER,
      extractQueue,
    });

    const result = await runFilterAudit({ gateway, logger, sampleSize: 20 });
    await extractQueue.close();
    res.json({ result });
  } catch (err) {
    next(err);
  }
});
