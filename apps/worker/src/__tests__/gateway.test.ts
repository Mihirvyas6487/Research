import { describe, expect, it, vi } from 'vitest';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  computeGatewayCacheKey,
  GeminiGateway,
  getNextPacificMidnight,
  getPacificDateKey,
  MissingModelConfigError,
  PAUSE_REASON_KEY,
  PAUSE_UNTIL_KEY,
  PrivateInputRefusedError,
  QuotaPausedError,
} from '../llm/gateway.js';

function createFakeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    mget: vi.fn(async (...keys: string[]) => keys.map((k) => store.get(k) ?? null)),
    set: vi.fn(async (key: string, val: string) => {
      store.set(key, val);
      return 'OK';
    }),
    del: vi.fn(async (...keys: string[]) => {
      let count = 0;
      for (const k of keys) {
        if (store.delete(k)) count += 1;
      }
      return count;
    }),
    incr: vi.fn(async (key: string) => {
      const next = (Number.parseInt(store.get(key) ?? '0', 10) || 0) + 1;
      store.set(key, String(next));
      return next;
    }),
    incrby: vi.fn(async (key: string, delta: number) => {
      const next = (Number.parseInt(store.get(key) ?? '0', 10) || 0) + delta;
      store.set(key, String(next));
      return next;
    }),
    expire: vi.fn(async () => 1),
  };
}

describe('GeminiGateway & Pacific Quota Manager', () => {
  it('computes America/Los_Angeles date and midnight across DST boundaries', () => {
    // Spring forward: 2026-03-08 01:30 PST (09:30 UTC) -> next midnight is 2026-03-09 00:00 PDT (07:00 UTC, 23h day)
    const springBefore = new Date('2026-03-08T09:30:00.000Z');
    expect(getPacificDateKey(springBefore)).toBe('2026-03-08');
    expect(getNextPacificMidnight(springBefore).toISOString()).toBe('2026-03-09T07:00:00.000Z');

    // Fall back: 2026-11-01 01:30 PDT (08:30 UTC) -> next midnight is 2026-11-02 00:00 PST (08:00 UTC, 25h day)
    const fallBefore = new Date('2026-11-01T08:30:00.000Z');
    expect(getPacificDateKey(fallBefore)).toBe('2026-11-01');
    expect(getNextPacificMidnight(fallBefore).toISOString()).toBe('2026-11-02T08:00:00.000Z');
  });

  it('refuses private input when LLM_TIER=free without calling Gemini (Section 10 Test 14)', async () => {
    const redis = createFakeRedis();
    const fetchFn = vi.fn();
    const gateway = new GeminiGateway({
      redis: redis as unknown as Redis,
      apiKey: 'test-key',
      defaultModel: 'gemini-test',
      defaultTier: 'free',
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await expect(
      gateway.generateJson({
        systemPrompt: 'sys',
        userPrompt: 'private customer note',
        promptVersion: 'v2',
        promptContentHash: 'abc',
        responseSchemaVersion: 'v2.0',
        isPrivate: true,
      }),
    ).rejects.toBeInstanceOf(PrivateInputRefusedError);

    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('returns cached response and busts cache when promptContentHash or schema changes', async () => {
    const redis = createFakeRedis();
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '[{"ok":true}]' }] } }],
        usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 10, totalTokenCount: 35 },
      }),
    }));

    const gateway = new GeminiGateway({
      redis: redis as unknown as Redis,
      apiKey: 'test-key',
      defaultModel: 'gemini-test',
      defaultTier: 'free',
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    const first = await gateway.generateJson({
      systemPrompt: 'sys',
      userPrompt: 'hello',
      promptVersion: 'v2',
      promptContentHash: 'hash-1',
      responseSchemaVersion: 'v2.0',
      isPrivate: false,
      limits: { 'gemini-test': { rpm: 10, tpm: 50000, rpd: 50 } },
    });
    expect(first.cached).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Cache hit
    const second = await gateway.generateJson({
      systemPrompt: 'sys',
      userPrompt: 'hello',
      promptVersion: 'v2',
      promptContentHash: 'hash-1',
      responseSchemaVersion: 'v2.0',
      isPrivate: false,
      limits: { 'gemini-test': { rpm: 10, tpm: 50000, rpd: 50 } },
    });
    expect(second.cached).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Cache key changes when promptContentHash changes
    const k1 = computeGatewayCacheKey({
      promptVersion: 'v2',
      promptContentHash: 'hash-1',
      responseSchemaVersion: 'v2.0',
      model: 'gemini-test',
      input: 'a',
    });
    const k2 = computeGatewayCacheKey({
      promptVersion: 'v2',
      promptContentHash: 'hash-2',
      responseSchemaVersion: 'v2.0',
      model: 'gemini-test',
      input: 'a',
    });
    expect(k1).not.toBe(k2);
  });

  it('pauses on RPD exhaustion, persists pausedUntil in Redis, and resumes after reset across restart (Section 10 Test 12)', async () => {
    const redis = createFakeRedis();
    let now = new Date('2026-12-04T18:00:00.000Z');
    let queuePaused = false;
    const fakeQueue = {
      pause: vi.fn(async () => {
        queuePaused = true;
      }),
      resume: vi.fn(async () => {
        queuePaused = false;
      }),
      isPaused: vi.fn(async () => queuePaused),
    };

    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '[]' }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 },
      }),
    }));

    const gateway1 = new GeminiGateway({
      redis: redis as unknown as Redis,
      apiKey: 'test-key',
      defaultModel: 'gemini-test',
      extractQueue: fakeQueue as unknown as Queue,
      fetchFn: fetchFn as unknown as typeof fetch,
      nowFn: () => now,
    });

    // First call succeeds (RPD = 1)
    await gateway1.generateJson({
      systemPrompt: 'sys',
      userPrompt: 'item-1',
      promptVersion: 'v2',
      promptContentHash: 'h1',
      responseSchemaVersion: 'v2.0',
      isPrivate: false,
      limits: { 'gemini-test': { rpm: 10, tpm: 50000, rpd: 1 } },
    });

    // Second call hits RPD = 1 and pauses
    await expect(
      gateway1.generateJson({
        systemPrompt: 'sys',
        userPrompt: 'item-2',
        promptVersion: 'v2',
        promptContentHash: 'h1',
        responseSchemaVersion: 'v2.0',
        isPrivate: false,
        limits: { 'gemini-test': { rpm: 10, tpm: 50000, rpd: 1 } },
      }),
    ).rejects.toBeInstanceOf(QuotaPausedError);

    expect(queuePaused).toBe(true);
    expect(redis.store.get(PAUSE_UNTIL_KEY)).toBeTruthy();
    expect(redis.store.get(PAUSE_REASON_KEY)).toContain('Daily RPD limit');

    // Simulated worker restart before midnight -> stays paused
    const gatewayRestarted = new GeminiGateway({
      redis: redis as unknown as Redis,
      apiKey: 'test-key',
      defaultModel: 'gemini-test',
      extractQueue: fakeQueue as unknown as Queue,
      fetchFn: fetchFn as unknown as typeof fetch,
      nowFn: () => now,
    });
    const stillPaused = await gatewayRestarted.syncQueuePauseState();
    expect(stillPaused.paused).toBe(true);
    expect(stillPaused.resumed).toBe(false);

    // Advance past Pacific midnight -> syncQueuePauseState resumes queue
    now = new Date('2026-12-05T09:00:00.000Z');
    const afterReset = await gatewayRestarted.syncQueuePauseState();
    expect(afterReset.paused).toBe(false);
    expect(afterReset.resumed).toBe(true);
    expect(queuePaused).toBe(false);
  });

  it('retries 429 with backoff and treats authoritative daily 429 as pause even if local counters allow', async () => {
    const redis = createFakeRedis();
    const sleepFn = vi.fn(async () => undefined);
    const pause = vi.fn(async () => undefined);

    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        text: async () => 'Transient rate limit',
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        text: async () => 'Requests per day quota exceeded',
      });

    const gateway = new GeminiGateway({
      redis: redis as unknown as Redis,
      apiKey: 'test-key',
      defaultModel: 'gemini-test',
      extractQueue: { pause } as unknown as Queue,
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn,
      maxRetries: 2,
      baseBackoffMs: 100,
    });

    await expect(
      gateway.generateJson({
        systemPrompt: 'sys',
        userPrompt: 'item-429',
        promptVersion: 'v2',
        promptContentHash: 'h1',
        responseSchemaVersion: 'v2.0',
        isPrivate: false,
        limits: { 'gemini-test': { rpm: 100, tpm: 500000, rpd: 1000 } },
      }),
    ).rejects.toBeInstanceOf(QuotaPausedError);

    expect(sleepFn).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('throws MissingModelConfigError when no model is configured', async () => {
    const redis = createFakeRedis();
    const prevModel = process.env.LLM_MODEL;
    delete process.env.LLM_MODEL;
    try {
      const gateway = new GeminiGateway({
        redis: redis as unknown as Redis,
        apiKey: 'test-key',
        defaultModel: '',
      });
      await expect(
        gateway.generateJson({
          systemPrompt: 'sys',
          userPrompt: 'hi',
          promptVersion: 'v2',
          promptContentHash: 'h',
          responseSchemaVersion: 'v2.0',
          isPrivate: false,
        }),
      ).rejects.toBeInstanceOf(MissingModelConfigError);
    } finally {
      if (prevModel !== undefined) process.env.LLM_MODEL = prevModel;
    }
  });

  it('retries 503 up to 5 attempts with backoff and throws retryable GatewayHttpError', async () => {
    const redis = createFakeRedis();
    const sleepFn = vi.fn(async () => undefined);
    const fetchFn = vi.fn(async () => ({
      ok: false,
      status: 503,
      headers: { get: () => null },
      text: async () => 'Service Unavailable',
    }));

    const gateway = new GeminiGateway({
      redis: redis as unknown as Redis,
      apiKey: 'test-key',
      defaultModel: 'gemini-test',
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn,
      maxTransientAttempts: 5,
      transientBaseBackoffMs: 10,
      transientCapMs: 100,
    });

    await expect(
      gateway.generateJson({
        systemPrompt: 'sys',
        userPrompt: 'retry-503',
        promptVersion: 'v2.1',
        promptContentHash: 'h1',
        responseSchemaVersion: 'v2.0',
        isPrivate: false,
        limits: { 'gemini-test': { rpm: 100, tpm: 500000, rpd: 1000 } },
      }),
    ).rejects.toMatchObject({
      name: 'GatewayHttpError',
      errorCode: 'HTTP_503',
      retryable: true,
    });

    expect(fetchFn).toHaveBeenCalledTimes(5);
    expect(sleepFn).toHaveBeenCalledTimes(4);
  });

  it('marks non-retryable 404 as permanent GatewayHttpError without retrying', async () => {
    const redis = createFakeRedis();
    const sleepFn = vi.fn(async () => undefined);
    const fetchFn = vi.fn(async () => ({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: async () => 'Model not found',
    }));

    const gateway = new GeminiGateway({
      redis: redis as unknown as Redis,
      apiKey: 'test-key',
      defaultModel: 'gemini-test',
      fetchFn: fetchFn as unknown as typeof fetch,
      sleepFn,
      maxTransientAttempts: 5,
    });

    await expect(
      gateway.generateJson({
        systemPrompt: 'sys',
        userPrompt: 'bad-model',
        promptVersion: 'v2.1',
        promptContentHash: 'h1',
        responseSchemaVersion: 'v2.0',
        isPrivate: false,
        limits: { 'gemini-test': { rpm: 100, tpm: 500000, rpd: 1000 } },
      }),
    ).rejects.toMatchObject({
      name: 'GatewayHttpError',
      errorCode: 'HTTP_404',
      retryable: false,
    });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(sleepFn).not.toHaveBeenCalled();
  });
});
