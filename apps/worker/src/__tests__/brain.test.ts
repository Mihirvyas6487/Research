import pino from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANALYSIS_SCHEMA_VERSION,
  truncateAtWordBoundary,
  type AnalysisV2,
} from '@painradar/shared';
import type { Queue } from 'bullmq';
import type { GeminiGateway } from '../llm/gateway.js';

let mockClusterDoc: Record<string, unknown> | null = null;
let mockPainRecords: Array<Record<string, unknown>> = [];
let mockItems: Array<Record<string, unknown>> = [];
let mockExistingBrief: Record<string, unknown> | null = null;
const createdBrainRuns: Array<Record<string, unknown>> = [];
const savedBriefs: Array<Record<string, unknown>> = [];
const createdKillLogs: Array<Record<string, unknown>> = [];
const updatedClusters: Array<unknown> = [];

vi.mock('@painradar/db', () => ({
  Cluster: {
    findById: vi.fn(() => ({ lean: async () => mockClusterDoc })),
    updateOne: vi.fn(async (filter: unknown, update: unknown) => {
      updatedClusters.push({ filter, update });
    }),
  },
  Settings: {
    findOne: vi.fn(() => ({
      lean: async () => ({
        llmTier: 'free',
        llmModels: { extraction: 'gemini-3.5-flash-lite', analysis: 'gemini-3.5-flash-lite' },
        promptVersions: { extraction: 'v2.1', analysis: 'v2' },
        brainEligibility: {
          minDistinctNonBuilderAuthors: 3,
          minDistinctItems: 2,
          minRecords: 5,
        },
        brainReserveRpd: 5,
        geminiLimits: { default: { rpm: 10, tpm: 100000, rpd: 500 } },
      }),
    })),
  },
  PainRecord: {
    find: vi.fn(() => ({ lean: async () => mockPainRecords })),
  },
  Item: {
    find: vi.fn(() => ({
      select: () => ({ lean: async () => mockItems }),
    })),
  },
  OpportunityBrief: {
    findOne: vi.fn(() => ({ lean: async () => mockExistingBrief })),
    findOneAndUpdate: vi.fn(async (_filter: unknown, update: { $set: Record<string, unknown> }) => {
      const doc = { _id: 'brief-1', ...update.$set };
      savedBriefs.push(doc);
      return doc;
    }),
  },
  BrainRun: {
    create: vi.fn(async (doc: Record<string, unknown>) => {
      createdBrainRuns.push(doc);
      return doc;
    }),
  },
  KillLog: {
    create: vi.fn(async (doc: Record<string, unknown>) => {
      createdKillLogs.push(doc);
      return doc;
    }),
  },
}));

import {
  buildClusterDossier,
  computeDossierHash,
  deriveItemKind,
  trimDossierRecordsToTokenCap,
} from '../brain/dossier.js';
import {
  applyVerdictGuardrails,
  processBrainJob,
  validateAndFilterAnalysisClaims,
} from '../jobs/brainJob.js';
import { GatewayHttpError } from '../llm/gateway.js';
import { loadPrompt } from '../llm/promptRegistry.js';

function makeEligibleFixture() {
  mockClusterDoc = {
    _id: 'cluster-1',
    title: 'Manual Stripe reconciliation',
    summary: 'Founders spend hours matching payouts',
  };
  mockItems = [
    { _id: 'item-1', title: 'Ask HN: Stripe CSV pain', source: 'hn', isPrivate: false },
    { _id: 'item-2', title: 'Show HN: PayoutTool – auto match', source: 'hn', isPrivate: false },
  ];
  mockPainRecords = [
    {
      _id: 'rec-1',
      itemId: 'item-1',
      authorKey: 'hn:u1',
      painStatement: 'Spend 3 hours every Friday matching Stripe CSVs.',
      verbatimQuote: 'Spend 3 hours every Friday matching Stripe CSVs.',
      evidenceVoice: 'first_hand_experience',
      postType: 'question',
      solutionStatus: 'unsolved',
      solvedBy: null,
      solvedByIsAnnouncedProduct: false,
      paySignal: 'pays_to_solve_this',
      painIntensity: 5,
      currentWorkaround: 'Manual CSV',
      tools: ['Stripe'],
      createdAt: new Date('2026-12-01T00:00:00Z'),
    },
    {
      _id: 'rec-2',
      itemId: 'item-1',
      authorKey: 'hn:u2',
      painStatement: 'Refund fees break spreadsheets.',
      verbatimQuote: 'Refund fees break spreadsheets.',
      evidenceVoice: 'commenter_experience',
      postType: 'question',
      solutionStatus: 'unsolved',
      solvedBy: null,
      solvedByIsAnnouncedProduct: false,
      paySignal: 'none',
      painIntensity: 4,
      currentWorkaround: null,
      tools: [],
      createdAt: new Date('2026-12-01T01:00:00Z'),
    },
    {
      _id: 'rec-3',
      itemId: 'item-1',
      authorKey: 'hn:u3',
      painStatement: 'Tax export mismatch.',
      verbatimQuote: 'Tax export mismatch.',
      evidenceVoice: 'commenter_experience',
      postType: 'question',
      solutionStatus: 'solved_by_existing_product',
      solvedBy: 'Xero',
      solvedByIsAnnouncedProduct: false,
      paySignal: 'pays_for_category_only',
      painIntensity: 3,
      currentWorkaround: 'Xero',
      tools: ['Xero'],
      createdAt: new Date('2026-12-01T02:00:00Z'),
    },
    {
      _id: 'rec-4',
      itemId: 'item-2',
      authorKey: 'hn:u4',
      painStatement: 'Multi-currency payouts fail.',
      verbatimQuote: 'Multi-currency payouts fail.',
      evidenceVoice: 'commenter_experience',
      postType: 'builder_announcement',
      solutionStatus: 'unsolved',
      solvedBy: null,
      solvedByIsAnnouncedProduct: false,
      paySignal: 'none',
      painIntensity: 4,
      currentWorkaround: null,
      tools: [],
      createdAt: new Date('2026-12-02T00:00:00Z'),
    },
    {
      _id: 'rec-5',
      itemId: 'item-2',
      authorKey: 'hn:builder',
      painStatement: 'Built PayoutTool for Stripe.',
      verbatimQuote: 'Built PayoutTool for Stripe.',
      evidenceVoice: 'builder_pitch',
      postType: 'builder_announcement',
      solutionStatus: 'solved_by_existing_product',
      solvedBy: 'PayoutTool',
      solvedByIsAnnouncedProduct: true,
      paySignal: 'builder_claim_only',
      painIntensity: 3,
      currentWorkaround: null,
      tools: ['PayoutTool'],
      createdAt: new Date('2026-12-02T01:00:00Z'),
    },
  ];
}

describe('Phase 2 Brain: Dossier, Eligibility, Analysis, Validation & Gate', () => {
  const logger = pino({ level: 'silent' });

  beforeEach(() => {
    mockExistingBrief = null;
    createdBrainRuns.length = 0;
    savedBriefs.length = 0;
    createdKillLogs.length = 0;
    updatedClusters.length = 0;
    makeEligibleFixture();
  });

  it('derives itemKind, trims lowest-intensity records to stay under token cap, and computes deterministic hash', () => {
    expect(deriveItemKind('Show HN: Rodeo')).toBe('show_hn');
    expect(deriveItemKind('Ask HN: Stripe')).toBe('ask_hn');
    expect(deriveItemKind('Launch HN: Pomerado')).toBe('launch_hn');

    const records = Array.from({ length: 10 }, (_, i) => ({
      id: `rec-${i}`,
      itemId: 'item-1',
      itemKind: 'ask_hn' as const,
      source: 'hn',
      authorKey: `hn:u${i}`,
      painStatement: 'A'.repeat(200),
      verifiedQuote: 'B'.repeat(200),
      evidenceVoice: 'first_hand_experience',
      postType: 'question',
      solutionStatus: 'unsolved',
      solvedBy: null,
      solvedByIsAnnouncedProduct: false,
      paySignal: 'none',
      painIntensity: i === 0 ? 1 : 5,
      workaround: null,
      tools: [],
      createdAt: '2026-12-01T00:00:00.000Z',
    }));

    const trimmed = trimDossierRecordsToTokenCap(
      {
        clusterId: 'c1',
        clusterTitle: 'Title',
        clusterSummary: 'Summary',
        recordCount: 10,
        distinctAuthors: 10,
        distinctNonBuilderAuthors: 10,
        distinctItems: 2,
        distinctSources: 1,
        allBuilderPitch: false,
        hasPrivateSource: false,
        dateRange: null,
        weeklyTrend: [],
        countsBySolutionStatus: {},
        countsByPaySignal: {},
        countsByEvidenceVoice: {},
      },
      records,
      700,
    );

    expect(trimmed.trimmedRecordsDropped).toBeGreaterThan(0);
    // Lowest intensity (rec-0, painIntensity=1) must be dropped first
    expect(trimmed.records.some((r) => r.id === 'rec-0')).toBe(false);
    expect(computeDossierHash(records)).toBe(computeDossierHash([...records].reverse()));
  });

  it('marks cluster insufficient_evidence and skips LLM when eligibility thresholds are not met', async () => {
    mockPainRecords = mockPainRecords.slice(0, 2); // < 5 records
    const generateJson = vi.fn();

    const res = await processBrainJob(
      { clusterId: 'cluster-1' },
      { gateway: { generateJson, getDailyUsage: vi.fn(async () => ({ requests: 0 })) } as unknown as GeminiGateway, logger },
    );

    expect(res.status).toBe('insufficient_evidence');
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('skips LLM call when dossierHash and promptVersion are unchanged (Acceptance Test 13)', async () => {
    const built = await buildClusterDossier('cluster-1', { skipClusterUpdate: true });
    mockExistingBrief = {
      _id: 'brief-1',
      clusterId: 'cluster-1',
      dossierHash: built.dossierHash,
      promptVersions: { analysis: 'v2' },
      status: 'hold',
      verdict: 'hold',
    };

    const generateJson = vi.fn();
    const res = await processBrainJob(
      { clusterId: 'cluster-1' },
      { gateway: { generateJson, getDailyUsage: vi.fn(async () => ({ requests: 0 })) } as unknown as GeminiGateway, logger },
    );

    expect(res.status).toBe('unchanged_skipped');
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('drops claims with invalid record_ids and fails as failed_retryable if none remain (Acceptance Test 11)', async () => {
    const invalidJson = JSON.stringify({
      problem_as_job_to_be_done: 'When reconciling, I want auto-match.',
      segment: 'Founders',
      frequency_and_severity: 'Weekly, high (rec-1)',
      alternatives_in_evidence: [],
      disconfirming_evidence: [{ point: 'Xero exists', record_ids: ['rec-3'] }],
      product_feedback: [],
      gap_hypothesis: 'Hypothesis: CSV matching gap',
      evidence_strength: 'moderate',
      claims: [{ claim: 'Hallucinated claim', record_ids: ['non-existent-id'] }],
      missing_evidence: [],
      verdict: 'hold',
      verdict_reason: 'Need more evidence.',
    });

    const check = validateAndFilterAnalysisClaims(invalidJson, new Set(['rec-1', 'rec-3']));
    expect(check.valid).toBe(false);
    expect(check.rejectedClaims).toHaveLength(1);

    const generateJson = vi.fn().mockResolvedValue({
      text: invalidJson,
      inputTokens: 100,
      outputTokens: 80,
      estimatedCost: 0,
      cached: false,
      model: 'gemini-3.5-flash-lite',
      promptVersion: 'v2',
    });

    const res = await processBrainJob(
      { clusterId: 'cluster-1' },
      { gateway: { generateJson, getDailyUsage: vi.fn(async () => ({ requests: 0 })) } as unknown as GeminiGateway, logger },
    );

    expect(generateJson).toHaveBeenCalledTimes(2); // 1 initial + 1 repair retry
    expect(res.status).toBe('failed_retryable');
    expect(savedBriefs[0]?.status).toBe('failed_retryable');
  });

  it('downgrades proceed to hold when distinctNonBuilderAuthors < 3', () => {
    const sampleAnalysis: AnalysisV2 = {
      problem_as_job_to_be_done: 'When X, I want Y, so Z',
      segment: 'Devs',
      frequency_and_severity: 'Daily',
      alternatives_in_evidence: [],
      disconfirming_evidence: [],
      product_feedback: [],
      gap_hypothesis: 'Hypothesis',
      evidence_strength: 'moderate',
      claims: [{ claim: 'Claim', record_ids: ['rec-1'] }],
      missing_evidence: [],
      verdict: 'proceed',
      verdict_reason: 'Strong pain.',
    };

    const res = applyVerdictGuardrails(sampleAnalysis, {
      distinctNonBuilderAuthors: 2,
      allBuilderPitch: false,
    });
    expect(res.verdict).toBe('hold');
    expect(res.downgradedFromProceed).toBe(true);
  });

  it('writes KillLog on drop verdict and preserves disconfirming_evidence (Acceptance Tests 9 & 10)', async () => {
    const dropJson = JSON.stringify({
      problem_as_job_to_be_done: 'When reconciling, I want auto-match.',
      segment: 'Founders',
      frequency_and_severity: 'Weekly (rec-1, rec-2)',
      alternatives_in_evidence: [
        { name: 'PayoutTool', note: 'new competitor of unknown traction', record_ids: ['rec-5'] },
      ],
      disconfirming_evidence: [{ point: 'Solved by Xero', record_ids: ['rec-3'] }],
      product_feedback: [],
      gap_hypothesis: 'Hypothesis: already solved by accounting tools',
      evidence_strength: 'weak',
      claims: [{ claim: 'Existing accounting tools solve it.', record_ids: ['rec-3'] }],
      missing_evidence: [],
      verdict: 'drop',
      verdict_reason: 'Already solved by Xero.',
    });

    const generateJson = vi.fn().mockResolvedValueOnce({
      text: dropJson,
      inputTokens: 150,
      outputTokens: 120,
      estimatedCost: 0,
      cached: false,
      model: 'gemini-3.5-flash-lite',
      promptVersion: 'v2',
    });

    const res = await processBrainJob(
      { clusterId: 'cluster-1' },
      { gateway: { generateJson, getDailyUsage: vi.fn(async () => ({ requests: 0 })) } as unknown as GeminiGateway, logger },
    );

    expect(res.status).toBe('completed');
    expect(res.verdict).toBe('drop');
    expect(savedBriefs[0]?.status).toBe('dropped');
    expect(createdKillLogs).toHaveLength(1);
    expect(createdKillLogs[0]?.reason).toBe('Already solved by Xero.');
  });

  it('defers brain analysis when extractQueue has waiting or active jobs', async () => {
    const fakeExtractQueue = {
      getJobCounts: vi.fn(async () => ({ waiting: 2, active: 1 })),
    } as unknown as Queue;
    const fakeBrainQueue = {
      add: vi.fn(async () => ({ id: 'deferred-1' })),
    } as unknown as Queue;
    const generateJson = vi.fn();

    const res = await processBrainJob(
      { clusterId: 'cluster-1' },
      {
        gateway: { generateJson } as unknown as GeminiGateway,
        extractQueue: fakeExtractQueue,
        brainQueue: fakeBrainQueue,
        logger,
      },
    );

    expect(res.status).toBe('deferred_for_extraction');
    expect(generateJson).not.toHaveBeenCalled();
    expect(fakeBrainQueue.add).toHaveBeenCalledTimes(1);
  });

  it('marks brief failed_retryable (never hold/drop) on gateway 503 error', async () => {
    const generateJson = vi
      .fn()
      .mockRejectedValueOnce(new GatewayHttpError('503', 503, 'HTTP_503', true));

    const res = await processBrainJob(
      { clusterId: 'cluster-1' },
      { gateway: { generateJson, getDailyUsage: vi.fn(async () => ({ requests: 0 })) } as unknown as GeminiGateway, logger },
    );

    expect(res.status).toBe('failed_retryable');
    expect(res.errorCode).toBe('HTTP_503');
    expect(savedBriefs[0]?.status).toBe('failed_retryable');
    expect(createdKillLogs).toHaveLength(0);
  });

  it('computes distinct-author, distinct-item and record counts BEFORE trimming, and preserves at least 1 record per author unless unavoidable', async () => {
    // 5 authors: author-A has 3 records (intensity 1, 2, 5); authors B, C, D have 1 record each (intensity 2)
    const longText = 'X'.repeat(400);
    mockPainRecords = [
      {
        _id: 'rec-a1',
        itemId: 'item-1',
        authorKey: 'hn:authorA',
        painStatement: longText,
        verbatimQuote: longText,
        evidenceVoice: 'first_hand_experience',
        postType: 'question',
        solutionStatus: 'unsolved',
        solvedBy: null,
        solvedByIsAnnouncedProduct: false,
        paySignal: 'none',
        painIntensity: 1,
        currentWorkaround: null,
        tools: [],
        createdAt: new Date('2026-12-01T00:00:00Z'),
      },
      {
        _id: 'rec-a2',
        itemId: 'item-1',
        authorKey: 'hn:authorA',
        painStatement: longText,
        verbatimQuote: longText,
        evidenceVoice: 'first_hand_experience',
        postType: 'question',
        solutionStatus: 'unsolved',
        solvedBy: null,
        solvedByIsAnnouncedProduct: false,
        paySignal: 'none',
        painIntensity: 2,
        currentWorkaround: null,
        tools: [],
        createdAt: new Date('2026-12-01T01:00:00Z'),
      },
      {
        _id: 'rec-a3',
        itemId: 'item-2',
        authorKey: 'hn:authorA',
        painStatement: longText,
        verbatimQuote: longText,
        evidenceVoice: 'first_hand_experience',
        postType: 'question',
        solutionStatus: 'unsolved',
        solvedBy: null,
        solvedByIsAnnouncedProduct: false,
        paySignal: 'none',
        painIntensity: 5,
        currentWorkaround: null,
        tools: [],
        createdAt: new Date('2026-12-01T02:00:00Z'),
      },
      {
        _id: 'rec-b1',
        itemId: 'item-2',
        authorKey: 'hn:authorB',
        painStatement: longText,
        verbatimQuote: longText,
        evidenceVoice: 'commenter_experience',
        postType: 'question',
        solutionStatus: 'unsolved',
        solvedBy: null,
        solvedByIsAnnouncedProduct: false,
        paySignal: 'none',
        painIntensity: 2,
        currentWorkaround: null,
        tools: [],
        createdAt: new Date('2026-12-01T03:00:00Z'),
      },
      {
        _id: 'rec-c1',
        itemId: 'item-2',
        authorKey: 'hn:authorC',
        painStatement: longText,
        verbatimQuote: longText,
        evidenceVoice: 'commenter_experience',
        postType: 'question',
        solutionStatus: 'unsolved',
        solvedBy: null,
        solvedByIsAnnouncedProduct: false,
        paySignal: 'none',
        painIntensity: 2,
        currentWorkaround: null,
        tools: [],
        createdAt: new Date('2026-12-01T04:00:00Z'),
      },
    ];

    // Token cap tight enough to force dropping 2 records, leaving 3 (1 per author)
    const built = await buildClusterDossier('cluster-1', {
      maxTokens: 1100,
      skipClusterUpdate: true,
    });

    // Counts MUST reflect all 5 pre-trimmed records
    expect(built.dossier.recordCount).toBe(5);
    expect(built.dossier.distinctAuthors).toBe(3);
    expect(built.dossier.distinctNonBuilderAuthors).toBe(3);
    expect(built.dossier.distinctItems).toBe(2);
    expect(built.dossier.trimmedRecordsDropped).toBe(2);

    // Must drop authorA's lowest-intensity duplicates (rec-a1, rec-a2) while preserving authorB and authorC
    const keptAuthors = new Set(built.dossier.records.map((r) => r.authorKey));
    expect(keptAuthors.has('hn:authorA')).toBe(true);
    expect(keptAuthors.has('hn:authorB')).toBe(true);
    expect(keptAuthors.has('hn:authorC')).toBe(true);
    expect(built.dossier.records.some((r) => r.id === 'rec-a3')).toBe(true);
  });

  it('runs dryRun on an ineligible cluster without touching gate, kill_log, or lastBrainRunAt', async () => {
    mockPainRecords = mockPainRecords.slice(0, 2); // ineligible (< 5 records)
    const dropJson = JSON.stringify({
      problem_as_job_to_be_done: 'When reconciling, I want auto-match.',
      segment: 'Founders',
      frequency_and_severity: 'Weekly (rec-1)',
      alternatives_in_evidence: [],
      disconfirming_evidence: [],
      product_feedback: [],
      gap_hypothesis: 'Hypothesis',
      evidence_strength: 'weak',
      claims: [{ claim: 'Claim', record_ids: ['rec-1'] }],
      missing_evidence: [],
      verdict: 'drop',
      verdict_reason: 'Too few records.',
    });

    const generateJson = vi.fn().mockResolvedValueOnce({
      text: dropJson,
      inputTokens: 100,
      outputTokens: 80,
      estimatedCost: 0,
      cached: false,
      model: 'gemini-3.5-flash-lite',
      promptVersion: 'v2',
    });

    const res = await processBrainJob(
      { clusterId: 'cluster-1', dryRun: true },
      { gateway: { generateJson, getDailyUsage: vi.fn(async () => ({ requests: 0 })) } as unknown as GeminiGateway, logger },
    );

    expect(res.status).toBe('completed');
    expect(savedBriefs[0]?.status).toBe('dry_run');
    expect(savedBriefs[0]?.isDryRun).toBe(true);
    expect(savedBriefs[0]?.ineligibilityReason).toContain('recordCount 2 < 5');
    expect(createdKillLogs).toHaveLength(0);
    expect(updatedClusters).toHaveLength(0);
  });

  it('strips product_feedback IDs from claims and frequency_and_severity, and returns hold when all records are product feedback', async () => {
    // Mixed case: 1 real pain record (rec-1) + 1 product_feedback record (rec-2)
    const mixedRaw = JSON.stringify({
      cluster_label: 'Stripe reconciliation pain',
      problem_as_job_to_be_done: 'When reconciling payouts, I want automation, so I save time.',
      segment: 'Founders',
      frequency_and_severity: 'Weekly pain (rec-1, rec-2).',
      alternatives_in_evidence: [],
      disconfirming_evidence: [],
      product_feedback: [{ point: 'Landing page unclear', record_ids: ['rec-2'] }],
      sub_problems: [{ label: 'CSV matching', record_ids: ['rec-1'] }],
      cluster_coherence: 'coherent',
      gap_hypothesis: 'Hypothesis',
      evidence_strength: 'weak',
      claims: [
        { claim: 'Manual CSV matching', record_ids: ['rec-1', 'rec-2'] },
        { claim: 'Only PF claim', record_ids: ['rec-2'] },
      ],
      missing_evidence: [],
      verdict: 'hold',
      verdict_reason: 'Too few records.',
    });

    const mixedVal = validateAndFilterAnalysisClaims(mixedRaw, new Set(['rec-1', 'rec-2']));
    expect(mixedVal.valid).toBe(true);
    expect(mixedVal.analysis?.claims).toEqual([
      { claim: 'Manual CSV matching', record_ids: ['rec-1'] },
    ]);
    expect(mixedVal.analysis?.frequency_and_severity).not.toContain('rec-2');

    // Slack 2-record case: both records are product_feedback
    mockPainRecords = mockPainRecords.slice(0, 2);
    const slackAllPfJson = JSON.stringify({
      cluster_label: 'Slack replacement feedback',
      problem_as_job_to_be_done: 'When evaluating alternatives, I want privacy info, so I can trust it.',
      segment: 'Slack users',
      frequency_and_severity: '2 records (rec-1, rec-2).',
      alternatives_in_evidence: [],
      disconfirming_evidence: [],
      product_feedback: [
        { point: 'Privacy concern', record_ids: ['rec-1'] },
        { point: 'Unclear landing page', record_ids: ['rec-2'] },
      ],
      sub_problems: [],
      cluster_coherence: 'coherent',
      gap_hypothesis: 'Hypothesis',
      evidence_strength: 'weak',
      claims: [{ claim: 'Feedback claim', record_ids: ['rec-1', 'rec-2'] }],
      missing_evidence: [],
      verdict: 'hold',
      verdict_reason: 'Product feedback only.',
    });

    const generateJson = vi.fn().mockResolvedValueOnce({
      text: slackAllPfJson,
      inputTokens: 100,
      outputTokens: 80,
      estimatedCost: 0,
      cached: false,
      model: 'gemini-3.5-flash-lite',
      promptVersion: 'v2.1',
    });

    const res = await processBrainJob(
      { clusterId: 'cluster-1', dryRun: true },
      { gateway: { generateJson, getDailyUsage: vi.fn(async () => ({ requests: 0 })) } as unknown as GeminiGateway, logger },
    );

    expect(res.status).toBe('completed');
    expect(res.verdict).toBe('hold');
    expect(savedBriefs[0]?.status).toBe('dry_run');
    expect(savedBriefs[0]?.verdictReason).toBe('only product-feedback evidence');
    expect(savedBriefs[0]?.errorCode).toBeNull();
  });

  it('loads analysis.v2.1 prompt with new fields/rules, bumps ANALYSIS_SCHEMA_VERSION, and truncates fallback titles at word boundary', () => {
    expect(ANALYSIS_SCHEMA_VERSION).toBe('v2.1');
    const p = loadPrompt('analysis', 'v2.1');
    expect(p.content).toContain('cluster_label');
    expect(p.content).toContain('sub_problems');
    expect(p.content).toContain('cluster_coherence');
    expect(p.content).toContain('analogy or reference point');

    const longPain =
      'Managing context across multiple parallel AI agent sessions and repositories is frustrating';
    const truncated = truncateAtWordBoundary(longPain, 45);
    expect(truncated.endsWith('...')).toBe(true);
    expect(truncated.length).toBeLessThanOrEqual(48);
    expect(truncated).toBe('Managing context across multiple parallel AI...');
  });
});
