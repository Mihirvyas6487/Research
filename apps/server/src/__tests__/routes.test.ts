import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { signAccessToken } from '../utils/tokens.js';

vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(() => ({
    add: vi.fn(async () => ({ id: 'job-1' })),
    close: vi.fn(async () => undefined),
  })),
}));

vi.mock('../config/db.js', () => ({
  connectMongo: vi.fn(),
  disconnectMongo: vi.fn(),
  isMongoReady: vi.fn(() => true),
}));

vi.mock('../config/redis.js', () => ({
  getRedis: vi.fn(() => ({ status: 'ready' })),
  isRedisReady: vi.fn(async () => true),
  closeRedis: vi.fn(),
}));

const sampleItem = {
  _id: '507f1f77bcf86cd799439022',
  source: 'hn',
  externalId: '41000001',
  url: 'https://news.ycombinator.com/item?id=41000001',
  title: 'Ask HN: Tool for reconciling payouts?',
  body: 'We do this manually every week.',
  topComments: [{ text: 'Same pain here', score: 5 }],
  score: 42,
  commentCount: 15,
  createdAtSource: new Date('2026-12-01T10:00:00.000Z'),
  fetchedAt: new Date('2026-12-01T11:00:00.000Z'),
  communityLabel: 'ask_hn',
  contentHash: 'abc123',
  status: 'queued_for_extraction',
  signalScore: 4.8,
  signalMatches: ['we do this manually'],
};

vi.mock('@painradar/db', () => ({
  User: {},
  AuditLog: { create: vi.fn() },
  Source: {
    find: vi.fn(() => ({
      sort: () => ({
        lean: async () => [{ name: 'hn', enabled: true, lastStatus: 'ok' }],
      }),
    })),
  },
  WatchTarget: {
    find: vi.fn(() => ({
      sort: () => ({
        lean: async () => [
          {
            _id: '507f1f77bcf86cd799439033',
            sourceName: 'hn',
            type: 'tag',
            value: 'ask_hn',
            enabled: true,
            frequencyMinutes: 360,
            createdAt: new Date('2026-12-01T00:00:00.000Z'),
          },
        ],
      }),
    })),
    countDocuments: vi.fn(async () => 1),
    updateOne: vi.fn(async () => ({ upsertedCount: 1 })),
  },
  Item: {
    find: vi.fn(() => ({
      sort: () => ({
        limit: () => ({
          lean: async () => [sampleItem],
        }),
      }),
    })),
    findOne: vi.fn(() => ({
      lean: async () => null,
    })),
    create: vi.fn(async (doc: Record<string, unknown>) => ({ _id: '507f1f77bcf86cd799439044', ...doc })),
    countDocuments: vi.fn(async () => 1),
    aggregate: vi.fn(async () => [{ _id: 'hn', count: 1 }]),
  },
  JobRun: {
    find: vi.fn(() => ({
      sort: () => ({
        limit: () => ({
          lean: async () => [],
        }),
      }),
    })),
  },
}));

import { createApp } from '../app.js';

describe('Module 2 API Routes', () => {
  let app: ReturnType<typeof createApp>;
  let authHeader: string;

  beforeAll(() => {
    process.env.NODE_ENV = 'test';
    process.env.MONGO_URI = 'mongodb://localhost:27017/test';
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-minimum-32-characters';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-minimum-32-characters';
    process.env.CLIENT_ORIGIN = 'http://localhost:5173';
    app = createApp({ enableBullBoard: false });
    authHeader = `Bearer ${signAccessToken('507f1f77bcf86cd799439011', 'owner')}`;
  });

  it('lists sources, targets, items, and dashboard summary when authenticated', async () => {
    const sourcesRes = await request(app).get('/api/v1/sources').set('Authorization', authHeader);
    expect(sourcesRes.status).toBe(200);
    expect(sourcesRes.body.sources[0].name).toBe('hn');

    const targetsRes = await request(app).get('/api/v1/targets').set('Authorization', authHeader);
    expect(targetsRes.status).toBe(200);
    expect(targetsRes.body.targets[0].value).toBe('ask_hn');

    const itemsRes = await request(app).get('/api/v1/items').set('Authorization', authHeader);
    expect(itemsRes.status).toBe(200);
    expect(itemsRes.body.items[0].signalScore).toBe(4.8);
    expect(itemsRes.body.nextCursor).toBeNull();

    const dashRes = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', authHeader);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.itemsLast7d).toBe(1);
  });

  it('imports manual paste and CSV items and bulk-creates watch targets', async () => {
    const pasteRes = await request(app)
      .post('/api/v1/items/import')
      .set('Authorization', authHeader)
      .send({
        mode: 'paste',
        title: 'G2 Review Pain',
        text: 'We do this manually every week because export is broken.',
        sourceLabel: 'G2',
      });
    expect(pasteRes.status).toBe(201);
    expect(pasteRes.body.createdCount).toBe(1);

    const bulkRes = await request(app)
      .post('/api/v1/targets/bulk')
      .set('Authorization', authHeader)
      .send({
        sourceName: 'stackexchange',
        type: 'site',
        lines: 'workplace\nstartups',
        frequencyMinutes: 360,
      });
    expect(bulkRes.status).toBe(201);
    expect(bulkRes.body.totalLines).toBe(2);
    expect(bulkRes.body.createdCount).toBe(2);
  });
});
