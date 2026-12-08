import mongoose from 'mongoose';
import pino from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GatewayHttpError, PrivateInputRefusedError, type GeminiGateway } from '../llm/gateway.js';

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
  extractionStatus: null as string | null,
  errorCode: null as string | null,
  errorMessage: null as string | null,
  attempts: 0,
  lastAttemptAt: null as Date | null,
  firstFailedAt: null as Date | null,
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

import {
  computeSolvedByIsAnnouncedProduct,
  dedupePainRecords,
  processExtractJob,
} from '../jobs/extractJob.js';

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
    mockItemDoc.extractionStatus = null;
    mockItemDoc.errorCode = null;
    mockItemDoc.errorMessage = null;
    mockItemDoc.attempts = 0;
    mockItemDoc.lastAttemptAt = null;
    mockItemDoc.firstFailedAt = null;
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

  it('downgrades exact OpenAI Astra commenter_4 record (subscription lapse) and non-first-person pay_evidence', async () => {
    mockItemDoc.body =
      'Anyone frustrated with GPT-6 Astra lately? People pay $50/mo for AI tools.';
    mockItemDoc.topComments = [
      {
        text: 'It was fine to start but then I noticed quality issues and just needing more rework time than I was accustomed to with Claude. last month I let my subscription lapse and tried out OpenAI instead',
        score: 3,
        authorHandle: 'astra_commenter',
      },
    ];

    const generateJson = vi.fn().mockResolvedValueOnce({
      text: JSON.stringify([
        {
          author: 'commenter_1',
          post_type: 'complaint',
          evidence_voice: 'commenter_experience',
          pain_statement:
            'The commenter noticed quality issues and excessive rework time when switching to OpenAI compared to Claude.',
          verbatim_quote:
            'It was fine to start but then I noticed quality issues and just needing more rework time than I was accustomed to with Claude.',
          who_has_it: null,
          current_workaround: null,
          tools_mentioned: ['OpenAI', 'Claude'],
          solution_status: 'solved_by_existing_product',
          solved_by: 'Claude',
          pay_signal: 'pays_to_solve_this',
          pay_evidence: 'last month I let my subscription lapse and tried out OpenAI instead',
          frequency_signal: 'unclear',
          pain_intensity: 4,
          confidence: 'high',
          reason: 'Switched after letting subscription lapse.',
        },
        {
          author: 'post author',
          post_type: 'complaint',
          evidence_voice: 'first_hand_experience',
          pain_statement: 'Quality swings wildly.',
          verbatim_quote: 'Anyone frustrated with GPT-6 Astra lately?',
          who_has_it: null,
          current_workaround: null,
          tools_mentioned: [],
          solution_status: 'unsolved',
          solved_by: null,
          pay_signal: 'pays_to_solve_this',
          pay_evidence: 'People pay $50/mo for AI tools.',
          frequency_signal: 'unclear',
          pain_intensity: 3,
          confidence: 'medium',
          reason: 'Third-person spend statement.',
        },
      ]),
      inputTokens: 100,
      outputTokens: 150,
      estimatedCost: 0,
      cached: false,
      model: 'gemini-3.5-flash-lite',
      promptVersion: 'v2.1',
    });

    const res = await processExtractJob(
      { itemId: mockItemDoc._id },
      { gateway: { generateJson } as unknown as GeminiGateway, logger },
    );

    expect(res.extractedCount).toBe(2);
    expect(createdRecords[0]?.paySignal).toBe('none');
    expect(createdRecords[0]?.payDowngraded).toBe(true);
    expect(createdRecords[1]?.paySignal).toBe('none');
    expect(createdRecords[1]?.payDowngraded).toBe(true);
  });

  it('marks item failed_retryable on 503 without saving empty PainRecords', async () => {
    const generateJson = vi
      .fn()
      .mockRejectedValueOnce(new GatewayHttpError('503 unavailable', 503, 'HTTP_503', true));

    const res = await processExtractJob(
      { itemId: mockItemDoc._id },
      { gateway: { generateJson } as unknown as GeminiGateway, logger },
    );

    expect(res.extractedCount).toBe(0);
    expect(mockItemDoc.extractionStatus).toBe('failed_retryable');
    expect(mockItemDoc.errorCode).toBe('HTTP_503');
    expect(mockItemDoc.attempts).toBe(1);
    expect(createdRecords).toHaveLength(0);
  });

  it('salvages valid records after repair retry, stores rejectedRecords on trace, and computes solvedByIsAnnouncedProduct', async () => {
    mockItemDoc.title = 'Show HN: TurnShift – Google Calendar for Teams';
    mockItemDoc.body = 'TurnShift fixes team scheduling. Teams hate spreadsheet scheduling.';
    mockItemDoc.topComments = [];

    const over80Words = Array.from({ length: 82 }, (_, i) => `word${i}`).join(' ');
    const mixedArray = JSON.stringify([
      {
        author: 'post author',
        post_type: 'builder_announcement',
        evidence_voice: 'builder_pitch',
        pain_statement: 'Team scheduling in spreadsheets is painful.',
        verbatim_quote: 'Teams hate spreadsheet scheduling.',
        who_has_it: 'Teams',
        current_workaround: 'Spreadsheets',
        tools_mentioned: ['TurnShift'],
        solution_status: 'solved_by_existing_product',
        solved_by: 'TurnShift',
        pay_signal: 'builder_claim_only',
        pay_evidence: null,
        frequency_signal: 'weekly',
        pain_intensity: 3,
        confidence: 'high',
        reason: 'Valid record.',
      },
      {
        author: 'commenter_1',
        post_type: 'complaint',
        evidence_voice: 'commenter_experience',
        pain_statement: 'Another pain with too-long quote.',
        verbatim_quote: over80Words,
        who_has_it: null,
        current_workaround: null,
        tools_mentioned: [],
        solution_status: 'unsolved',
        solved_by: null,
        pay_signal: 'none',
        pay_evidence: null,
        frequency_signal: 'unclear',
        pain_intensity: 3,
        confidence: 'medium',
        reason: 'Invalid 82-word quote.',
      },
    ]);

    const generateJson = vi
      .fn()
      .mockResolvedValueOnce({
        text: mixedArray,
        inputTokens: 100,
        outputTokens: 120,
        estimatedCost: 0,
        cached: false,
        model: 'gemini-3.5-flash-lite',
        promptVersion: 'v2.1',
      })
      .mockResolvedValueOnce({
        text: mixedArray,
        inputTokens: 120,
        outputTokens: 120,
        estimatedCost: 0,
        cached: false,
        model: 'gemini-3.5-flash-lite',
        promptVersion: 'v2.1',
      });

    const res = await processExtractJob(
      { itemId: mockItemDoc._id },
      { gateway: { generateJson } as unknown as GeminiGateway, logger },
    );

    expect(generateJson).toHaveBeenCalledTimes(2);
    expect(res.extractedCount).toBe(1);
    expect(mockItemDoc.extractionStatus).toBe('done_with_records');
    expect(mockItemDoc.attempts).toBe(2);
    expect(createdRecords[0]?.solvedByIsAnnouncedProduct).toBe(true);
    expect((createdTraces[0]?.rejectedRecords as unknown[]).length).toBe(1);
  });

  it('marks item failed_retryable (not failed_permanent) when all records remain invalid after repair retry', async () => {
    const over80Words = Array.from({ length: 82 }, (_, i) => `word${i}`).join(' ');
    const invalidOnly = JSON.stringify([
      {
        author: 'post author',
        post_type: 'complaint',
        evidence_voice: 'first_hand_experience',
        pain_statement: 'Quote too long.',
        verbatim_quote: over80Words,
        who_has_it: null,
        current_workaround: null,
        tools_mentioned: [],
        solution_status: 'unsolved',
        solved_by: null,
        pay_signal: 'none',
        pay_evidence: null,
        frequency_signal: 'unclear',
        pain_intensity: 3,
        confidence: 'medium',
        reason: 'Too long.',
      },
    ]);

    const generateJson = vi
      .fn()
      .mockResolvedValueOnce({
        text: invalidOnly,
        inputTokens: 80,
        outputTokens: 60,
        estimatedCost: 0,
        cached: false,
        model: 'gemini-3.5-flash-lite',
        promptVersion: 'v2.1',
      })
      .mockResolvedValueOnce({
        text: invalidOnly,
        inputTokens: 90,
        outputTokens: 60,
        estimatedCost: 0,
        cached: false,
        model: 'gemini-3.5-flash-lite',
        promptVersion: 'v2.1',
      });

    const res = await processExtractJob(
      { itemId: mockItemDoc._id },
      { gateway: { generateJson } as unknown as GeminiGateway, logger },
    );

    expect(res.extractedCount).toBe(0);
    expect(mockItemDoc.extractionStatus).toBe('failed_retryable');
    expect(mockItemDoc.errorCode).toBe('VALIDATION_FAILED');
    expect(mockItemDoc.attempts).toBe(2);
    expect(
      computeSolvedByIsAnnouncedProduct('question', 'Cloudflare', 'Tell HN: Cloudflare'),
    ).toBe(false);
    expect(
      computeSolvedByIsAnnouncedProduct(
        'builder_announcement',
        'Rodeo',
        'Show HN: Rodeo – Browser CAD',
      ),
    ).toBe(true);
  });

  it('extracts and stores problemScope and affectedPopulation with prompt v2.2', async () => {
    const generateJson = vi.fn().mockResolvedValueOnce({
      text: JSON.stringify([
        {
          author: 'post author',
          post_type: 'complaint',
          evidence_voice: 'first_hand_experience',
          pain_statement: 'Founders spend Friday afternoons matching Stripe payouts manually.',
          verbatim_quote: 'Every Friday I spend 3 hours exporting CSVs from Stripe and matching fees manually.',
          who_has_it: 'small business founders',
          affected_population: 'online merchants and small SaaS founders',
          problem_scope: 'smb_or_professional',
          current_workaround: 'CSV exports',
          tools_mentioned: ['Stripe'],
          solution_status: 'unsolved',
          solved_by: null,
          pay_signal: 'none',
          pay_evidence: null,
          frequency_signal: 'weekly',
          pain_intensity: 4,
          confidence: 'high',
          reason: 'Direct workflow pain.',
        },
      ]),
      inputTokens: 110,
      outputTokens: 140,
      estimatedCost: 0,
      cached: false,
      model: 'gemini-test-model',
      promptVersion: 'v2.2',
    });

    const res = await processExtractJob(
      { itemId: mockItemDoc._id, promptVersionOverride: 'v2.2', force: true },
      { gateway: { generateJson } as unknown as GeminiGateway, logger },
    );

    expect(res.extractedCount).toBe(1);
    expect(createdRecords[0]?.problemScope).toBe('smb_or_professional');
    expect(createdRecords[0]?.affectedPopulation).toBe('online merchants and small SaaS founders');
    expect(generateJson).toHaveBeenCalledWith(
      expect.objectContaining({
        promptVersion: 'v2.2',
        responseSchemaVersion: 'v2.2',
      }),
    );
  });
});
