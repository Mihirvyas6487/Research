import { Redis } from 'ioredis';
import { logger } from './logger.js';

let redisClient: Redis | null = null;

export function getRedis(url?: string): Redis {
  if (redisClient) return redisClient;
  const targetUrl = url || process.env.REDIS_URL || 'redis://localhost:6379';
  redisClient = new Redis(targetUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
  });
  redisClient.on('error', (err) => {
    logger.error({ err }, 'Redis client error');
  });
  return redisClient;
}

export async function isRedisReady(): Promise<boolean> {
  try {
    const client = getRedis();
    if (client.status === 'wait') {
      await client.connect();
    }
    const pong = await client.ping();
    return pong === 'PONG';
  } catch {
    return false;
  }
}

export async function closeRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
  }
}
