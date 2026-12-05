import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { getEnv } from '../config/env.js';

export interface AccessTokenPayload {
  sub: string;
  role: 'owner';
}

export interface RefreshTokenPayload {
  sub: string;
  family: string;
  jti: string;
  rememberMe?: boolean;
}

export function signAccessToken(userId: string, role: 'owner'): string {
  const env = getEnv();
  return jwt.sign({ sub: userId, role } satisfies AccessTokenPayload, env.JWT_ACCESS_SECRET, {
    expiresIn: '15m',
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const env = getEnv();
  return jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
}

export function signRefreshToken(userId: string, family: string, rememberMe = false): string {
  const env = getEnv();
  const jti = crypto.randomUUID();
  return jwt.sign(
    { sub: userId, family, jti, rememberMe } satisfies RefreshTokenPayload,
    env.JWT_REFRESH_SECRET,
    { expiresIn: rememberMe ? '30d' : '1d' },
  );
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const env = getEnv();
  return jwt.verify(token, env.JWT_REFRESH_SECRET) as RefreshTokenPayload;
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString('hex');
}
