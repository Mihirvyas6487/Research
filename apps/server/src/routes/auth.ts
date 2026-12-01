import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router, type Response, type Router as ExpressRouter } from 'express';
import { LoginRequestSchema, type AuthUser } from '@painradar/shared';
import { getEnv } from '../config/env.js';
import { AuditLog } from '../models/AuditLog.js';
import { User, type IUser } from '../models/User.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { CSRF_COOKIE_NAME, requireCsrf } from '../middleware/csrf.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';
import {
  generateCsrfToken,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/tokens.js';

export const authRouter: ExpressRouter = Router();

const REFRESH_COOKIE_NAME = 'pr_refresh';
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const REFRESH_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function toAuthUser(user: IUser): AuthUser {
  return {
    id: String(user._id),
    email: user.email,
    name: user.name,
    timezone: user.timezone,
    role: user.role,
    totpEnabled: Boolean(user.totpSecret),
  };
}

function setAuthCookies(res: Response, refreshToken: string, csrfToken: string): void {
  const isProd = getEnv().NODE_ENV === 'production';
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/api/v1/auth',
    maxAge: REFRESH_MAX_AGE_MS,
  });
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: REFRESH_MAX_AGE_MS,
  });
}

function clearAuthCookies(res: Response): void {
  const isProd = getEnv().NODE_ENV === 'production';
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/api/v1/auth',
  });
  res.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
  });
}

const loginRateLimit = createRateLimiter({
  keyPrefix: 'auth_login',
  maxRequests: 15,
  windowSeconds: 900,
});

authRouter.post('/login', loginRateLimit, validateBody(LoginRequestSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body as { email: string; password: string };
    const normalizedEmail = email.toLowerCase();
    const user = await User.findOne({ email: normalizedEmail });

    if (!user) {
      await AuditLog.create({
        event: 'auth.login_failed',
        email: normalizedEmail,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        metadata: { reason: 'user_not_found' },
      });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
      await AuditLog.create({
        event: 'auth.login_blocked_locked',
        userId: user._id,
        email: user.email,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError(423, 'ACCOUNT_LOCKED', 'Account is temporarily locked. Try again later.');
    }

    const passwordValid = await bcrypt.compare(password, user.passwordHash);
    if (!passwordValid) {
      const nextAttempts = (user.failedLoginAttempts || 0) + 1;
      user.failedLoginAttempts = nextAttempts;
      if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
        user.lockUntil = new Date(Date.now() + LOCK_DURATION_MS);
      }
      await user.save();

      await AuditLog.create({
        event: nextAttempts >= MAX_FAILED_ATTEMPTS ? 'auth.account_locked' : 'auth.login_failed',
        userId: user._id,
        email: user.email,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        metadata: { attempts: nextAttempts },
      });

      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const family = crypto.randomUUID();
    const accessToken = signAccessToken(String(user._id), user.role);
    const refreshToken = signRefreshToken(String(user._id), family);
    const csrfToken = generateCsrfToken();

    user.failedLoginAttempts = 0;
    user.lockUntil = undefined;
    user.refreshTokenFamily = family;
    user.refreshTokenHash = hashToken(refreshToken);
    await user.save();

    await AuditLog.create({
      event: 'auth.login_success',
      userId: user._id,
      email: user.email,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });

    setAuthCookies(res, refreshToken, csrfToken);
    res.json({ accessToken, user: toAuthUser(user) });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', requireCsrf, async (req, res, next) => {
  try {
    const token = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (!token) {
      throw new AppError(401, 'NO_REFRESH_TOKEN', 'Refresh token missing');
    }

    let payload;
    try {
      payload = verifyRefreshToken(token);
    } catch {
      clearAuthCookies(res);
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid or expired refresh token');
    }

    const user = await User.findById(payload.sub);
    if (!user || !user.refreshTokenHash || !user.refreshTokenFamily) {
      clearAuthCookies(res);
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Session is no longer active');
    }

    const incomingHash = hashToken(token);
    if (
      user.refreshTokenFamily !== payload.family ||
      user.refreshTokenHash !== incomingHash
    ) {
      // Refresh token reuse or family mismatch: revoke session
      user.refreshTokenHash = undefined;
      user.refreshTokenFamily = undefined;
      await user.save();
      clearAuthCookies(res);

      await AuditLog.create({
        event: 'auth.refresh_reuse_detected',
        userId: user._id,
        email: user.email,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError(401, 'TOKEN_REUSE_DETECTED', 'Session revoked due to token mismatch');
    }

    const nextAccessToken = signAccessToken(String(user._id), user.role);
    const nextRefreshToken = signRefreshToken(String(user._id), user.refreshTokenFamily);
    const nextCsrfToken = generateCsrfToken();

    user.refreshTokenHash = hashToken(nextRefreshToken);
    await user.save();

    setAuthCookies(res, nextRefreshToken, nextCsrfToken);
    res.json({ accessToken: nextAccessToken, user: toAuthUser(user) });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', requireCsrf, async (req, res, next) => {
  try {
    const token = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (token) {
      try {
        const payload = verifyRefreshToken(token);
        await User.updateOne(
          { _id: payload.sub },
          { $unset: { refreshTokenHash: 1, refreshTokenFamily: 1 } },
        );
      } catch {
        // Ignore invalid/expired token on logout
      }
    }
    clearAuthCookies(res);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = await User.findById(req.user?.id);
    if (!user) {
      throw new AppError(401, 'UNAUTHORIZED', 'User not found');
    }
    res.json({ user: toAuthUser(user) });
  } catch (err) {
    next(err);
  }
});
