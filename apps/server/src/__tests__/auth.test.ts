import bcrypt from 'bcryptjs';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock DB, Redis, User, AuditLog before importing app
const mockUsers = new Map<string, Record<string, unknown>>();
const mockAuditLogs: Record<string, unknown>[] = [];

vi.mock('../config/db.js', () => ({
  connectMongo: vi.fn(),
  disconnectMongo: vi.fn(),
  isMongoReady: vi.fn(() => true),
}));

vi.mock('../config/redis.js', () => ({
  getRedis: vi.fn(() => ({
    status: 'ready',
    connect: vi.fn(),
    incr: vi.fn(async () => 1),
    expire: vi.fn(async () => 1),
    ping: vi.fn(async () => 'PONG'),
  })),
  isRedisReady: vi.fn(async () => true),
  closeRedis: vi.fn(),
}));

function wrapUserDoc(raw: Record<string, unknown>) {
  return {
    ...raw,
    save: vi.fn(async function (this: Record<string, unknown>) {
      mockUsers.set(String(this.email), { ...this });
      return this;
    }),
  };
}

vi.mock('@painradar/db', () => ({
  User: {
    findOne: vi.fn(async ({ email }: { email: string }) => {
      const found = mockUsers.get(email);
      return found ? wrapUserDoc(found) : null;
    }),
    findById: vi.fn(async (id: string) => {
      for (const u of mockUsers.values()) {
        if (String(u._id) === id) return wrapUserDoc(u);
      }
      return null;
    }),
    updateOne: vi.fn(async ({ _id }: { _id: string }) => {
      for (const [k, u] of mockUsers.entries()) {
        if (String(u._id) === _id) {
          delete u.refreshTokenHash;
          delete u.refreshTokenFamily;
          mockUsers.set(k, u);
        }
      }
    }),
  },
  AuditLog: {
    create: vi.fn(async (entry: Record<string, unknown>) => {
      mockAuditLogs.push(entry);
      return entry;
    }),
  },
}));

import { createApp } from '../app.js';

describe('PainRadar Auth & Health API', () => {
  let app: ReturnType<typeof createApp>;
  let passwordHash: string;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.MONGO_URI = 'mongodb://localhost:27017/test';
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-minimum-32-characters';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-minimum-32-characters';
    process.env.CLIENT_ORIGIN = 'http://localhost:5173';

    passwordHash = await bcrypt.hash('FounderSecret123!', 4);
    app = createApp({ enableBullBoard: false });
  });

  beforeEach(() => {
    mockUsers.clear();
    mockAuditLogs.length = 0;
    mockUsers.set('founder1@example.com', {
      _id: '507f1f77bcf86cd799439011',
      email: 'founder1@example.com',
      passwordHash,
      name: 'Founder 1',
      timezone: 'UTC',
      role: 'owner',
      failedLoginAttempts: 0,
    });
  });

  it('returns /health and /ready ok', async () => {
    const healthRes = await request(app).get('/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe('ok');

    const readyRes = await request(app).get('/ready');
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.status).toBe('ready');
  });

  it('rejects unauthenticated GET /api/v1/auth/me', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('logs in, accesses /me, rotates refresh token, and logs out', async () => {
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'founder1@example.com', password: 'FounderSecret123!' });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.accessToken).toBeTypeOf('string');
    expect(loginRes.body.user.email).toBe('founder1@example.com');

    const cookies = loginRes.headers['set-cookie'] as unknown as string[];
    expect(cookies.some((c) => c.startsWith('pr_refresh='))).toBe(true);
    const csrfCookie = cookies.find((c) => c.startsWith('pr_csrf='));
    expect(csrfCookie).toBeDefined();
    const csrfToken = csrfCookie!.split(';')[0]!.split('=')[1]!;

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.name).toBe('Founder 1');

    // Refresh without CSRF fails
    const refreshNoCsrf = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookies);
    expect(refreshNoCsrf.status).toBe(403);

    // Refresh with CSRF succeeds and rotates
    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookies)
      .set('x-csrf-token', csrfToken);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.accessToken).toBeTypeOf('string');

    // Logout clears session
    const nextCookies = refreshRes.headers['set-cookie'] as unknown as string[];
    const nextCsrf = nextCookies.find((c) => c.startsWith('pr_csrf='))!.split(';')[0]!.split('=')[1]!;
    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', nextCookies)
      .set('x-csrf-token', nextCsrf);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.ok).toBe(true);
  });

  it('locks account after 5 failed login attempts', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'founder1@example.com', password: 'WrongPassword123!' });
      expect(res.status).toBe(401);
    }

    const lockedRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'founder1@example.com', password: 'FounderSecret123!' });
    expect(lockedRes.status).toBe(423);
    expect(lockedRes.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('sets session-only cookie when rememberMe is false and 30d persistent cookie when true, plus logout-all', async () => {
    const sessionLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'founder1@example.com', password: 'FounderSecret123!', rememberMe: false });
    expect(sessionLogin.status).toBe(200);
    const sessionCookies = sessionLogin.headers['set-cookie'] as unknown as string[];
    const sessionRefresh = sessionCookies.find((c) => c.startsWith('pr_refresh='))!;
    expect(sessionRefresh).toContain('HttpOnly');
    expect(sessionRefresh).not.toContain('Max-Age=');
    expect(sessionRefresh).not.toContain('Expires=');

    const persistentLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'founder1@example.com', password: 'FounderSecret123!', rememberMe: true });
    expect(persistentLogin.status).toBe(200);
    const persistentCookies = persistentLogin.headers['set-cookie'] as unknown as string[];
    const persistentRefresh = persistentCookies.find((c) => c.startsWith('pr_refresh='))!;
    expect(persistentRefresh).toContain('Max-Age=2592000');

    const csrfToken = persistentCookies
      .find((c) => c.startsWith('pr_csrf='))!
      .split(';')[0]!
      .split('=')[1]!;

    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', persistentCookies)
      .set('x-csrf-token', csrfToken);
    expect(refreshRes.status).toBe(200);
    const rotatedCookies = refreshRes.headers['set-cookie'] as unknown as string[];
    expect(rotatedCookies.find((c) => c.startsWith('pr_refresh='))).toContain('Max-Age=2592000');

    const nextCsrf = rotatedCookies
      .find((c) => c.startsWith('pr_csrf='))!
      .split(';')[0]!
      .split('=')[1]!;

    const logoutAllRes = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${refreshRes.body.accessToken}`)
      .set('Cookie', rotatedCookies)
      .set('x-csrf-token', nextCsrf);
    expect(logoutAllRes.status).toBe(200);
    expect(logoutAllRes.body.ok).toBe(true);
    expect(mockAuditLogs.some((l) => l.event === 'auth.logout_all')).toBe(true);
  });
});
