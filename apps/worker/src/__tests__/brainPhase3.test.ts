import pino from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeminiGateway } from '../llm/gateway.js';

let mockClusterDoc: Record<string, unknown> | null = null;
let mockPainRecords: Array<Record<string, unknown>> = [];
let mockItems: Array<Record<string, unknown>> = [];
let mockBriefDoc: Record<string, unknown> | null = null;
const createdBrainRuns: Array<Record<string, unknown>> = [];
const createdKillLogs: Array<Record<string, unknown>> = [];
const createdSpeculativeRuns: Array<Record<string, unknown>> = [];

vi.mock('@painradar/db', () => ({
  Cluster: {
    findById: vi.fn(() => ({ lean: async () => mockClusterDoc })),
  },
  Settings: {
    findOne: vi.fn(() => ({
      lean: async () => ({
        llmTier: 'free',
        llmModels: { extraction: 'gemini-3.5-flash-lite', analysis: 'gemini-2.5-flash' },
        promptVersions: {
          analysis: 'v2.2',
          concepts: 'v2',
          critic: 'v2.1',
          validation: 'v2',
          evidencePlan: 'v2',
        },
        constraintProfile: {
          skills: 'MERN, Python',
          advantages: '',
          avoidDomains: 'Hardware, IoT',
        },
        thresholds: { conceptOverlapMax: 0.4 },
        brainEligibility: {
          minDistinctNonBuilderAuthors: 3,
          minDistinctItems: 2,
          minRecords: 5,
        },
        brainTemperatures: {
          concepts: 0.8,
          critic: 0.1,
          validationPlan: 0.4,
          evidencePlan: 0.3,
        },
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
  BrainRun: {
    create: vi.fn(async (doc: Record<string, unknown>) => {
      createdBrainRuns.push(doc);
      return { _id: `run-${createdBrainRuns.length}`, ...doc };
    }),
  },
  KillLog: {
    find: vi.fn(() => ({
      sort: () => ({ limit: () => ({ select: () => ({ lean: async () => [] }) }) }),
    })),
    create: vi.fn(async (doc: Record<string, unknown>) => {
      createdKillLogs.push(doc);
      return doc;
    }),
  },
  OpportunityBrief: {
    findById: vi.fn(() => {
      if (!mockBriefDoc) return null;
      const doc = mockBriefDoc;
      return Object.assign(doc, {
        lean: async () => doc,
        markModified: vi.fn(),
        save: vi.fn(async () => doc),
      });
    }),
  },
  SpeculativeConceptRun: {
    create: vi.fn(async (doc: Record<string, unknown>) => {
      createdSpeculativeRuns.push(doc);
      return { _id: `spec-${createdSpeculativeRuns.length}`, ...doc };
    }),
  },
}));

import { KillLog } from '@painradar/db';
import {
  checkConceptsOverlap,
  detectSolutionWordWarnings,
  runPhase3ForBrief,
  runSpeculativeConceptsDryRun,
  validateAndNormalizeCriticOutput,
  validateConceptsOutput,
  validateEvidencePlanOutput,
} from '../brain/phase3.js';
import { validateAndFilterAnalysisClaims } from '../jobs/brainJob.js';
import { loadPrompt } from '../llm/promptRegistry.js';
import { GatewayHttpError } from '../llm/gateway.js';

const logger = pino({ level: 'silent' });

function makeDossierRecords() {
  return [
    {
      _id: 'rec-1',
      itemId: 'item-1',
      authorKey: 'hn:u1',
      painStatement: 'Managing parallel Claude sessions is messy',
      verbatimQuote: 'Managing parallel Claude sessions is messy',
      evidenceVoice: 'first_hand_experience',
      postType: 'question',
      solutionStatus: 'unsolved',
      solvedBy: null,
      solvedByIsAnnouncedProduct: false,
      paySignal: 'pays_to_solve_this',
      painIntensity: 4,
      currentWorkaround: null,
      tools: [],
      createdAt: new Date('2026-12-01T00:00:00Z'),
    },
    {
      _id: 'rec-2',
      itemId: 'item-1',
      authorKey: 'hn:u1', // same author as rec-1!
      painStatement: 'Keeping MCP configs synced across tools',
      verbatimQuote: 'Keeping MCP configs synced across tools',
      evidenceVoice: 'first_hand_experience',
      postType: 'question',
      solutionStatus: 'unsolved',
      solvedBy: null,
      solvedByIsAnnouncedProduct: false,
      paySignal: 'none',
      painIntensity: 3,
      currentWorkaround: null,
      tools: [],
      createdAt: new Date('2026-12-01T01:00:00Z'),
    },
    {
      _id: 'rec-3',
      itemId: 'item-2',
      authorKey: 'hn:u2',
      painStatement: 'Losing overview of agent sessions across repos',
      verbatimQuote: 'Losing overview of agent sessions across repos',
      evidenceVoice: 'commenter_experience',
      postType: 'question',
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
      _id: 'rec-pf',
      itemId: 'item-2',
      authorKey: 'hn:u3',
      painStatement: 'Sign-in wall on announced product',
      verbatimQuote: 'Sign-in wall on announced product',
      evidenceVoice: 'builder_pitch',
      postType: 'builder_announcement',
      solutionStatus: 'unsolved',
      solvedBy: null,
      solvedByIsAnnouncedProduct: false,
      paySignal: 'none',
      painIntensity: 2,
      currentWorkaround: null,
      tools: [],
      createdAt: new Date('2026-12-02T01:00:00Z'),
    },
  ];
}

function makeThreeConceptsJson(overrides?: Partial<Record<string, unknown>>[]) {
  const base = [
    {
      one_liner: 'Local daemon tracking active Claude sessions in menu bar',
      target_customer: 'Solo developers running 3+ terminal agents',
      wedge: 'Zero-config macOS menu bar session monitor',
      mvp_scope: ['Process watcher', 'Menu bar popover'],
      not_in_mvp: ['Cloud sync'],
      pricing_hypothesis: 'Hypothesis: $15 one-time',
      evidence_record_ids: ['rec-1', 'rec-3'],
      assumptions_to_test: ['Devs want passive status'],
      risks: ['OS process detection'],
      overlap_with_other_concepts: 'Distinct desktop utility',
      possible_competitors_to_verify: [],
    },
    {
      one_liner: 'CLI dotfiles syncer for MCP servers and agent hooks',
      target_customer: 'Polyglot engineers switching Cursor and Claude Code',
      wedge: 'Single git-backed YAML for MCP configs',
      mvp_scope: ['Config parser', 'Symlink sync'],
      not_in_mvp: ['GUI editor'],
      pricing_hypothesis: 'Hypothesis: $10/mo team sync',
      evidence_record_ids: ['rec-1', 'rec-2'], // both hn:u1 -> thin (< 2 distinct authors)!
      assumptions_to_test: ['Config schemas stabilize'],
      risks: ['Format churn'],
      overlap_with_other_concepts: 'Distinct CLI config sync',
      possible_competitors_to_verify: [],
    },
    {
      one_liner: 'Hosted audit log for enterprise AI coding compliance',
      target_customer: 'Engineering managers at regulated startups',
      wedge: 'SOC2-ready prompt and diff archive',
      mvp_scope: ['Webhook ingest', 'Searchable log'],
      not_in_mvp: ['Policy blocker'],
      pricing_hypothesis: 'Hypothesis: $49/seat/mo',
      evidence_record_ids: ['rec-1', 'rec-3'],
      assumptions_to_test: ['Managers pay for audit'],
      risks: ['Procurement friction'],
      overlap_with_other_concepts: 'Distinct compliance buyer',
      possible_competitors_to_verify: [],
    },
  ];
  if (overrides) {
    overrides.forEach((o, i) => {
      if (o && base[i]) Object.assign(base[i]!, o);
    });
  }
  return JSON.stringify(base);
}

function makeCriticJson(verdict: 'interview' | 'revise' | 'drop', wrongTotal = 99) {
  return JSON.stringify({
    scores: {
      pain_severity: { score: 4, reason: 'Cited in quotes' },
      frequency: { score: 3, reason: 'Daily coding' },
      money_attached: { score: 2, reason: 'No strong pay evidence' },
      paid_alternatives_exist: { score: 2, reason: 'Unclear' },
      reachable_customers: { score: 4, reason: 'HN/GitHub' },
      buildable_in_3_months: { score: 5, reason: 'Small scope' },
      unfair_advantage: { score: 2, reason: 'None' },
    },
    total: wrongTotal, // deliberately wrong to verify code computes 4+3+2+2+4+5+2 = 22
    killer_risks: ['No willingness to pay'],
    what_must_be_true: ['Devs hit this daily'],
    kill_criteria: ['< 3 interviews booked'],
    cheapest_test: 'Manual concierge test',
    outside_knowledge_claims: ['Cursor has 1M users'],
    verdict,
  });
}

function makeValidationPlanJson() {
  return JSON.stringify({
    who_to_interview: ['Staff engineers running parallel agents'],
    where_to_find_them: ['Claude Code GitHub discussions (respecting rules)'],
    screener_questions: ['Q1?', 'Q2?', 'Q3?'],
    interview_questions: ['P1?', 'P2?', 'P3?', 'P4?', 'P5?', 'P6?'],
    landing_page_test: {
      headline: 'See every agent session',
      promise: 'One bar for all coding agents',
      call_to_action: 'Join pilot',
    },
    success_threshold: '5 of 10 interviews confirm daily pain',
    kill_threshold: '0 of 10 had the problem last week',
    time_box: 10,
  });
}

function makeEvidencePlanJson(withSolutionWord = false) {
  return JSON.stringify({
    evidence_needed: [
      {
        addresses: 'Payment signal',
        stage: '1_prevalence_and_severity',
        description: 'Confirm how often developers lose track of parallel agent sessions',
        proposed_threshold: 'At least 5 of 8 interviewed developers report weekly occurrence',
        rationale: 'Establishes whether friction is recurring rather than rare',
      },
      {
        addresses: 'Payment signal',
        stage: '3_willingness_and_authority_to_pay',
        description: withSolutionWord
          ? 'Check whether they pay for any existing tool or dashboard'
          : 'Check whether they have paid for workflow helpers or spent >2 hrs/wk coping',
        proposed_threshold: 'At least 3 of 8 have spent money or significant time coping',
        rationale: 'Separates mild annoyance from funded pain',
      },
    ],
    collection_channels: [
      {
        channel_type: 'subreddit',
        name: 'r/ClaudeAI',
        why_relevant: 'Active discussions of running parallel coding sessions',
        search_phrases: ['running multiple claude sessions', 'losing track of sessions'],
        verify_exists: true,
      },
    ],
    interview_targets: [
      {
        role: 'Solo developers running multiple AI coding sessions',
        why_this_role: 'Directly mentioned in segment and cited records',
        record_ids: ['rec-1', 'rec-3'],
      },
    ],
    interview_questions: [
      { question: 'Do you ever run more than one coding session at a time, and how often?', purpose: 'Whether and when' },
      { question: 'Tell me about the last time you switched between multiple sessions.', purpose: 'Last time' },
      { question: 'What did you do to keep track of what each session was doing?', purpose: 'What they did' },
      { question: 'Roughly how much time did that cost you that week?', purpose: 'Time cost' },
      { question: 'Have you tried or paid for anything to help—roughly, if comfortable?', purpose: 'Tried or paid for' },
    ],
    stop_criteria: ['Fewer than 2 of 8 interviewed developers report weekly coordination friction'],
  });
}

describe('Phase 3: Concepts, Critic, Validation Plan, Evidence Plan & Speculative Dry-Run', () => {
  beforeEach(() => {
    createdBrainRuns.length = 0;
    createdKillLogs.length = 0;
    createdSpeculativeRuns.length = 0;
    mockClusterDoc = {
      _id: 'cluster-1',
      title: 'Agent session management',
      summary: 'Coordinating parallel sessions',
    };
    mockItems = [
      { _id: 'item-1', title: 'Ask HN: agent context', source: 'hn', isPrivate: false },
      { _id: 'item-2', title: 'Show HN: Fleetlayer', source: 'hn', isPrivate: false },
    ];
    mockPainRecords = makeDossierRecords();
    mockBriefDoc = {
      _id: 'brief-1',
      clusterId: 'cluster-1',
      dossierHash: 'hash-1',
      isDryRun: false,
      verdict: 'proceed',
      verdictReason: 'Strong evidence',
      status: 'awaiting_concepts',
      conceptsStatus: 'pending',
      evidencePlanStatus: null,
      concepts: [],
      evidencePlan: null,
      phase3CallCount: 0,
      promptVersions: { analysis: 'v2.1' },
      analysis: {
        cluster_label: 'AI agent session coordination',
        problem_as_job_to_be_done: 'When running agents, I want overview, so I avoid drift.',
        segment: 'Developers',
        frequency_and_severity: 'Daily (rec-1, rec-3)',
        alternatives_in_evidence: [],
        disconfirming_evidence: [],
        product_feedback: [{ point: 'Sign-in wall', record_ids: ['rec-pf'] }],
        sub_problems: [],
        cluster_coherence: 'coherent',
        gap_hypothesis: 'No unified bar',
        evidence_strength: 'moderate',
        claims: [{ claim: 'Session friction', record_ids: ['rec-1', 'rec-3'] }],
        missing_evidence: ['Payment signal'],
        verdict: 'proceed',
        verdict_reason: 'Strong evidence',
      },
    };
  });

  it('rejects concepts citing missing or product_feedback record IDs', () => {
    const dossier = {
      records: makeDossierRecords().map((r) => ({
        id: String(r._id),
        authorKey: r.authorKey,
        evidenceVoice: r.evidenceVoice,
      })),
    } as never;
    const pfIds = new Set(['rec-pf']);

    const badMissing = validateConceptsOutput(
      makeThreeConceptsJson([{ evidence_record_ids: ['non-existent-id'] }]),
      dossier,
      pfIds,
    );
    expect(badMissing.valid).toBe(false);
    expect(badMissing.errorSummary).toContain('unknown/out-of-cluster');

    const badPf = validateConceptsOutput(
      makeThreeConceptsJson([{ evidence_record_ids: ['rec-1', 'rec-pf'] }]),
      dossier,
      pfIds,
    );
    expect(badPf.valid).toBe(false);
    expect(badPf.errorSummary).toContain('product_feedback');
  });

  it('marks concepts thin when fewer than 2 distinct authors are cited and detects builderOnly', () => {
    const dossier = {
      records: makeDossierRecords().map((r) => ({
        id: String(r._id),
        authorKey: r.authorKey,
        evidenceVoice: r.evidenceVoice,
      })),
    } as never;

    const res = validateConceptsOutput(makeThreeConceptsJson(), dossier, new Set());
    expect(res.valid).toBe(true);
    // Concept 0 cites rec-1 (u1) + rec-3 (u2) -> 2 distinct authors -> not thin
    expect(res.entries[0]?.isThin).toBe(false);
    // Concept 1 cites rec-1 (u1) + rec-2 (u1) -> 1 distinct author -> thin!
    expect(res.entries[1]?.isThin).toBe(true);
    // Concept citing only rec-pf (builder_pitch) -> builderOnly=true
    const builderRes = validateConceptsOutput(
      makeThreeConceptsJson([{ evidence_record_ids: ['rec-pf'] }]),
      dossier,
      new Set(),
    );
    expect(builderRes.entries[0]?.builderOnly).toBe(true);
  });

  it('computes critic totals in code and always labels outside_knowledge_claims verifyBySearch', () => {
    const criticRes = validateAndNormalizeCriticOutput(makeCriticJson('drop', 99));
    expect(criticRes.valid).toBe(true);
    expect(criticRes.critic?.total).toBe(22);
    expect(criticRes.critic?.outside_knowledge_claims).toEqual([
      { claim: 'Cursor has 1M users', verifyBySearch: true },
    ]);
  });

  it('treats overlap as non-fatal after 1 repair and never writes kill_log from critic drop', async () => {
    const overlappingConcepts = makeThreeConceptsJson([
      {
        one_liner: 'Local macOS menu bar monitor for parallel Claude agent sessions',
        target_customer: 'Solo developers running parallel Claude agent sessions',
        wedge: 'macOS menu bar monitor for Claude sessions',
      },
      {
        one_liner: 'Local macOS menu bar monitor for parallel Claude agent sessions',
        target_customer: 'Solo developers running parallel Claude agent sessions',
        wedge: 'macOS menu bar monitor for Claude sessions',
      },
    ]);
    expect(
      checkConceptsOverlap(JSON.parse(overlappingConcepts), 0.4).hasOverlap,
    ).toBe(true);

    const generateJson = vi
      .fn()
      // 1st concepts call -> overlapping
      .mockResolvedValueOnce({ text: overlappingConcepts, inputTokens: 10, outputTokens: 10, model: 'm' })
      // repair concepts call -> still overlapping -> kept with overlapWarning=true!
      .mockResolvedValueOnce({ text: overlappingConcepts, inputTokens: 10, outputTokens: 10, model: 'm' })
      // 3 critic calls: interview, revise, drop
      .mockResolvedValueOnce({ text: makeCriticJson('interview'), inputTokens: 10, outputTokens: 10, model: 'm' })
      .mockResolvedValueOnce({ text: makeCriticJson('revise'), inputTokens: 10, outputTokens: 10, model: 'm' })
      .mockResolvedValueOnce({ text: makeCriticJson('drop'), inputTokens: 10, outputTokens: 10, model: 'm' })
      // 1 validation plan call (ONLY for interview concept!)
      .mockResolvedValueOnce({ text: makeValidationPlanJson(), inputTokens: 10, outputTokens: 10, model: 'm' });

    const res = await runPhase3ForBrief('brief-1', {
      gateway: { generateJson } as unknown as GeminiGateway,
      logger,
    });

    expect(res.status).toBe('completed');
    expect(generateJson).toHaveBeenCalledTimes(6); // 2 concepts + 3 critic + 1 validation
    const concepts = mockBriefDoc!.concepts as Array<Record<string, unknown>>;
    expect(concepts[0]?.overlapWarning).toBe(true);
    expect(concepts[0]?.validationStatus).toBe('done');
    expect(concepts[1]?.validationStatus).toBe('skipped');
    expect(concepts[2]?.validationStatus).toBe('skipped');
    // Critic drop NEVER writes kill_log; KillLog.find only queries human_kill
    expect(KillLog.find).toHaveBeenCalledWith({
      origin: 'human_kill',
      superseded: { $ne: true },
    });
    expect(createdKillLogs).toHaveLength(0);
    expect(mockBriefDoc!.status).toBe('new');
  });

  it('keeps verdict and brief.status intact on partial Phase 3 failure and respects call cap', async () => {
    const generateJson = vi
      .fn()
      .mockResolvedValueOnce({ text: makeThreeConceptsJson(), inputTokens: 10, outputTokens: 10, model: 'm' })
      // Critic 1 fails with 503
      .mockRejectedValueOnce(new GatewayHttpError('503', 503, 'HTTP_503', true))
      // Critic 2 & 3 succeed
      .mockResolvedValueOnce({ text: makeCriticJson('revise'), inputTokens: 10, outputTokens: 10, model: 'm' })
      .mockResolvedValueOnce({ text: makeCriticJson('drop'), inputTokens: 10, outputTokens: 10, model: 'm' });

    const res = await runPhase3ForBrief('brief-1', {
      gateway: { generateJson } as unknown as GeminiGateway,
      logger,
    });

    expect(res.status).toBe('partial_failed_retryable');
    expect(mockBriefDoc!.verdict).toBe('proceed');
    expect(mockBriefDoc!.status).toBe('awaiting_concepts'); // NOT failed_retryable!
    const concepts = mockBriefDoc!.concepts as Array<Record<string, unknown>>;
    expect(concepts[0]?.criticStatus).toBe('failed_retryable');
    expect(concepts[1]?.criticStatus).toBe('done');
    expect(mockBriefDoc!.phase3CallCount).toBeLessThanOrEqual(8);
  });

  it('hold and drop briefs never run concepts; hold runs evidence plan once per dossierHash', async () => {
    // Drop brief
    mockBriefDoc!.verdict = 'drop';
    mockBriefDoc!.status = 'dropped';
    const generateJson = vi.fn();
    const dropRes = await runPhase3ForBrief('brief-1', {
      gateway: { generateJson } as unknown as GeminiGateway,
      logger,
    });
    expect(dropRes.status).toBe('skipped');
    expect(generateJson).not.toHaveBeenCalled();

    // Hold brief -> evidence plan v2 + solution word warning (non-fatal)
    mockBriefDoc!.verdict = 'hold';
    mockBriefDoc!.status = 'hold';
    generateJson.mockResolvedValueOnce({
      text: makeEvidencePlanJson(true),
      inputTokens: 10,
      outputTokens: 10,
      model: 'm',
    });

    const holdRes1 = await runPhase3ForBrief('brief-1', {
      gateway: { generateJson } as unknown as GeminiGateway,
      logger,
    });
    expect(holdRes1.status).toBe('completed');
    expect(mockBriefDoc!.evidencePlanStatus).toBe('done');
    expect((mockBriefDoc!.evidencePlanWarnings as string[]).length).toBeGreaterThan(0);
    expect(mockBriefDoc!.concepts).toEqual([]);
    expect(generateJson).toHaveBeenCalledTimes(1);

    // Unchanged dossierHash -> idempotent, makes 0 LLM calls
    const holdRes2 = await runPhase3ForBrief('brief-1', {
      gateway: { generateJson } as unknown as GeminiGateway,
      logger,
    });
    expect(holdRes2.status).toBe('unchanged_skipped');
    expect(generateJson).toHaveBeenCalledTimes(1);
  });

  it('speculative dry-run works on dry_run+hold briefs, sets 30-day expiry, and never touches kill_log or status', async () => {
    mockBriefDoc!.status = 'dry_run';
    mockBriefDoc!.verdict = 'hold';
    mockBriefDoc!.isDryRun = true;

    const generateJson = vi
      .fn()
      .mockResolvedValueOnce({ text: makeThreeConceptsJson(), inputTokens: 10, outputTokens: 10, model: 'm' })
      .mockResolvedValueOnce({ text: makeCriticJson('interview'), inputTokens: 10, outputTokens: 10, model: 'm' })
      .mockResolvedValueOnce({ text: makeCriticJson('revise'), inputTokens: 10, outputTokens: 10, model: 'm' })
      .mockResolvedValueOnce({ text: makeCriticJson('drop'), inputTokens: 10, outputTokens: 10, model: 'm' });

    const res = await runSpeculativeConceptsDryRun('brief-1', {
      gateway: { generateJson } as unknown as GeminiGateway,
      logger,
    });

    expect(res.status).toBe('completed');
    expect(createdSpeculativeRuns).toHaveLength(1);
    const sr = createdSpeculativeRuns[0]!;
    expect(sr.isSpeculative).toBe(true);
    expect(sr.expiresAt).toBeInstanceOf(Date);
    expect((sr.expiresAt as Date).getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);
    // No validation plan calls on speculative runs (1 concepts + 3 critic = 4 calls)
    expect(generateJson).toHaveBeenCalledTimes(4);
    expect(createdKillLogs).toHaveLength(0);
    expect(mockBriefDoc!.status).toBe('dry_run');
  });

  it('validates evidence-plan.v2 coverage, detects solution words, sets hold_type on analysis.v2.2, and loads critic.v2.1 skills rule', () => {
    // Uncovered missing_evidence fails v2 validation
    const missingCoverage = validateEvidencePlanOutput(
      makeEvidencePlanJson(false),
      'v2',
      ['Payment signal', 'Completely uncovered item'],
    );
    expect(missingCoverage.valid).toBe(false);
    expect(missingCoverage.errorSummary).toContain('Completely uncovered item');

    // Clean v2 output has 0 warnings; solution-word output triggers non-fatal warning
    const cleanV2 = validateEvidencePlanOutput(makeEvidencePlanJson(false), 'v2', ['Payment signal']);
    expect(cleanV2.valid).toBe(true);
    expect(cleanV2.warnings).toHaveLength(0);
    expect(detectSolutionWordWarnings(cleanV2.plan!)).toHaveLength(0);

    // analysis.v2.2 hold_type & product_feedback_only
    const allPfAnalysis = validateAndFilterAnalysisClaims(
      JSON.stringify({
        cluster_label: 'Slack feedback',
        problem_as_job_to_be_done: 'When evaluating, I want privacy info, so I trust it.',
        segment: 'Slack users',
        frequency_and_severity: '2 records (rec-1)',
        alternatives_in_evidence: [],
        disconfirming_evidence: [],
        product_feedback: [{ point: 'Privacy', record_ids: ['rec-1'] }],
        sub_problems: [],
        cluster_coherence: 'coherent',
        gap_hypothesis: 'Hypothesis',
        evidence_strength: 'weak',
        claims: [{ claim: 'Privacy', record_ids: ['rec-1'] }],
        missing_evidence: [],
        verdict: 'hold',
        hold_type: 'other',
        verdict_reason: 'Feedback only',
      }),
      new Set(['rec-1']),
    );
    expect(allPfAnalysis.valid).toBe(true);
    expect(allPfAnalysis.analysis?.hold_type).toBe('product_feedback_only');

    // critic.v2.1 includes skills != unfair advantage rule
    const criticV21 = loadPrompt('critic', 'v2.1');
    expect(criticV21.content).toContain('Skills alone');
  });
});
