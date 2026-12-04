import mongoose from 'mongoose';
import pino from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrivateInputRefusedError, type GeminiGateway } from '../llm/gateway.js';

const mockItemDoc = {
  _id: '507f1f77bcf86cd799439099',
  source: 'hn',
  title: 'Ask HN: Tool for reconciling Stripe payouts?',
  body: 'Every Friday I spend 3 hours exporting CSVs from Stripe and matching fees manually.',
  authorHandle: 'stripe_founder',
  isPrivate: false,
  topComments: [
    {
      text: 'We built a custom script because Zapier broke on partial refunds.',
      score: 8,
      authorHandle: 'commenter_bob',
    },
  ],
  contentHash: '',
  status: 'queued_for_extraction',
  extractionVersion: undefined as string | undefined,
  extractionError: undefined as string | undefined,
  save: vi.fn(async () => undefined),
};

const createdRecords: Record<string, unknown>[] = [];
const createdUsage: Record<string, unknown>[] = [];
const createdTraces: Record<string, unknown>[] = [];
const updatedClusters: unknown[] = [];
let existingRecordsForItem: Record<string, unknown>[] = [];
let siblingItem: Record<string, unknown> | null = null;
let siblingRecords: Record<string, unknown>[] = [];

vi.mock('@painradar/db', () => ({
  Item: {
    findById: vi.fn(async () => mockItemDoc),
    findOne: vi.fn(() => ({
      lean: async () => siblingItem,
    })),
  },
  Settings: {
    findOne: vi.fn(() => ({
      lean: async () => ({
        llmTier: 'free',
        llmModels: { extraction: 'gemini-test-model' },
        budgetCaps: { dailyUsdCap: 2.0, maxInputChars: 12000, maxOutputTokens: 2048 },
        geminiLimits: { default: { rpm: 10, tpm: 100000, rpd: 100 } },
      }),
    })),
  },
  LlmUsage: {
    create: vi.fn(async (doc: Record<string, unknown>) => {
      createdUsage.push(doc);
      return doc;
    }),
  },
  ExtractionTrace: {
    create: vi.fn(async (doc: Record<string, unknown>) => {
      createdTraces.push(doc);
      return doc;
    }),
  },
  PainRecord: {
    find: vi.fn((query: Record<string, unknown>) => ({
      lean: async () =>
        query.itemId === 'sibling-item-id' ? siblingRecords : existingRecordsForItem,
    })),
    updateMany: vi.fn(async () => undefined),
    insertMany: vi.fn(async (docs: Record<string, unknown>[]) => {
      createdRecords.push(...docs);
      return docs;
    }),
  },
  Cluster: {
    updateMany: vi.fn(async (filter: unknown, update: unknown) => {
      updatedClusters.push({ filter, update });
    }),
  },
}));

import { dedupePainRecords, processExtractJob } from '../jobs/extractJob.js';

describe('processExtractJob (v2)', () => {
  const logger = pino({ level: 'silent' });

  beforeEach(() => {
    createdRecords.length = 0;
    createdUsage.length = 0;
    createdTraces.length = 0;
    updatedClusters.length = 0;
    existingRecordsForItem = [];
    siblingItem = null;
    siblingRecords = [];
    mockItemDoc.isPrivate = false;
    mockItemDoc.status = 'queued_for_extraction';
    mockItemDoc.extractionError = undefined;
    mockItemDoc.save.mockClear();
  });

  it('repairs invalid JSON once, maps anonymized authors, and flags unverified quotes', async () => {
    const generateJson = vi
      .fn()
      .mockResolvedValueOnce({
        text: 'not valid json {{{',
        inputTokens: 100,
        outputTokens: 20,
        estimatedCost: 0,
        cached: false,
        model: 'gemini-test-model',
        promptVersion: 'v2',
      })
      .mockResolvedValueOnce({
        text: JSON.stringify([
          {
            author: 'post author',
            post_type: 'question',
            evidence_voice: 'first_hand_experience',
            pain_statement: 'Founders spend hours every Friday reconciling Stripe CSVs.',
            verbatim_quote:
              'Every Friday I spend 3 hours exporting CSVs from Stripe and matching fees manually.',
            who_has_it: 'SaaS founders',
            current_workaround: 'Manual CSV export',
            tools_mentioned: ['Stripe'],
            solution_status: 'unsolved',
            solved_by: null,
            pay_signal: 'none',
            pay_evidence: null,
            frequency_signal: 'weekly',
            pain_intensity: 4,
            confidence: 'high',
            reason: 'Clear recurring weekly manual reconciliation pain.',
          },
          {
            author: 'commenter_1',
            post_type: 'question',
            evidence_voice: 'commenter_experience',
            pain_statement: 'Zapier breaks on partial refunds.',
            verbatim_quote: 'This quote was completely hallucinated by the model.',
            who_has_it: null,
            current_workaround: 'Custom script',
            tools_mentioned: ['Zapier'],
            solution_status: 'partially_solved',
            solved_by: 'Custom script',
            pay_signal: 'none',
            pay_evidence: null,
            frequency_signal: 'occasional',
            pain_intensity: 3,
            confidence: 'medium',
            reason: 'Commenter describes workaround.',
          },
        ]),
        inputTokens: 120,
        outputTokens: 180,
        estimatedCost: 0,
        cached: false,
        model: 'gemini-test-model',
        promptVersion: 'v2',
      });

    const res = await processExtractJob(
      { itemId: mockItemDoc._id },
      { gateway: { generateJson } as unknown as GeminiGateway, logger },
    );

    expect(res.extractedCount).toBe(2);
    expect(res.generation).toBe(1);
    expect(generateJson).toHaveBeenCalledTimes(2);
    expect(createdRecords).toHaveLength(2);
    expect(createdRecords[0]?.authorHandle).toBe('stripe_founder');
    expect(createdRecords[0]?.authorKey).toBe('hn:stripe_founder');
    expect(createdRecords[0]?.quoteVerified).toBe(true);
    expect(createdRecords[1]?.authorHandle).toBe('commenter_bob');
    expect(createdRecords[1]?.quoteVerified).toBe(false);
    expect(mockItemDoc.status).toBe('extracted');
  });

  it('dedupes by contentHash sibling without calling Gemini (Section 10 Test 7)', async () => {
    siblingItem = { _id: 'sibling-item-id', status: 'extracted' };
    siblingRecords = [
      {
        authorLabel: 'post author',
        authorHandle: 'other_user',
        postType: 'complaint',
        evidenceVoice: 'first_hand_experience',
        painStatement: 'Firebase agentic backends are hard to debug.',
        verbatimQuote: 'Every Friday I spend 3 hours exporting CSVs from Stripe.',
        quoteVerified: true,
        whoHasIt: 'Developers',
        currentWorkaround: null,
        tools: ['Firebase'],
        solutionStatus: 'unsolved',
        solvedBy: null,
        paySignal: 'none',
        payEvidence: null,
        frequencySignal: 'daily',
        painIntensity: 4,
        confidence: 'high',
        reason: 'Direct complaint.',
        promptVersion: 'v2',
        model: 'gemini-test-model',
      },
    ];

    const generateJson = vi.fn();
    const res = await processExtractJob(
      { itemId: mockItemDoc._id },
      { gateway: { generateJson } as unknown as GeminiGateway, logger },
    );

    expect(res.cached).toBe(true);
    expect(res.extractedCount).toBe(1);
    expect(generateJson).not.toHaveBeenCalled();
    expect(createdRecords).toHaveLength(1);
  });

  it('increments generation and detaches older records from clusters on re-extract', async () => {
    existingRecordsForItem = [{ _id: 'old-rec-1', generation: 2 }];
    const generateJson = vi.fn().mockResolvedValueOnce({
      text: '[]',
      inputTokens: 50,
      outputTokens: 5,
      estimatedCost: 0,
      cached: false,
      model: 'gemini-test-model',
      promptVersion: 'v2',
    });

    const res = await processExtractJob(
      { itemId: mockItemDoc._id, force: true },
      { gateway: { generateJson } as unknown as GeminiGateway, logger },
    );

    expect(res.generation).toBe(3);
    expect(updatedClusters).toHaveLength(1);
    expect(mockItemDoc.status).toBe('extracted');
  });

  it('marks item failed when free tier refuses private input', async () => {
    mockItemDoc.isPrivate = true;
    const generateJson = vi.fn().mockRejectedValueOnce(new PrivateInputRefusedError());

    const res = await processExtractJob(
      { itemId: mockItemDoc._id },
      { gateway: { generateJson } as unknown as GeminiGateway, logger },
    );

    expect(res.extractedCount).toBe(0);
    expect(mockItemDoc.status).toBe('extraction_failed');
    expect(mockItemDoc.extractionError).toContain('LLM_TIER=free');
    expect(createdTraces).toHaveLength(0);
  });

  it('downgrades pays_to_solve_this when pay_evidence lacks quote match or purchase language, and dedupes near-identical author pains', async () => {
    const generateJson = vi.fn().mockResolvedValueOnce({
      text: JSON.stringify([
        {
          author: 'post author',
          post_type: 'question',
          evidence_voice: 'first_hand_experience',
          pain_statement: 'Founders spend hours reconciling Stripe CSV payouts every Friday.',
          verbatim_quote:
            'Every Friday I spend 3 hours exporting CSVs from Stripe and matching fees manually.',
          who_has_it: 'SaaS founders',
          current_workaround: 'Manual CSV export',
          tools_mentioned: ['Stripe'],
          solution_status: 'unsolved',
          solved_by: null,
          pay_signal: 'pays_to_solve_this',
          pay_evidence: 'Every Friday I spend 3 hours exporting CSVs from Stripe.',
          frequency_signal: 'weekly',
          pain_intensity: 4,
          confidence: 'high',
          reason: 'No purchase language in pay_evidence.',
        },
        {
          author: 'post author',
          post_type: 'question',
          evidence_voice: 'first_hand_experience',
          pain_statement: 'Founders spend hours reconciling Stripe CSV payouts on Friday.',
          verbatim_quote:
            'Every Friday I spend 3 hours exporting CSVs from Stripe and matching fees manually.',
          who_has_it: 'SaaS founders',
          current_workaround: 'Manual CSV export',
          tools_mentioned: ['Stripe'],
          solution_status: 'unsolved',
          solved_by: null,
          pay_signal: 'none',
          pay_evidence: null,
          frequency_signal: 'weekly',
          pain_intensity: 3,
          confidence: 'medium',
          reason: 'Duplicate near-identical pain for same author.',
        },
      ]),
      inputTokens: 100,
      outputTokens: 150,
      estimatedCost: 0,
      cached: false,
      model: 'gemini-test-model',
      promptVersion: 'v2.1',
    });

    const res = await processExtractJob(
      { itemId: mockItemDoc._id },
      { gateway: { generateJson } as unknown as GeminiGateway, logger },
    );

    expect(res.extractedCount).toBe(1);
    expect(createdRecords).toHaveLength(1);
    expect(createdRecords[0]?.paySignal).toBe('none');
    expect(createdRecords[0]?.payDowngraded).toBe(true);
    expect(createdTraces).toHaveLength(1);
  });

  it('merges two differently worded builder_pitch records from post author into one (Rodeo case) and tracks mergedFrom', () => {
    const id1 = new mongoose.Types.ObjectId();
    const id2 = new mongoose.Types.ObjectId();
    const merged = dedupePainRecords([
      {
        _id: id1,
        authorKey: 'hn:rodeo_dev',
        evidenceVoice: 'builder_pitch',
        painStatement: 'CAD software is expensive for architects.',
        verbatimQuote: 'people around me pay a shit ton for cad software',
        quoteVerified: true,
        painIntensity: 3,
        confidence: 'medium',
        paySignal: 'builder_claim_only',
        mergedFrom: [],
      },
      {
        _id: id2,
        authorKey: 'hn:rodeo_dev',
        evidenceVoice: 'builder_pitch',
        painStatement: 'Closed file formats lock users into proprietary CAD tools.',
        verbatimQuote: 'getting a file from one program or version into another is painful',
        quoteVerified: true,
        painIntensity: 4,
        confidence: 'high',
        paySignal: 'pays_for_category_only',
        mergedFrom: [],
      },
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?._id).toBe(id2);
    expect(merged[0]?.mergedFrom).toEqual([id1]);
  });

  it('merges non-builder records from same author when quotes overlap >= 50% or painStatement Jaccard >= 0.6', () => {
    const id1 = new mongoose.Types.ObjectId();
    const id2 = new mongoose.Types.ObjectId();
    const id3 = new mongoose.Types.ObjectId();
    const merged = dedupePainRecords([
      {
        _id: id1,
        authorKey: 'hn:user1',
        evidenceVoice: 'first_hand_experience',
        painStatement: 'Reconciling Stripe CSVs every Friday takes three hours.',
        verbatimQuote: 'Every Friday I spend 3 hours exporting CSVs from Stripe and matching fees.',
        quoteVerified: true,
        painIntensity: 4,
        confidence: 'high',
        paySignal: 'none',
        mergedFrom: [],
      },
      {
        _id: id2,
        authorKey: 'hn:user1',
        evidenceVoice: 'first_hand_experience',
        painStatement: 'Manual payout matching is tedious.',
        verbatimQuote: 'I spend 3 hours exporting CSVs from Stripe and matching fees manually.',
        quoteVerified: true,
        painIntensity: 3,
        confidence: 'low',
        paySignal: 'none',
        mergedFrom: [],
      },
      {
        _id: id3,
        authorKey: 'hn:user1',
        evidenceVoice: 'first_hand_experience',
        painStatement: 'Tax compliance across EU states is confusing.',
        verbatimQuote: 'VAT filings in Germany require a separate accountant.',
        quoteVerified: true,
        painIntensity: 4,
        confidence: 'high',
        paySignal: 'none',
        mergedFrom: [],
      },
    ]);

    expect(merged).toHaveLength(2);
    expect(merged[0]?._id).toBe(id1);
    expect(merged[0]?.mergedFrom).toEqual([id2]);
    expect(merged[1]?._id).toBe(id3);
  });
});
