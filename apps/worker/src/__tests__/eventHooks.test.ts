import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  enqueueEventMock,
  mockClusterDoc,
  mockPipelineRuns,
  mockRedisStore,
} = vi.hoisted(() => ({
  enqueueEventMock: vi.fn(async () => ({ status: 'bundled_pending' })),
  mockClusterDoc: {
    _id: 'cluster-1',
    title: 'Parallel agent sessions',
    eligibility: 'insufficient_evidence' as string,
    dossierHash: '' as string,
    score: 8.2,
    memberIds: ['pr-1', 'pr-2', 'pr-3', 'pr-4', 'pr-5'],
    manualOverrides: {},
  },
  mockPipelineRuns: new Map<string, Record<string, unknown>>(),
  mockRedisStore: new Map<string, string>(),
}));

vi.mock('../notify/emailService.js', () => ({
  defaultEmailCoordinator: {
    enqueueEvent: enqueueEventMock,
  },
}));

vi.mock('@painradar/db', () => {
  const records = [
    {
      _id: 'r1',
      itemId: 'i1',
      authorKey: 'a1',
      authorLabel: 'dev1',
      evidenceVoice: 'first_hand',
      painStatement: 'Losing track of sessions',
      verbatimQuote: 'I lose track of 5 sessions',
      painIntensity: 4,
      paySignal: 'none',
      solutionStatus: 'unsolved',
      quoteVerified: true,
      isLatest: true,
      notRelevant: false,
      createdAt: new Date('2026-12-01T00:00:00Z'),
    },
    {
      _id: 'r2',
      itemId: 'i2',
      authorKey: 'a2',
      authorLabel: 'dev2',
      evidenceVoice: 'first_hand',
      painStatement: 'Context switching across terminals',
      verbatimQuote: 'Too many terminals open',
      painIntensity: 4,
      paySignal: 'pays_for_category_only',
      solutionStatus: 'unsolved',
      quoteVerified: true,
      isLatest: true,
      notRelevant: false,
      createdAt: new Date('2026-12-02T00:00:00Z'),
    },
    {
      _id: 'r3',
      itemId: 'i2',
      authorKey: 'a3',
      authorLabel: 'dev3',
      evidenceVoice: 'commenter_experience',
      painStatement: 'Hard to see which agent finished',
      verbatimQuote: 'Which agent is waiting for input?',
      painIntensity: 3,
      paySignal: 'none',
      solutionStatus: 'unsolved',
      quoteVerified: true,
      isLatest: true,
      notRelevant: false,
      createdAt: new Date('2026-12-03T00:00:00Z'),
    },
    {
      _id: 'r4',
      itemId: 'i1',
      authorKey: 'a4',
      authorLabel: 'dev4',
      evidenceVoice: 'first_hand',
      painStatement: 'Git worktrees collide',
      verbatimQuote: 'Worktrees get messy fast',
      painIntensity: 4,
      paySignal: 'none',
      solutionStatus: 'unsolved',
      quoteVerified: true,
      isLatest: true,
      notRelevant: false,
      createdAt: new Date('2026-12-04T00:00:00Z'),
    },
    {
      _id: 'r5',
      itemId: 'i2',
      authorKey: 'a5',
      authorLabel: 'dev5',
      evidenceVoice: 'first_hand',
      painStatement: 'No unified status bar',
      verbatimQuote: 'Need a unified status view',
      painIntensity: 5,
      paySignal: 'pays_to_solve_this',
      solutionStatus: 'unsolved',
      quoteVerified: true,
      isLatest: true,
      notRelevant: false,
      createdAt: new Date('2026-12-05T00:00:00Z'),
    },
  ];

  const items = [
    { _id: 'i1', title: 'Ask HN: Agent sessions', source: 'hn', url: 'https://hn.test/1', kind: 'ask_hn' },
    { _id: 'i2', title: 'Parallel agent pain', source: 'stackexchange', url: 'https://se.test/2', kind: 'other' },
  ];

  return {
    Cluster: {
      findById: vi.fn(() => ({ lean: async () => ({ ...mockClusterDoc }) })),
      updateOne: vi.fn(async (_f: unknown, u: { $set: Record<string, unknown> }) => {
        Object.assign(mockClusterDoc, u.$set);
      }),
    },
    PainRecord: {
      find: vi.fn(() => ({ lean: async () => records })),
    },
    Item: {
      find: vi.fn(() => ({
        select: () => ({ lean: async () => items }),
        lean: async () => items,
      })),
    },
    Settings: {
      findOne: vi.fn(() => ({
        lean: async () => ({
          brainEligibility: {
            minRecords: 5,
            minDistinctItems: 2,
            minDistinctNonBuilderAuthors: 3,
          },
          llmModels: {
            evidencePlan: 'gemini-test',
            concepts: 'gemini-test',
            critic: 'gemini-test',
            validation: 'gemini-test',
          },
          promptVersions: { evidencePlan: 'v2', concepts: 'v2', critic: 'v2.1', validation: 'v2' },
        }),
      })),
    },
    OpportunityBrief: {
      findById: vi.fn(),
    },
    BrainRun: { create: vi.fn() },
    KillLog: { find: vi.fn(() => ({ sort: () => ({ limit: () => ({ select: () => ({ lean: async () => [] }) }) }) })) },
    SpeculativeConceptRun: { create: vi.fn() },
    PipelineRun: {
      create: vi.fn(async (doc: Record<string, unknown>) => {
        const id = `run-${mockPipelineRuns.size + 1}`;
        const full = {
          ...doc,
          _id: id,
          startedAt: doc.startedAt ?? new Date(Date.now() - 150_000),
          save: vi.fn(async function (this: Record<string, unknown>) {
            mockPipelineRuns.set(id, { ...this });
            return this;
          }),
        };
        mockPipelineRuns.set(id, full);
        return full;
      }),
      findById: vi.fn((id: string) => {
        const found = mockPipelineRuns.get(id) ?? null;
        if (!found) return null;
        return Object.assign(found, {
          lean: async () => found,
        });
      }),
      updateOne: vi.fn(async ({ _id }: { _id: string }, update: { $inc?: Record<string, number> }) => {
        const found = mockPipelineRuns.get(_id);
        if (found && update.$inc) {
          const counts = (found.counts ?? {}) as Record<string, number>;
          for (const [k, v] of Object.entries(update.$inc)) {
            const key = k.replace('counts.', '');
            counts[key] = (counts[key] ?? 0) + v;
          }
          found.counts = counts;
        }
      }),
    },
  };
});

import { OpportunityBrief } from '@painradar/db';
import { buildClusterDossier } from '../brain/dossier.js';
import { runPhase3ForBrief } from '../brain/phase3.js';
import {
  finishPipelineRun,
  initBatchPipelineRun,
  recordBatchJobCompletion,
  startPipelineRun,
} from '../notify/pipelineRuns.js';

describe('Notification event hooks (clusterEligible, briefReady, manual pipeline_runs)', () => {
  beforeEach(() => {
    enqueueEventMock.mockClear();
    mockPipelineRuns.clear();
    mockRedisStore.clear();
    mockClusterDoc.eligibility = 'insufficient_evidence';
    mockClusterDoc.dossierHash = '';
  });

  it('emits clusterEligible once per (clusterId, dossierHash) and re-emits when dossierHash changes', async () => {
    const first = await buildClusterDossier('cluster-1');
    expect(first.eligible).toBe(true);
    expect(first.becameEligible).toBe(true);
    expect(enqueueEventMock).toHaveBeenCalledTimes(1);
    expect(enqueueEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: `cluster-eligible:cluster-1:${first.dossierHash}`,
        eventType: 'clusterEligible',
      }),
    );

    // Same clusterId + same dossierHash -> does not re-emit
    enqueueEventMock.mockClear();
    const second = await buildClusterDossier('cluster-1');
    expect(second.becameEligible).toBe(false);
    expect(enqueueEventMock).not.toHaveBeenCalled();

    // Changed dossierHash -> re-emits
    mockClusterDoc.dossierHash = 'older-hash';
    const third = await buildClusterDossier('cluster-1');
    expect(third.becameEligible).toBe(true);
    expect(enqueueEventMock).toHaveBeenCalledTimes(1);
  });

  it('emits briefReady for live Phase 3 evidence plan and never emits for dry-run briefs', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never;
    const validEvidencePlan = {
      evidence_needed: [
        {
          addresses: 'Willingness to pay',
          stage: '1_prevalence_and_severity',
          description: 'Check prevalence',
          proposed_threshold: '>= 50%',
          rationale: 'Baseline signal',
        },
      ],
      collection_channels: [
        {
          channel_type: 'forum',
          name: 'r/ClaudeAI',
          why_relevant: 'Active agent users',
          search_phrases: ['multiple sessions'],
          verify_exists: true,
        },
      ],
      interview_targets: [{ role: 'dev1', why_this_role: 'Cited in r1', record_ids: ['r1'] }],
      interview_questions: [
        { question: 'Q1?', purpose: 'P1' },
        { question: 'Q2?', purpose: 'P2' },
        { question: 'Q3?', purpose: 'P3' },
        { question: 'Q4?', purpose: 'P4' },
        { question: 'Q5?', purpose: 'P5' },
      ],
      stop_criteria: ['Drop if < 2 pay'],
    };
    const gateway = {
      generateJson: vi.fn(async () => ({
        ok: true,
        value: validEvidencePlan,
        tokensIn: 100,
        tokensOut: 100,
        rawOutput: '{}',
        errorCode: null,
        errorMessage: null,
      })),
    } as never;

    // 1. Live hold brief -> emits briefReady
    vi.mocked(OpportunityBrief.findById).mockResolvedValueOnce({
      _id: 'brief-live',
      clusterId: 'cluster-1',
      briefTitle: 'Agent sessions',
      verdict: 'hold',
      holdType: 'payment_evidence_missing',
      status: 'hold',
      isDryRun: false,
      dossierHash: 'h-live',
      phase3CallCount: 0,
      analysis: { missing_evidence: ['Willingness to pay'], product_feedback: [] },
      save: vi.fn(async () => undefined),
    } as never);

    await runPhase3ForBrief('brief-live', { gateway, logger, stage: 'evidence_plan', force: true });
    expect(enqueueEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKey: 'brief-ready:evidence-plan:brief-live:h-live',
        eventType: 'briefReady',
        summaryLines: expect.arrayContaining([
          'Verdict: hold (payment_evidence_missing)',
          'Evidence plan: done',
        ]),
      }),
    );

    // 2. Dry-run hold brief -> NEVER emits briefReady
    enqueueEventMock.mockClear();
    vi.mocked(OpportunityBrief.findById).mockResolvedValueOnce({
      _id: 'brief-dry',
      clusterId: 'cluster-1',
      briefTitle: 'Dry run brief',
      verdict: 'hold',
      holdType: 'payment_evidence_missing',
      status: 'dry_run',
      isDryRun: true,
      dossierHash: 'h-dry',
      phase3CallCount: 0,
      analysis: { missing_evidence: ['Willingness to pay'], product_feedback: [] },
      save: vi.fn(async () => undefined),
    } as never);

    await runPhase3ForBrief('brief-dry', { gateway, logger, stage: 'evidence_plan', force: true });
    expect(enqueueEventMock).not.toHaveBeenCalled();
  });

  it('tracks manual pipeline_runs and emits longManualJobFinished for backfill, clustering, brain_run, and golden_set', async () => {
    for (const jobType of ['backfill', 'clustering'] as const) {
      enqueueEventMock.mockClear();
      const run = await startPipelineRun('manual', jobType);
      await finishPipelineRun(String(run._id), { status: 'completed' });
      expect(enqueueEventMock).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'longManualJobFinished',
          title: `Manual ${jobType} completed`,
        }),
      );
    }

    // Batch manual jobs (brain_run & golden_set) finish when remaining hits 0
    const mockRedis = {
      set: vi.fn(async (k: string, v: string) => {
        mockRedisStore.set(k, v);
        return 'OK';
      }),
      decr: vi.fn(async (k: string) => {
        const next = Number(mockRedisStore.get(k) ?? '0') - 1;
        mockRedisStore.set(k, String(next));
        return next;
      }),
      del: vi.fn(async (k: string) => {
        mockRedisStore.delete(k);
        return 1;
      }),
    } as never;

    enqueueEventMock.mockClear();
    const brainBatch = await initBatchPipelineRun('brain_run', 2, mockRedis);
    await recordBatchJobCompletion(String(brainBatch._id), mockRedis, { briefsAnalyzed: 1 });
    expect(enqueueEventMock).not.toHaveBeenCalled();
    await recordBatchJobCompletion(String(brainBatch._id), mockRedis, { briefsAnalyzed: 1 });
    expect(enqueueEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'longManualJobFinished',
        title: 'Manual brain_run completed',
      }),
    );

    enqueueEventMock.mockClear();
    const goldenBatch = await initBatchPipelineRun('golden_set', 1, mockRedis);
    await recordBatchJobCompletion(String(goldenBatch._id), mockRedis, { extracted: 1 });
    expect(enqueueEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'longManualJobFinished',
        title: 'Manual golden_set completed',
      }),
    );
  });
});
