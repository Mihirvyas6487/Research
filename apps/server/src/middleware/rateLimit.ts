import type { NextFunction, Request, Response } from 'express';
import { getRedis } from '../config/redis.js';
import { AppError } from '../utils/errors.js';

interface RateLimitOptions {
  keyPrefix: string;
  maxRequests: number;
  windowSeconds: number;
}

export function createRateLimiter(options: RateLimitOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const redis = getRedis();
      if (redis.status === 'wait') {
        await redis.connect();
      }
      const identifier = req.ip || 'unknown';
      const key = `ratelimit:${options.keyPrefix}:${identifier}`;
      const count = await redis.incr(key);
      if (count === 1) {
        await redis.expire(key, options.windowSeconds);
      }
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - count)));

      if (count > options.maxRequests) {
        next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.'));
        return;
      }
      next();
    } catch {
      // Fail open if Redis is temporarily unavailable during startup
      next();
    }
  };
}
