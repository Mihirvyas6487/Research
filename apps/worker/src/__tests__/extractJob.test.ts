import pino from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnthropicClient } from '../llm/client.js';

const mockItemDoc = {
  _id: '507f1f77bcf86cd799439099',
  title: 'Ask HN: Tool for reconciling Stripe payouts?',
  body: 'Every Friday I spend 3 hours exporting CSVs from Stripe and matching fees manually.',
  topComments: [],
  contentHash: 'hash-123',
  status: 'queued_for_extraction',
  extractionVersion: undefined as string | undefined,
  extractionError: undefined as string | undefined,
  save: vi.fn(async () => undefined),
};

const createdPainPoints: Record<string, unknown>[] = [];
const createdUsage: Record<string, unknown>[] = [];
let mockTodaySpend = 0;

vi.mock('@painradar/db', () => ({
  Item: {
    findById: vi.fn(async () => mockItemDoc),
    findOne: vi.fn(() => ({ lean: async () => null })),
  },
  Settings: {
    findOne: vi.fn(() => ({
      lean: async () => ({
        budgetCaps: { dailyUsdCap: 2.0, maxInputChars: 12000, maxOutputTokens: 1200 },
      }),
    })),
  },
  LlmUsage: {
    aggregate: vi.fn(async () => [{ totalCost: mockTodaySpend }]),
    create: vi.fn(async (doc: Record<string, unknown>) => {
      createdUsage.push(doc);
      return doc;
    }),
  },
  PainPoint: {
    deleteMany: vi.fn(async () => undefined),
    create: vi.fn(async (doc: Record<string, unknown>) => {
      createdPainPoints.push(doc);
      return doc;
    }),
  },
}));

import { processExtractJob } from '../jobs/extractJob.js';

describe('processExtractJob', () => {
  const logger = pino({ level: 'silent' });

  beforeEach(() => {
    createdPainPoints.length = 0;
    createdUsage.length = 0;
    mockTodaySpend = 0;
    mockItemDoc.status = 'queued_for_extraction';
    mockItemDoc.extractionError = undefined;
    mockItemDoc.save.mockClear();
  });

  it('pauses queue and skips LLM when daily budget cap is reached', async () => {
    mockTodaySpend = 2.05;
    const pause = vi.fn(async () => undefined);
    const complete = vi.fn();

    const res = await processExtractJob(
      { itemId: mockItemDoc._id },
      {
        llmClient: { complete } as unknown as AnthropicClient,
        extractQueue: { pause } as never,
        logger,
      },
    );

    expect(res.status).toBe('budget_cap_reached');
    expect(pause).toHaveBeenCalledTimes(1);
    expect(complete).not.toHaveBeenCalled();
  });

  it('repairs invalid JSON once, filters unverified quotes, and saves valid pain point', async () => {
    const complete = vi
      .fn()
      .mockResolvedValueOnce({
        text: 'not valid json {{{',
        inputTokens: 100,
        outputTokens: 20,
        estimatedCost: 0.0002,
        model: 'claude-haiku-5-5',
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          hasPainPoint: true,
          painPoints: [
            {
              who: 'founder',
              problem: 'Manual weekly Stripe payout reconciliation.',
              workaround: 'Exporting CSVs every Friday',
              toolsMentioned: ['Stripe'],
              painLevel: 4,
              payingSignal: 'weak',
              evidenceQuote:
                'Every Friday I spend 3 hours exporting CSVs from Stripe and matching fees manually.',
              confidence: 0.9,
            },
            {
              who: 'hallucinated',
              problem: 'Fake problem with hallucinated quote.',
              workaround: null,
              toolsMentioned: [],
              painLevel: 3,
              payingSignal: 'none',
              evidenceQuote:
                'This quote does not exist anywhere in the source text at all.',
              confidence: 0.5,
            },
          ],
        }),
        inputTokens: 150,
        outputTokens: 80,
        estimatedCost: 0.0005,
        model: 'claude-haiku-5-5',
      });

    const res = await processExtractJob(
      { itemId: mockItemDoc._id },
      {
        llmClient: { complete } as unknown as AnthropicClient,
        logger,
      },
    );

    expect(res.status).toBe('extracted');
    expect(res.savedCount).toBe(1);
    expect(createdPainPoints).toHaveLength(1);
    expect(createdUsage).toHaveLength(2);
    expect(mockItemDoc.status).toBe('extracted');
  });
});
