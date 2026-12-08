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
  getRedis: vi.fn(() => ({
    status: 'ready',
    mget: vi.fn(async () => ['3', null, null]),
  })),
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
      select: () => ({
        lean: async () => [{ name: 'hn' }],
      }),
    })),
    countDocuments: vi.fn(async () => 8),
    updateOne: vi.fn(async () => ({ upsertedCount: 0 })),
    deleteOne: vi.fn(async () => ({ deletedCount: 0 })),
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
    })),
    countDocuments: vi.fn(async () => 1),
    updateOne: vi.fn(async () => ({ upsertedCount: 1 })),
    deleteMany: vi.fn(async () => ({ deletedCount: 0 })),
  },
  Item: {
    find: vi.fn(() => ({
      sort: () => ({
        limit: () => ({
          lean: async () => [sampleItem],
        }),
      }),
      select: () => ({
        lean: async () => [sampleItem],
      }),
    })),
    findOne: vi.fn(() => ({
      lean: async () => null,
    })),
    create: vi.fn(async (doc: Record<string, unknown>) => ({ _id: '507f1f77bcf86cd799439044', ...doc })),
    countDocuments: vi.fn(async () => 1),
    aggregate: vi.fn(async () => [{ _id: 'hn', count: 1 }]),
    deleteMany: vi.fn(async () => ({ deletedCount: 0 })),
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
  PainPoint: {
    find: vi.fn(() => ({
      sort: () => ({
        limit: () => ({
          lean: async () => [
            {
              _id: '507f1f77bcf86cd799439055',
              itemId: '507f1f77bcf86cd799439022',
              who: 'founder',
              problem: 'Manual weekly Stripe reconciliation.',
              workaround: 'CSVs',
              toolsMentioned: ['Stripe'],
              painLevel: 4,
              payingSignal: 'weak',
              evidenceQuote: 'We do this manually every week and it takes 3 hours.',
              model: 'claude-haiku-5-5',
              promptVersion: 'v1.0',
              confidence: 0.9,
              createdAt: new Date('2026-12-01T12:00:00.000Z'),
            },
          ],
        }),
      }),
    })),
    countDocuments: vi.fn(async () => 1),
  },
  PainRecord: {
    find: vi.fn(() => ({
      sort: () => ({
        limit: () => ({
          lean: async () => [
            {
              _id: '507f1f77bcf86cd799439056',
              itemId: '507f1f77bcf86cd799439022',
              authorLabel: 'post author',
              authorHandle: null,
              authorKey: '507f1f77bcf86cd799439022:post author',
              whoHasIt: 'founder',
              painStatement: 'Manual weekly Stripe reconciliation.',
              verbatimQuote: 'We do this manually every week and it takes 3 hours.',
              quoteVerified: true,
              painIntensity: 4,
              paySignal: 'pays_for_category_only',
              model: 'gemini-test',
              promptVersion: 'v2',
              confidence: 'high',
              createdAt: new Date('2026-12-01T12:00:00.000Z'),
            },
          ],
        }),
      }),
    })),
    countDocuments: vi.fn(async () => 1),
    distinct: vi.fn(async () => []),
  },
  GoldenTestMapping: {
    find: vi.fn(() => ({
      sort: () => ({
        lean: async () => [],
      }),
    })),
  },
  ExtractionTrace: {
    findOne: vi.fn(() => ({
      sort: () => ({
        lean: async () => null,
      }),
    })),
  },
  LlmUsage: {
    aggregate: vi.fn(async () => [{ total: 0.12, cost: 0.12, inputTokens: 1000, outputTokens: 200 }]),
  },
  Settings: {
    findOne: vi.fn(() => ({
      lean: async () => ({
        thresholds: { signalScoreMin: 3.0, maxItemAgeDays: 30, clusterSimilarityMin: 0.78 },
        signalPhrases: ['is there a tool'],
        blocklistedCommunities: [],
        budgetCaps: { dailyUsdCap: 2.0, maxInputChars: 12000, maxOutputTokens: 1200 },
        retentionDays: 180,
      }),
    })),
    findOneAndUpdate: vi.fn(() => ({
      lean: async () => ({
        thresholds: { signalScoreMin: 3.0, maxItemAgeDays: 30, clusterSimilarityMin: 0.78 },
        signalPhrases: ['is there a tool'],
        blocklistedCommunities: [],
        budgetCaps: { dailyUsdCap: 2.0, maxInputChars: 12000, maxOutputTokens: 1200 },
        retentionDays: 180,
      }),
    })),
  },
  Cluster: {
    find: vi.fn(() => ({
      sort: () => ({
        limit: () => ({
          lean: async () => [
            {
              _id: '507f1f77bcf86cd799439066',
              title: 'Manual Stripe reconciliation',
              summary: 'Founders spend hours matching payouts manually.',
              memberIds: ['507f1f77bcf86cd799439055'],
              distinctItems: 3,
              distinctSources: 2,
              avgPain: 4,
              score: 6.5,
              scoreBreakdown: {
                distinctItems: 1.5,
                distinctSources: 1.5,
                avgPain: 1.6,
                recency: 1.0,
                willingnessToPay: 0.9,
              },
              firstSeen: new Date('2026-11-28T00:00:00.000Z'),
              lastSeen: new Date('2026-12-01T00:00:00.000Z'),
            },
          ],
        }),
      }),
    })),
    countDocuments: vi.fn(async () => 1),
  },
  ProblemLogEntry: {
    find: vi.fn(() => ({
      sort: () => ({
        lean: async () => [
          {
            _id: '507f1f77bcf86cd799439077',
            title: 'Stripe payout reconciliation',
            who: 'SaaS founders',
            problem: 'Manual weekly CSV matching',
            currentWorkaround: 'Spreadsheets',
            toolsMentioned: ['Stripe'],
            frequency: 'weekly',
            pain: 4,
            willingnessToPay: 'weak',
            linkedEvidence: [{ url: 'https://news.ycombinator.com/item?id=1', quote: 'We do this manually' }],
            status: 'shortlisted',
            scores: {
              pain: 4,
              frequency: 4,
              moneyAttached: 4,
              existingPaidSolutions: 3,
              reachability: 4,
              buildability: 5,
              unfairAdvantage: 3,
            },
            totalScore: 27,
            linkedClusterIds: [],
            linkedPainPointIds: [],
            tags: ['fintech'],
            ownerId: '507f1f77bcf86cd799439011',
            notes: [],
            interviews: [],
            createdAt: new Date('2026-12-01T00:00:00.000Z'),
            updatedAt: new Date('2026-12-01T00:00:00.000Z'),
          },
        ],
      }),
    })),
    create: vi.fn(async (doc: Record<string, unknown>) => ({
      _id: '507f1f77bcf86cd799439078',
      ...doc,
      notes: [],
      interviews: [],
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    })),
  },
  SavedSearch: {
    find: vi.fn(() => ({
      sort: () => ({
        lean: async () => [],
      }),
    })),
  },
  Notification: {
    find: vi.fn(() => ({
      sort: () => ({
        limit: () => ({
          lean: async () => [
            {
              _id: '507f1f77bcf86cd799439088',
              type: 'high_pain_paying',
              title: 'High-pain opportunity',
              body: 'Founders paying for manual workaround',
              url: '/clusters',
              createdAt: new Date('2026-12-01T12:00:00.000Z'),
            },
          ],
        }),
      }),
    })),
    countDocuments: vi.fn(async () => 1),
    updateMany: vi.fn(async () => undefined),
  },
  AlertRule: {
    find: vi.fn(() => ({ lean: async () => [] })),
    updateOne: vi.fn(async () => undefined),
  },
  PushSubscription: {
    find: vi.fn(() => ({ lean: async () => [] })),
    updateOne: vi.fn(async () => undefined),
    deleteOne: vi.fn(async () => undefined),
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

  it('lists pain points, settings, llm usage, and dashboard feed', async () => {
    const ppRes = await request(app).get('/api/v1/pain-points').set('Authorization', authHeader);
    expect(ppRes.status).toBe(200);
    expect(ppRes.body.painPoints[0].painLevel).toBe(4);

    const usageRes = await request(app).get('/api/v1/llm/usage').set('Authorization', authHeader);
    expect(usageRes.status).toBe(200);
    expect(usageRes.body.todayCostUsd).toBe(0.12);

    const feedRes = await request(app)
      .get('/api/v1/dashboard/feed')
      .set('Authorization', authHeader);
    expect(feedRes.status).toBe(200);
    expect(feedRes.body.feed).toHaveLength(1);
  });

  it('lists clusters, creates problem log entry, and exports CSV/JSON', async () => {
    const clustersRes = await request(app).get('/api/v1/clusters').set('Authorization', authHeader);
    expect(clustersRes.status).toBe(200);
    expect(clustersRes.body.clusters[0].score).toBe(6.5);

    const logCreate = await request(app)
      .post('/api/v1/log')
      .set('Authorization', authHeader)
      .send({
        title: 'New Problem',
        problem: 'Founders struggle with manual reconciliation.',
        scores: {
          pain: 5,
          frequency: 4,
          moneyAttached: 4,
          existingPaidSolutions: 3,
          reachability: 4,
          buildability: 4,
          unfairAdvantage: 3,
        },
      });
    expect(logCreate.status).toBe(201);
    expect(logCreate.body.entry.totalScore).toBe(27);

    const csvRes = await request(app).get('/api/v1/export/log.csv').set('Authorization', authHeader);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('Stripe payout reconciliation');
  });

  it('lists notifications, marks read, and manages alert rules', async () => {
    const notifRes = await request(app).get('/api/v1/notifications').set('Authorization', authHeader);
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.unreadCount).toBe(1);

    const readRes = await request(app)
      .post('/api/v1/notifications/read')
      .set('Authorization', authHeader)
      .send({ all: true });
    expect(readRes.status).toBe(200);

    const rulesRes = await request(app).get('/api/v1/alert-rules').set('Authorization', authHeader);
    expect(rulesRes.status).toBe(200);
    expect(rulesRes.body.rules.length).toBeGreaterThan(0);
  });

  it('queues filtered-out items for re-filtering', async () => {
    const res = await request(app)
      .post('/api/v1/items/refilter')
      .set('Authorization', authHeader)
      .send({ source: 'youtube' });
    expect(res.status).toBe(202);
    expect(res.body.queued).toBe(1);
    expect(res.body.status).toBe('queued');
  });

  it('queues all enabled sources via run-all and supports timeseries ranges', async () => {
    const runAllRes = await request(app)
      .post('/api/v1/sources/run-all')
      .set('Authorization', authHeader);
    expect(runAllRes.status).toBe(202);
    expect(runAllRes.body.queuedSources).toBe(1);
    expect(runAllRes.body.queuedTargets).toBe(1);

    const tsRes = await request(app)
      .get('/api/v1/dashboard/timeseries?range=today')
      .set('Authorization', authHeader);
    expect(tsRes.status).toBe(200);
    expect(tsRes.body.granularity).toBe('hour');
  });
});
