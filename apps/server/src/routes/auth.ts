import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router, type Response, type Router as ExpressRouter } from 'express';
import { LoginRequestSchema, VerifyTotpSchema, type AuthUser } from '@painradar/shared';
import { getEnv } from '../config/env.js';
import { AuditLog, User, type IUser } from '@painradar/db';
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
import { buildOtpAuthUri, generateTotpSecret, verifyTotpCode } from '../utils/totp.js';

export const authRouter: ExpressRouter = Router();

const REFRESH_COOKIE_NAME = 'pr_refresh';
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;
const REMEMBER_ME_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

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

function setAuthCookies(
  res: Response,
  refreshToken: string,
  csrfToken: string,
  rememberMe = false,
): void {
  const isProd = getEnv().NODE_ENV === 'production';
  const sameSite = isProd ? ('none' as const) : ('lax' as const);
  const maxAgeOpt = rememberMe ? { maxAge: REMEMBER_ME_MAX_AGE_MS } : {};
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite,
    path: '/api/v1/auth',
    ...maxAgeOpt,
  });
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: isProd,
    sameSite,
    path: '/',
    ...maxAgeOpt,
  });
}

function clearAuthCookies(res: Response): void {
  const isProd = getEnv().NODE_ENV === 'production';
  const sameSite = isProd ? ('none' as const) : ('lax' as const);
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: isProd,
    sameSite,
    path: '/api/v1/auth',
  });
  res.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    secure: isProd,
    sameSite,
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
    const { email, password, totpCode, rememberMe } = req.body as {
      email: string;
      password: string;
      totpCode?: string;
      rememberMe?: boolean;
    };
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

    if (user.totpSecret) {
      if (!totpCode) {
        throw new AppError(401, 'TOTP_REQUIRED', 'Two-factor authentication code is required');
      }
      if (!verifyTotpCode(user.totpSecret, totpCode)) {
        await AuditLog.create({
          event: 'auth.totp_failed',
          userId: user._id,
          email: user.email,
          ip: req.ip,
        });
        throw new AppError(401, 'INVALID_TOTP', 'Invalid two-factor authentication code');
      }
    }

    const persistSession = Boolean(rememberMe);
    const family = crypto.randomUUID();
    const accessToken = signAccessToken(String(user._id), user.role);
    const refreshToken = signRefreshToken(String(user._id), family, persistSession);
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

    setAuthCookies(res, refreshToken, csrfToken, persistSession);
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

    const persistSession = Boolean(payload.rememberMe);
    const nextAccessToken = signAccessToken(String(user._id), user.role);
    const nextRefreshToken = signRefreshToken(
      String(user._id),
      user.refreshTokenFamily,
      persistSession,
    );
    const nextCsrfToken = generateCsrfToken();

    user.refreshTokenHash = hashToken(nextRefreshToken);
    await user.save();

    setAuthCookies(res, nextRefreshToken, nextCsrfToken, persistSession);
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

authRouter.post('/logout-all', requireAuth, requireCsrf, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.user?.id) {
      await User.updateOne(
        { _id: req.user.id },
        { $unset: { refreshTokenHash: 1, refreshTokenFamily: 1 } },
      );
      await AuditLog.create({
        event: 'auth.logout_all',
        userId: req.user.id,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });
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

authRouter.post('/totp/setup', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = await User.findById(req.user?.id);
    if (!user) {
      throw new AppError(401, 'UNAUTHORIZED', 'User not found');
    }
    const secret = generateTotpSecret();
    const otpauthUrl = buildOtpAuthUri(user.email, secret);
    res.json({ secret, otpauthUrl });
  } catch (err) {
    next(err);
  }
});

authRouter.post(
  '/totp/verify',
  requireAuth,
  validateBody(VerifyTotpSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { code, secret } = req.body as { code: string; secret?: string };
      if (!secret || !verifyTotpCode(secret, code)) {
        throw new AppError(400, 'INVALID_TOTP', 'Invalid TOTP verification code');
      }
      await User.updateOne({ _id: req.user!.id }, { $set: { totpSecret: secret } });
      await AuditLog.create({ event: 'auth.totp_enabled', userId: req.user!.id });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

authRouter.post('/totp/disable', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    await User.updateOne({ _id: req.user!.id }, { $unset: { totpSecret: 1 } });
    await AuditLog.create({ event: 'auth.totp_disabled', userId: req.user!.id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
