import crypto from 'node:crypto';
import {
  BrainRun,
  KillLog,
  OpportunityBrief,
  Settings,
  SpeculativeConceptRun,
  type ISettings,
} from '@painradar/db';
import {
  CONCEPTS_SCHEMA_VERSION,
  CRITIC_SCHEMA_VERSION,
  ConceptsOutputSchema,
  CriticRawOutputSchema,
  DEFAULT_CONSTRAINT_PROFILE,
  EVIDENCE_PLAN_SCHEMA_VERSION,
  EvidencePlanV1Schema,
  EvidencePlanV2Schema,
  VALIDATION_SCHEMA_VERSION,
  ValidationPlanSchema,
  type AnalysisV2,
  type BriefConceptEntry,
  type ConceptItem,
  type ConstraintProfile,
  type CriticOutput,
  type EvidencePlan,
  type EvidencePlanV2,
  type ValidationPlan,
} from '@painradar/shared';
import type { Logger } from 'pino';
import { tokenizeToVector } from '../clustering/similarity.js';
import { buildClusterDossier, type ClusterDossier } from './dossier.js';
import {
  GatewayHttpError,
  PrivateInputRefusedError,
  QuotaPausedError,
  type GeminiGateway,
} from '../llm/gateway.js';
import { loadPrompt } from '../llm/promptRegistry.js';
import { defaultEmailCoordinator } from '../notify/emailService.js';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export const PHASE3_STAGE_CALL_CAPS = {
  concepts: 2, // 1 + 1 repair
  criticPerConcept: 2, // 1 + 1 repair
  validationPerConcept: 2, // 1 + 1 repair
  evidencePlan: 2, // 1 + 1 repair
} as const;

export const CONCEPTS_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      one_liner: { type: 'STRING' },
      target_customer: { type: 'STRING' },
      wedge: { type: 'STRING' },
      mvp_scope: { type: 'ARRAY', items: { type: 'STRING' } },
      not_in_mvp: { type: 'ARRAY', items: { type: 'STRING' } },
      pricing_hypothesis: { type: 'STRING' },
      evidence_record_ids: { type: 'ARRAY', items: { type: 'STRING' } },
      assumptions_to_test: { type: 'ARRAY', items: { type: 'STRING' } },
      risks: { type: 'ARRAY', items: { type: 'STRING' } },
      overlap_with_other_concepts: { type: 'STRING' },
      possible_competitors_to_verify: { type: 'ARRAY', items: { type: 'STRING' } },
    },
    required: [
      'one_liner',
      'target_customer',
      'wedge',
      'mvp_scope',
      'not_in_mvp',
      'pricing_hypothesis',
      'evidence_record_ids',
      'assumptions_to_test',
      'risks',
      'overlap_with_other_concepts',
      'possible_competitors_to_verify',
    ],
  },
};

const CRITIC_DIM_SCHEMA = {
  type: 'OBJECT',
  properties: {
    score: { type: 'INTEGER' },
    reason: { type: 'STRING' },
  },
  required: ['score', 'reason'],
};

export const CRITIC_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    scores: {
      type: 'OBJECT',
      properties: {
        pain_severity: CRITIC_DIM_SCHEMA,
        frequency: CRITIC_DIM_SCHEMA,
        money_attached: CRITIC_DIM_SCHEMA,
        paid_alternatives_exist: CRITIC_DIM_SCHEMA,
        reachable_customers: CRITIC_DIM_SCHEMA,
        buildable_in_3_months: CRITIC_DIM_SCHEMA,
        unfair_advantage: CRITIC_DIM_SCHEMA,
      },
      required: [
        'pain_severity',
        'frequency',
        'money_attached',
        'paid_alternatives_exist',
        'reachable_customers',
        'buildable_in_3_months',
        'unfair_advantage',
      ],
    },
    total: { type: 'INTEGER' },
    killer_risks: { type: 'ARRAY', items: { type: 'STRING' } },
    what_must_be_true: { type: 'ARRAY', items: { type: 'STRING' } },
    kill_criteria: { type: 'ARRAY', items: { type: 'STRING' } },
    cheapest_test: { type: 'STRING' },
    outside_knowledge_claims: { type: 'ARRAY', items: { type: 'STRING' } },
    verdict: { type: 'STRING', enum: ['interview', 'revise', 'drop'] },
  },
  required: [
    'scores',
    'total',
    'killer_risks',
    'what_must_be_true',
    'kill_criteria',
    'cheapest_test',
    'outside_knowledge_claims',
    'verdict',
  ],
};

export const VALIDATION_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    who_to_interview: { type: 'ARRAY', items: { type: 'STRING' } },
    where_to_find_them: { type: 'ARRAY', items: { type: 'STRING' } },
    screener_questions: { type: 'ARRAY', items: { type: 'STRING' } },
    interview_questions: { type: 'ARRAY', items: { type: 'STRING' } },
    landing_page_test: {
      type: 'OBJECT',
      properties: {
        headline: { type: 'STRING' },
        promise: { type: 'STRING' },
        call_to_action: { type: 'STRING' },
      },
      required: ['headline', 'promise', 'call_to_action'],
    },
    success_threshold: { type: 'STRING' },
    kill_threshold: { type: 'STRING' },
    time_box: { type: 'INTEGER' },
  },
  required: [
    'who_to_interview',
    'where_to_find_them',
    'screener_questions',
    'interview_questions',
    'landing_page_test',
    'success_threshold',
    'kill_threshold',
    'time_box',
  ],
};

export const EVIDENCE_PLAN_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    evidence_needed: { type: 'ARRAY', items: { type: 'STRING' } },
    collection_channels: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          source: { type: 'STRING' },
          search_phrases: { type: 'ARRAY', items: { type: 'STRING' } },
          communities: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['source', 'search_phrases', 'communities'],
      },
    },
    interview_targets: { type: 'ARRAY', items: { type: 'STRING' } },
    interview_questions: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: [
    'evidence_needed',
    'collection_channels',
    'interview_targets',
    'interview_questions',
  ],
};

export const EVIDENCE_PLAN_V2_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    evidence_needed: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          addresses: { type: 'STRING' },
          stage: {
            type: 'STRING',
            enum: [
              '1_prevalence_and_severity',
              '2_current_coping_and_spend',
              '3_willingness_and_authority_to_pay',
            ],
          },
          description: { type: 'STRING' },
          proposed_threshold: { type: 'STRING' },
          rationale: { type: 'STRING' },
        },
        required: ['addresses', 'stage', 'description', 'proposed_threshold', 'rationale'],
      },
    },
    collection_channels: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          channel_type: { type: 'STRING' },
          name: { type: 'STRING' },
          why_relevant: { type: 'STRING' },
          search_phrases: { type: 'ARRAY', items: { type: 'STRING' } },
          verify_exists: { type: 'BOOLEAN' },
        },
        required: ['channel_type', 'name', 'why_relevant', 'search_phrases', 'verify_exists'],
      },
    },
    interview_targets: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          role: { type: 'STRING' },
          why_this_role: { type: 'STRING' },
          record_ids: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['role', 'why_this_role', 'record_ids'],
      },
    },
    interview_questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          question: { type: 'STRING' },
          purpose: { type: 'STRING' },
        },
        required: ['question', 'purpose'],
      },
    },
    stop_criteria: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: [
    'evidence_needed',
    'collection_channels',
    'interview_targets',
    'interview_questions',
    'stop_criteria',
  ],
};

function stripJsonFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function tokenJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) {
    if (b.has(t)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function checkConceptsOverlap(
  concepts: ConceptItem[],
  maxJaccard = 0.4,
): { hasOverlap: boolean; reason: string } {
  const tokenSets = concepts.map((c) => {
    const vec = tokenizeToVector(`${c.target_customer} ${c.one_liner} ${c.wedge}`);
    return new Set(vec.keys());
  });

  for (let i = 0; i < concepts.length; i++) {
    for (let j = i + 1; j < concepts.length; j++) {
      const sim = tokenJaccard(tokenSets[i]!, tokenSets[j]!);
      if (sim >= maxJaccard) {
        return {
          hasOverlap: true,
          reason: `Concepts ${i + 1} and ${j + 1} overlap (Jaccard ${sim.toFixed(2)} >= ${maxJaccard})`,
        };
      }
    }
    const selfCheck = concepts[i]!.overlap_with_other_concepts || '';
    const admitsHeavyOverlap =
      /\b(heavy|heavily|significant|high|substantial|major)\s+overlap\b/i.test(selfCheck) ||
      /\boverlaps?\s+(heavily|significantly|strongly)\b/i.test(selfCheck);
    const negated = /\b(no|not|minimal|low|little)\s+overlap\b/i.test(selfCheck);
    if (admitsHeavyOverlap && !negated) {
      return {
        hasOverlap: true,
        reason: `Concept ${i + 1} self-check admits heavy overlap: "${selfCheck.slice(0, 120)}"`,
      };
    }
  }

  return { hasOverlap: false, reason: '' };
}

export function validateConceptsOutput(
  rawText: string,
  dossier: Pick<ClusterDossier, 'records'>,
  productFeedbackIds: Set<string>,
  maxOverlap = 0.4,
): {
  valid: boolean;
  hasOverlap: boolean;
  overlapReason: string;
  entries: BriefConceptEntry[];
  errorSummary: string;
} {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonFences(rawText));
  } catch (err) {
    return {
      valid: false,
      hasOverlap: false,
      overlapReason: '',
      entries: [],
      errorSummary: err instanceof Error ? err.message : 'Invalid JSON output',
    };
  }

  const parsed = ConceptsOutputSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      valid: false,
      hasOverlap: false,
      overlapReason: '',
      entries: [],
      errorSummary: parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; '),
    };
  }

  const recordMap = new Map(dossier.records.map((r) => [r.id, r]));
  const idErrors: string[] = [];

  for (let i = 0; i < parsed.data.length; i++) {
    const c = parsed.data[i]!;
    for (const rid of c.evidence_record_ids) {
      if (!recordMap.has(rid)) {
        idErrors.push(`concept[${i}] cites unknown/out-of-cluster record_id: ${rid}`);
      } else if (productFeedbackIds.has(rid)) {
        idErrors.push(`concept[${i}] cites product_feedback record_id: ${rid}`);
      }
    }
  }

  if (idErrors.length > 0) {
    return {
      valid: false,
      hasOverlap: false,
      overlapReason: '',
      entries: [],
      errorSummary: idErrors.join('; '),
    };
  }

  const overlap = checkConceptsOverlap(parsed.data, maxOverlap);

  const entries: BriefConceptEntry[] = parsed.data.map((concept) => {
    const citedRecords = concept.evidence_record_ids
      .map((rid) => recordMap.get(rid)!)
      .filter(Boolean);
    const distinctAuthors = new Set(citedRecords.map((r) => r.authorKey)).size;
    const builderOnly =
      citedRecords.length > 0 && citedRecords.every((r) => r.evidenceVoice === 'builder_pitch');

    return {
      concept,
      isThin: distinctAuthors < 2,
      builderOnly,
      overlapWarning: overlap.hasOverlap,
      criticStatus: 'pending',
      critic: null,
      criticError: null,
      validationStatus: 'pending',
      validationPlan: null,
      validationError: null,
    };
  });

  return {
    valid: true,
    hasOverlap: overlap.hasOverlap,
    overlapReason: overlap.reason,
    entries,
    errorSummary: '',
  };
}

export function validateAndNormalizeCriticOutput(rawText: string): {
  valid: boolean;
  critic: CriticOutput | null;
  errorSummary: string;
} {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonFences(rawText));
  } catch (err) {
    return {
      valid: false,
      critic: null,
      errorSummary: err instanceof Error ? err.message : 'Invalid JSON output',
    };
  }

  const parsed = CriticRawOutputSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      valid: false,
      critic: null,
      errorSummary: parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; '),
    };
  }

  const s = parsed.data.scores;
  const computedTotal =
    s.pain_severity.score +
    s.frequency.score +
    s.money_attached.score +
    s.paid_alternatives_exist.score +
    s.reachable_customers.score +
    s.buildable_in_3_months.score +
    s.unfair_advantage.score;

  return {
    valid: true,
    critic: {
      scores: s,
      total: computedTotal,
      killer_risks: parsed.data.killer_risks,
      what_must_be_true: parsed.data.what_must_be_true,
      kill_criteria: parsed.data.kill_criteria,
      cheapest_test: parsed.data.cheapest_test,
      outside_knowledge_claims: parsed.data.outside_knowledge_claims.map((claim) => ({
        claim,
        verifyBySearch: true as const,
      })),
      verdict: parsed.data.verdict,
    },
    errorSummary: '',
  };
}

export function validateValidationPlanOutput(rawText: string): {
  valid: boolean;
  plan: ValidationPlan | null;
  errorSummary: string;
} {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonFences(rawText));
  } catch (err) {
    return {
      valid: false,
      plan: null,
      errorSummary: err instanceof Error ? err.message : 'Invalid JSON output',
    };
  }

  const parsed = ValidationPlanSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      valid: false,
      plan: null,
      errorSummary: parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; '),
    };
  }
  return { valid: true, plan: parsed.data, errorSummary: '' };
}

const SOLUTION_WORD_REGEX = /\b(tool|tooling|tools|platform|platforms|dashboard|dashboards|app|apps)\b/gi;

export function detectSolutionWordWarnings(plan: EvidencePlan): string[] {
  const text = JSON.stringify(plan);
  const matches = new Set<string>();
  for (const m of text.matchAll(SOLUTION_WORD_REGEX)) {
    if (m[1]) matches.add(m[1].toLowerCase());
  }
  if (matches.size === 0) return [];
  return [
    `Solution words detected in evidence plan (review for neutrality): ${Array.from(matches).join(', ')}`,
  ];
}

export function validateEvidencePlanOutput(
  rawText: string,
  version = 'v2',
  missingEvidence: string[] = [],
): {
  valid: boolean;
  plan: EvidencePlan | null;
  warnings: string[];
  errorSummary: string;
} {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonFences(rawText));
  } catch (err) {
    return {
      valid: false,
      plan: null,
      warnings: [],
      errorSummary: err instanceof Error ? err.message : 'Invalid JSON output',
    };
  }

  if (version === 'v1') {
    const parsed = EvidencePlanV1Schema.safeParse(parsedJson);
    if (!parsed.success) {
      return {
        valid: false,
        plan: null,
        warnings: [],
        errorSummary: parsed.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; '),
      };
    }
    return {
      valid: true,
      plan: parsed.data,
      warnings: detectSolutionWordWarnings(parsed.data),
      errorSummary: '',
    };
  }

  const parsed = EvidencePlanV2Schema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      valid: false,
      plan: null,
      warnings: [],
      errorSummary: parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; '),
    };
  }

  if (missingEvidence.length > 0) {
    const addressedTexts = parsed.data.evidence_needed.map((e) => e.addresses.toLowerCase());
    const uncovered = missingEvidence.filter((me) => {
      const lower = me.toLowerCase().trim();
      return !addressedTexts.some(
        (addr) => addr.includes(lower) || lower.includes(addr),
      );
    });
    if (uncovered.length > 0) {
      return {
        valid: false,
        plan: null,
        warnings: [],
        errorSummary: `missing_evidence items not addressed: ${uncovered.join('; ')}`,
      };
    }
  }

  const normalized: EvidencePlanV2 = {
    ...parsed.data,
    collection_channels: parsed.data.collection_channels.map((ch) => ({
      ...ch,
      verify_exists: true,
    })),
  };

  return {
    valid: true,
    plan: normalized,
    warnings: detectSolutionWordWarnings(normalized),
    errorSummary: '',
  };
}

function resolveStageModel(
  settings: Pick<ISettings, 'llmModels'> | null | undefined,
  stage: 'concepts' | 'critic' | 'validation' | 'evidencePlan',
): string | undefined {
  return (
    settings?.llmModels?.[stage]?.trim() ||
    settings?.llmModels?.analysis?.trim() ||
    settings?.llmModels?.extraction?.trim() ||
    undefined
  );
}

function resolveConstraintProfile(
  settings: Pick<ISettings, 'constraintProfile'> | null | undefined,
): ConstraintProfile {
  return {
    ...DEFAULT_CONSTRAINT_PROFILE,
    ...(settings?.constraintProfile ?? {}),
  };
}

function classifyGatewayError(err: unknown): { code: string; message: string } {
  if (err instanceof QuotaPausedError) {
    return { code: 'QUOTA_PAUSED', message: err.message };
  }
  if (err instanceof PrivateInputRefusedError) {
    return { code: 'PRIVATE_INPUT_REFUSED', message: err.message };
  }
  if (err instanceof GatewayHttpError) {
    return { code: err.errorCode, message: err.message };
  }
  return {
    code: 'LLM_ERROR',
    message: err instanceof Error ? err.message : String(err),
  };
}

function getProductFeedbackIds(analysis: AnalysisV2): Set<string> {
  return new Set(analysis.product_feedback.flatMap((p) => p.record_ids));
}

async function generateWithOneRepair<T>(params: {
  gateway: GeminiGateway;
  systemPrompt: string;
  userPrompt: string;
  promptVersion: string;
  promptContentHash: string;
  responseSchemaVersion: string;
  responseSchema: Record<string, unknown>;
  temperature: number;
  isPrivate: boolean;
  llmTier: 'free' | 'paid';
  model: string | undefined;
  limits: ISettings['geminiLimits'] | undefined;
  validate: (raw: string) => { valid: boolean; value: T | null; errorSummary: string; repairNote?: string };
  remainingCap: number;
  forceBypassCache?: boolean;
}): Promise<{
  ok: boolean;
  value: T | null;
  callsMade: number;
  model: string;
  tokensIn: number;
  tokensOut: number;
  rawOutput: string;
  errorCode: string | null;
  errorMessage: string | null;
}> {
  if (params.remainingCap < 1) {
    return {
      ok: false,
      value: null,
      callsMade: 0,
      model: params.model ?? 'unknown',
      tokensIn: 0,
      tokensOut: 0,
      rawOutput: '',
      errorCode: 'CALL_CAP_REACHED',
      errorMessage: 'Per-brief Phase 3 LLM call cap reached',
    };
  }

  let callsMade = 0;
  try {
    let result = await params.gateway.generateJson({
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      promptVersion: params.promptVersion,
      promptContentHash: params.promptContentHash,
      responseSchemaVersion: params.responseSchemaVersion,
      responseSchema: params.responseSchema,
      temperature: params.temperature,
      maxOutputTokens: 2048,
      isPrivate: params.isPrivate,
      llmTier: params.llmTier,
      model: params.model,
      limits: params.limits,
      bypassCache: Boolean(params.forceBypassCache),
    });
    callsMade = 1;
    let totalIn = result.inputTokens;
    let totalOut = result.outputTokens;

    let checked = params.validate(result.text);
    if (!checked.valid && params.remainingCap - callsMade >= 1) {
      const repairPrompt = `${params.userPrompt}\n\nPREVIOUS OUTPUT FAILED VALIDATION:\n${checked.errorSummary}\n${checked.repairNote ?? ''}\nReturn a corrected JSON output fixing all listed issues.`;
      result = await params.gateway.generateJson({
        systemPrompt: params.systemPrompt,
        userPrompt: repairPrompt,
        promptVersion: params.promptVersion,
        promptContentHash: params.promptContentHash,
        responseSchemaVersion: params.responseSchemaVersion,
        responseSchema: params.responseSchema,
        temperature: params.temperature,
        maxOutputTokens: 2048,
        isPrivate: params.isPrivate,
        llmTier: params.llmTier,
        model: params.model,
        limits: params.limits,
        bypassCache: true,
      });
      callsMade += 1;
      totalIn += result.inputTokens;
      totalOut += result.outputTokens;
      checked = params.validate(result.text);
    }

    if (!checked.valid || checked.value === null) {
      return {
        ok: false,
        value: null,
        callsMade,
        model: result.model,
        tokensIn: totalIn,
        tokensOut: totalOut,
        rawOutput: result.text,
        errorCode: 'VALIDATION_FAILED',
        errorMessage: checked.errorSummary.slice(0, 500),
      };
    }

    return {
      ok: true,
      value: checked.value,
      callsMade,
      model: result.model,
      tokensIn: totalIn,
      tokensOut: totalOut,
      rawOutput: result.text,
      errorCode: null,
      errorMessage: null,
    };
  } catch (err) {
    const classified = classifyGatewayError(err);
    return {
      ok: false,
      value: null,
      callsMade,
      model: params.model ?? 'unknown',
      tokensIn: 0,
      tokensOut: 0,
      rawOutput: '',
      errorCode: classified.code,
      errorMessage: classified.message,
    };
  }
}

export async function runPhase3ForBrief(
  briefId: string,
  deps: {
    gateway: GeminiGateway;
    logger: Logger;
    stage?: 'all' | 'concepts' | 'evidence_plan';
    force?: boolean;
  },
): Promise<{ status: string; phase3CallCount: number }> {
  const brief = await OpportunityBrief.findById(briefId);
  if (!brief || !brief.analysis) {
    return { status: 'brief_not_found', phase3CallCount: 0 };
  }

  // Never run Phase 3 on drop briefs or dry_run briefs
  if (brief.isDryRun || brief.verdict === 'drop') {
    return { status: 'skipped', phase3CallCount: brief.phase3CallCount ?? 0 };
  }

  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const llmTier = settings?.llmTier ?? (process.env.LLM_TIER === 'paid' ? 'paid' : 'free');
  const built = await buildClusterDossier(String(brief.clusterId), { skipClusterUpdate: true });
  const now = new Date();
  const traceExpiresAt = built.dossier.hasPrivateSource
    ? null
    : new Date(now.getTime() + SEVEN_DAYS_MS);

  // HOLD briefs -> Evidence Plan ONLY (never concepts)
  if (brief.verdict === 'hold') {
    if (deps.stage === 'concepts') {
      return { status: 'skipped_hold', phase3CallCount: brief.phase3CallCount ?? 0 };
    }

    const epVersion = settings?.promptVersions?.evidencePlan?.trim() || 'v2';
    const epPrompt = loadPrompt('evidence-plan', epVersion);

    if (
      !deps.force &&
      brief.evidencePlanStatus === 'done' &&
      brief.evidencePlanDossierHash === brief.dossierHash &&
      brief.promptVersions?.evidencePlan === epPrompt.version
    ) {
      return { status: 'unchanged_skipped', phase3CallCount: brief.phase3CallCount ?? 0 };
    }

    const temp = settings?.brainTemperatures?.evidencePlan ?? 0.3;
    const model = resolveStageModel(settings, 'evidencePlan');
    const pfIds = getProductFeedbackIds(brief.analysis);
    const citedRecords = built.dossier.records
      .filter((r) => !pfIds.has(r.id))
      .map((r) => ({
        id: r.id,
        who_has_it: r.whoHasIt ?? null,
        painStatement: r.painStatement,
        verifiedQuote: r.verifiedQuote,
      }));
    const userPrompt = JSON.stringify(
      {
        cluster_label: brief.analysis.cluster_label,
        segment: brief.analysis.segment,
        verdict_reason: brief.verdictReason ?? brief.analysis.verdict_reason,
        missing_evidence: brief.analysis.missing_evidence,
        sub_problems: brief.analysis.sub_problems ?? [],
        cited_records: citedRecords,
      },
      null,
      2,
    );
    const inputHash = crypto.createHash('sha256').update(userPrompt).digest('hex');

    let lastWarnings: string[] = [];
    const res = await generateWithOneRepair<EvidencePlan>({
      gateway: deps.gateway,
      systemPrompt: epPrompt.content,
      userPrompt,
      promptVersion: epPrompt.version,
      promptContentHash: epPrompt.contentHash,
      responseSchemaVersion: EVIDENCE_PLAN_SCHEMA_VERSION,
      responseSchema:
        epPrompt.version === 'v1'
          ? EVIDENCE_PLAN_RESPONSE_SCHEMA
          : EVIDENCE_PLAN_V2_RESPONSE_SCHEMA,
      temperature: temp,
      isPrivate: built.dossier.hasPrivateSource,
      llmTier,
      model,
      limits: settings?.geminiLimits,
      remainingCap: PHASE3_STAGE_CALL_CAPS.evidencePlan,
      forceBypassCache: deps.force,
      validate: (raw) => {
        const v = validateEvidencePlanOutput(
          raw,
          epPrompt.version,
          brief.analysis?.missing_evidence ?? [],
        );
        lastWarnings = v.warnings;
        return { valid: v.valid, value: v.plan, errorSummary: v.errorSummary };
      },
    });

    brief.phase3CallCount = (brief.phase3CallCount ?? 0) + res.callsMade;
    await BrainRun.create({
      type: 'evidence_plan',
      clusterId: brief.clusterId,
      promptVersion: epPrompt.version,
      model: res.model,
      inputHash,
      dossierHash: brief.dossierHash,
      status: res.ok ? 'completed' : 'failed_retryable',
      tokensIn: res.tokensIn,
      tokensOut: res.tokensOut,
      errorCode: res.errorCode,
      error: res.errorMessage,
      rawInput: built.dossier.hasPrivateSource ? null : userPrompt,
      rawOutput: built.dossier.hasPrivateSource ? null : res.rawOutput,
      expiresAt: traceExpiresAt,
    });

    if (res.ok && res.value) {
      brief.evidencePlan = res.value;
      brief.evidencePlanWarnings = lastWarnings;
      brief.evidencePlanStatus = 'done';
      brief.evidencePlanError = null;
      brief.evidencePlanDossierHash = brief.dossierHash;
      brief.promptVersions = { ...brief.promptVersions, evidencePlan: epPrompt.version };
    } else {
      brief.evidencePlanStatus = 'failed_retryable';
      brief.evidencePlanError = res.errorMessage;
      // Keep brief.status ('hold') and brief.verdict ('hold') unchanged
    }
    await brief.save();

    if (res.ok && res.value && !brief.isDryRun) {
      await defaultEmailCoordinator
        .enqueueEvent({
          eventKey: `brief-ready:evidence-plan:${String(brief._id)}:${brief.dossierHash || ''}`,
          eventType: 'briefReady',
          title: `Evidence plan ready: ${built.dossier.clusterTitle}`,
          summaryLines: [
            `Verdict: ${brief.verdict ?? 'hold'}${brief.holdType ? ` (${brief.holdType})` : ''}`,
            'Evidence plan: done',
          ],
          linkPath: `/brain/${String(brief._id)}`,
        })
        .catch(() => undefined);
    }

    return {
      status: res.ok ? 'completed' : 'failed_retryable',
      phase3CallCount: brief.phase3CallCount,
    };
  }

  // PROCEED briefs -> Concepts (only if awaiting_concepts or retrying failed stages)
  if (
    brief.verdict !== 'proceed' ||
    (brief.status !== 'awaiting_concepts' && brief.status !== 'new')
  ) {
    return { status: 'skipped', phase3CallCount: brief.phase3CallCount ?? 0 };
  }

  const conceptsVersion = settings?.promptVersions?.concepts?.trim() || 'v2';
  const criticVersion = settings?.promptVersions?.critic?.trim() || 'v2.1';
  const validationVersion = settings?.promptVersions?.validation?.trim() || 'v2';
  const conceptsPrompt = loadPrompt('concepts', conceptsVersion);
  const criticPrompt = loadPrompt('critic', criticVersion);
  const validationPrompt = loadPrompt('validation', validationVersion);

  const pfIds = getProductFeedbackIds(brief.analysis);
  const maxOverlap = settings?.thresholds?.conceptOverlapMax ?? 0.4;

  // Stage A: Concepts generation (idempotent per briefId, dossierHash, promptVersion)
  const needsConcepts =
    deps.force ||
    brief.conceptsStatus !== 'done' ||
    brief.conceptsDossierHash !== brief.dossierHash ||
    brief.promptVersions?.concepts !== conceptsPrompt.version ||
    (brief.concepts?.length ?? 0) === 0;

  if (needsConcepts) {
    const killEntries = await KillLog.find({
      origin: 'human_kill',
      superseded: { $ne: true },
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .select({ conceptOneLiner: 1, reason: 1 })
      .lean();
    const constraintProfile = resolveConstraintProfile(settings);
    const renderedSystem = conceptsPrompt.content
      .replace('{{constraint_profile}}', JSON.stringify(constraintProfile))
      .replace(
        '{{kill_log_entries}}',
        JSON.stringify(killEntries.map((k) => ({ one_liner: k.conceptOneLiner, reason: k.reason }))),
      );
    const userPrompt = JSON.stringify(
      {
        analysis: brief.analysis,
        valid_record_ids: built.dossier.records
          .map((r) => r.id)
          .filter((id) => !pfIds.has(id)),
      },
      null,
      2,
    );
    const inputHash = crypto.createHash('sha256').update(renderedSystem + userPrompt).digest('hex');

    const res = await generateWithOneRepair<BriefConceptEntry[]>({
      gateway: deps.gateway,
      systemPrompt: renderedSystem,
      userPrompt,
      promptVersion: conceptsPrompt.version,
      promptContentHash: conceptsPrompt.contentHash,
      responseSchemaVersion: CONCEPTS_SCHEMA_VERSION,
      responseSchema: CONCEPTS_RESPONSE_SCHEMA,
      temperature: settings?.brainTemperatures?.concepts ?? 0.8,
      isPrivate: built.dossier.hasPrivateSource,
      llmTier,
      model: resolveStageModel(settings, 'concepts'),
      limits: settings?.geminiLimits,
      remainingCap: PHASE3_STAGE_CALL_CAPS.concepts,
      forceBypassCache: deps.force,
      validate: (raw) => {
        const v = validateConceptsOutput(raw, built.dossier, pfIds, maxOverlap);
        if (!v.valid) {
          return { valid: false, value: null, errorSummary: v.errorSummary };
        }
        if (v.hasOverlap) {
          return {
            valid: false,
            value: v.entries,
            errorSummary: v.overlapReason,
            repairNote: 'Replace overlapping concept(s) so all 3 differ in customer, delivery model, or wedge.',
          };
        }
        return { valid: true, value: v.entries, errorSummary: '' };
      },
    });

    // Overlap is non-fatal after 1 repair: if validation failed ONLY on overlap and we got parsed entries, keep them with overlapWarning=true
    let finalEntries: BriefConceptEntry[] | null = res.value;
    let stageOk = res.ok;
    if (!stageOk && res.rawOutput) {
      const recheck = validateConceptsOutput(res.rawOutput, built.dossier, pfIds, maxOverlap);
      if (recheck.valid && recheck.hasOverlap) {
        finalEntries = recheck.entries.map((e) => ({ ...e, overlapWarning: true }));
        stageOk = true;
      }
    }

    brief.phase3CallCount = (brief.phase3CallCount ?? 0) + res.callsMade;
    await BrainRun.create({
      type: 'concepts',
      clusterId: brief.clusterId,
      promptVersion: conceptsPrompt.version,
      model: res.model,
      inputHash,
      dossierHash: brief.dossierHash,
      status: stageOk ? 'completed' : 'failed_retryable',
      tokensIn: res.tokensIn,
      tokensOut: res.tokensOut,
      errorCode: stageOk ? null : res.errorCode,
      error: stageOk ? null : res.errorMessage,
      rawInput: built.dossier.hasPrivateSource ? null : userPrompt,
      rawOutput: built.dossier.hasPrivateSource ? null : res.rawOutput,
      expiresAt: traceExpiresAt,
    });

    if (!stageOk || !finalEntries) {
      brief.conceptsStatus = 'failed_retryable';
      // Never change brief.status or verdict on stage failure
      await brief.save();
      return { status: 'failed_retryable', phase3CallCount: brief.phase3CallCount };
    }

    brief.concepts = finalEntries;
    brief.conceptsStatus = 'done';
    brief.conceptsDossierHash = brief.dossierHash;
    brief.promptVersions = { ...brief.promptVersions, concepts: conceptsPrompt.version };
    await brief.save();
  }

  // Stage B: Critic per concept (includes cited verified quotes)
  const recordMap = new Map(built.dossier.records.map((r) => [r.id, r]));
  let anyStageFailed = false;

  for (let i = 0; i < brief.concepts.length; i++) {
    const entry = brief.concepts[i]!;
    if (!deps.force && entry.criticStatus === 'done' && entry.critic) {
      continue;
    }

    const citedQuotes = entry.concept.evidence_record_ids
      .map((id) => recordMap.get(id))
      .filter(Boolean)
      .map((r) => ({
        id: r!.id,
        authorKey: r!.authorKey,
        evidenceVoice: r!.evidenceVoice,
        painStatement: r!.painStatement,
        verifiedQuote: r!.verifiedQuote,
        paySignal: r!.paySignal,
      }));

    const userPrompt = JSON.stringify(
      {
        analysis: brief.analysis,
        concept: entry.concept,
        constraint_profile: resolveConstraintProfile(settings),
        cited_verified_quotes: citedQuotes,
      },
      null,
      2,
    );
    const inputHash = crypto.createHash('sha256').update(userPrompt).digest('hex');

    const res = await generateWithOneRepair<CriticOutput>({
      gateway: deps.gateway,
      systemPrompt: criticPrompt.content,
      userPrompt,
      promptVersion: criticPrompt.version,
      promptContentHash: criticPrompt.contentHash,
      responseSchemaVersion: CRITIC_SCHEMA_VERSION,
      responseSchema: CRITIC_RESPONSE_SCHEMA,
      temperature: settings?.brainTemperatures?.critic ?? 0.1,
      isPrivate: built.dossier.hasPrivateSource,
      llmTier,
      model: resolveStageModel(settings, 'critic'),
      limits: settings?.geminiLimits,
      remainingCap: PHASE3_STAGE_CALL_CAPS.criticPerConcept,
      forceBypassCache: deps.force,
      validate: (raw) => {
        const v = validateAndNormalizeCriticOutput(raw);
        return { valid: v.valid, value: v.critic, errorSummary: v.errorSummary };
      },
    });

    brief.phase3CallCount = (brief.phase3CallCount ?? 0) + res.callsMade;
    await BrainRun.create({
      type: 'critic',
      clusterId: brief.clusterId,
      promptVersion: criticPrompt.version,
      model: res.model,
      inputHash,
      dossierHash: brief.dossierHash,
      status: res.ok ? 'completed' : 'failed_retryable',
      tokensIn: res.tokensIn,
      tokensOut: res.tokensOut,
      errorCode: res.errorCode,
      error: res.errorMessage,
      rawInput: built.dossier.hasPrivateSource ? null : userPrompt,
      rawOutput: built.dossier.hasPrivateSource ? null : res.rawOutput,
      expiresAt: traceExpiresAt,
    });

    if (res.ok && res.value) {
      entry.critic = res.value;
      entry.criticStatus = 'done';
      entry.criticError = null;
      brief.promptVersions = { ...brief.promptVersions, critic: criticPrompt.version };
    } else {
      entry.criticStatus = 'failed_retryable';
      entry.criticError = res.errorMessage;
      anyStageFailed = true;
    }
  }

  // Stage C: Validation plan (ONLY for concepts whose critic verdict === 'interview')
  for (let i = 0; i < brief.concepts.length; i++) {
    const entry = brief.concepts[i]!;
    if (entry.criticStatus !== 'done' || !entry.critic) {
      continue;
    }
    if (entry.critic.verdict !== 'interview') {
      entry.validationStatus = 'skipped';
      entry.validationPlan = null;
      continue;
    }
    if (!deps.force && entry.validationStatus === 'done' && entry.validationPlan) {
      continue;
    }

    const userPrompt = JSON.stringify(
      {
        concept: entry.concept,
        critic: entry.critic,
      },
      null,
      2,
    );
    const inputHash = crypto.createHash('sha256').update(userPrompt).digest('hex');

    const res = await generateWithOneRepair<ValidationPlan>({
      gateway: deps.gateway,
      systemPrompt: validationPrompt.content,
      userPrompt,
      promptVersion: validationPrompt.version,
      promptContentHash: validationPrompt.contentHash,
      responseSchemaVersion: VALIDATION_SCHEMA_VERSION,
      responseSchema: VALIDATION_RESPONSE_SCHEMA,
      temperature: settings?.brainTemperatures?.validationPlan ?? 0.4,
      isPrivate: built.dossier.hasPrivateSource,
      llmTier,
      model: resolveStageModel(settings, 'validation'),
      limits: settings?.geminiLimits,
      remainingCap: PHASE3_STAGE_CALL_CAPS.validationPerConcept,
      forceBypassCache: deps.force,
      validate: (raw) => {
        const v = validateValidationPlanOutput(raw);
        return { valid: v.valid, value: v.plan, errorSummary: v.errorSummary };
      },
    });

    brief.phase3CallCount = (brief.phase3CallCount ?? 0) + res.callsMade;
    await BrainRun.create({
      type: 'validation_plan',
      clusterId: brief.clusterId,
      promptVersion: validationPrompt.version,
      model: res.model,
      inputHash,
      dossierHash: brief.dossierHash,
      status: res.ok ? 'completed' : 'failed_retryable',
      tokensIn: res.tokensIn,
      tokensOut: res.tokensOut,
      errorCode: res.errorCode,
      error: res.errorMessage,
      rawInput: built.dossier.hasPrivateSource ? null : userPrompt,
      rawOutput: built.dossier.hasPrivateSource ? null : res.rawOutput,
      expiresAt: traceExpiresAt,
    });

    if (res.ok && res.value) {
      entry.validationPlan = res.value;
      entry.validationStatus = 'done';
      entry.validationError = null;
      brief.promptVersions = { ...brief.promptVersions, validation: validationPrompt.version };
    } else {
      entry.validationStatus = 'failed_retryable';
      entry.validationError = res.errorMessage;
      anyStageFailed = true;
    }
  }

  brief.markModified('concepts');
  if (!anyStageFailed && brief.status === 'awaiting_concepts') {
    brief.status = 'new';
  }
  await brief.save();

  if (!anyStageFailed && !brief.isDryRun) {
    await defaultEmailCoordinator
      .enqueueEvent({
        eventKey: `brief-ready:concepts:${String(brief._id)}:${brief.dossierHash || ''}`,
        eventType: 'briefReady',
        title: `Concepts ready: ${built.dossier.clusterTitle}`,
        summaryLines: [
          `Verdict: ${brief.verdict ?? 'proceed'}`,
          `Concepts generated: ${brief.concepts.length}`,
        ],
        linkPath: `/brain/${String(brief._id)}`,
      })
      .catch(() => undefined);
  }

  return {
    status: anyStageFailed ? 'partial_failed_retryable' : 'completed',
    phase3CallCount: brief.phase3CallCount,
  };
}

export async function runSpeculativeConceptsDryRun(
  briefId: string,
  deps: { gateway: GeminiGateway; logger: Logger },
): Promise<{ status: string; speculativeRunId?: string; errorCode?: string | null }> {
  const brief = await OpportunityBrief.findById(briefId).lean();
  if (!brief || !brief.analysis) {
    return { status: 'brief_not_found' };
  }

  const allowed =
    brief.status === 'hold' || (brief.status === 'dry_run' && brief.verdict === 'hold');
  if (!allowed) {
    throw new Error(
      `Speculative dry-run is only allowed on hold briefs (got status=${brief.status}, verdict=${brief.verdict})`,
    );
  }

  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const llmTier = settings?.llmTier ?? (process.env.LLM_TIER === 'paid' ? 'paid' : 'free');
  const built = await buildClusterDossier(String(brief.clusterId), { skipClusterUpdate: true });
  const now = new Date();
  const expiresAt = new Date(now.getTime() + THIRTY_DAYS_MS);
  const pfIds = getProductFeedbackIds(brief.analysis);
  const maxOverlap = settings?.thresholds?.conceptOverlapMax ?? 0.4;

  const conceptsVersion = settings?.promptVersions?.concepts?.trim() || 'v2';
  const criticVersion = settings?.promptVersions?.critic?.trim() || 'v2.1';
  const conceptsPrompt = loadPrompt('concepts', conceptsVersion);
  const criticPrompt = loadPrompt('critic', criticVersion);

  const killEntries = await KillLog.find({
    origin: 'human_kill',
    superseded: { $ne: true },
  })
    .sort({ createdAt: -1 })
    .limit(50)
    .select({ conceptOneLiner: 1, reason: 1 })
    .lean();
  const constraintProfile = resolveConstraintProfile(settings);
  const renderedSystem = conceptsPrompt.content
    .replace('{{constraint_profile}}', JSON.stringify(constraintProfile))
    .replace(
      '{{kill_log_entries}}',
      JSON.stringify(killEntries.map((k) => ({ one_liner: k.conceptOneLiner, reason: k.reason }))),
    );
  const userPrompt = JSON.stringify(
    {
      analysis: brief.analysis,
      valid_record_ids: built.dossier.records
        .map((r) => r.id)
        .filter((id) => !pfIds.has(id)),
    },
    null,
    2,
  );

  let totalCalls = 0;
  const conceptRes = await generateWithOneRepair<BriefConceptEntry[]>({
    gateway: deps.gateway,
    systemPrompt: renderedSystem,
    userPrompt,
    promptVersion: conceptsPrompt.version,
    promptContentHash: conceptsPrompt.contentHash,
    responseSchemaVersion: CONCEPTS_SCHEMA_VERSION,
    responseSchema: CONCEPTS_RESPONSE_SCHEMA,
    temperature: settings?.brainTemperatures?.concepts ?? 0.8,
    isPrivate: built.dossier.hasPrivateSource,
    llmTier,
    model: resolveStageModel(settings, 'concepts'),
    limits: settings?.geminiLimits,
    remainingCap: PHASE3_STAGE_CALL_CAPS.concepts,
    forceBypassCache: true,
    validate: (raw) => {
      const v = validateConceptsOutput(raw, built.dossier, pfIds, maxOverlap);
      if (!v.valid) return { valid: false, value: null, errorSummary: v.errorSummary };
      if (v.hasOverlap) {
        return {
          valid: false,
          value: v.entries,
          errorSummary: v.overlapReason,
          repairNote: 'Replace overlapping concept(s) so all 3 differ in customer, delivery model, or wedge.',
        };
      }
      return { valid: true, value: v.entries, errorSummary: '' };
    },
  });
  totalCalls += conceptRes.callsMade;

  let entries: BriefConceptEntry[] | null = conceptRes.value;
  let conceptsOk = conceptRes.ok;
  if (!conceptsOk && conceptRes.rawOutput) {
    const recheck = validateConceptsOutput(conceptRes.rawOutput, built.dossier, pfIds, maxOverlap);
    if (recheck.valid && recheck.hasOverlap) {
      entries = recheck.entries.map((e) => ({ ...e, overlapWarning: true }));
      conceptsOk = true;
    }
  }

  if (!conceptsOk || !entries) {
    const runDoc = await SpeculativeConceptRun.create({
      briefId: brief._id,
      clusterId: brief.clusterId,
      dossierHash: brief.dossierHash,
      isSpeculative: true,
      status: 'failed_retryable',
      concepts: [],
      phase3CallCount: totalCalls,
      errorCode: conceptRes.errorCode,
      errorMessage: conceptRes.errorMessage,
      promptVersions: { concepts: conceptsPrompt.version, critic: criticPrompt.version },
      model: conceptRes.model,
      rawInput: built.dossier.hasPrivateSource ? null : userPrompt,
      rawOutput: built.dossier.hasPrivateSource ? null : conceptRes.rawOutput,
      expiresAt,
    });
    return {
      status: 'failed_retryable',
      speculativeRunId: String(runDoc._id),
      errorCode: conceptRes.errorCode,
    };
  }

  const recordMap = new Map(built.dossier.records.map((r) => [r.id, r]));
  for (const entry of entries) {
    const citedQuotes = entry.concept.evidence_record_ids
      .map((id) => recordMap.get(id))
      .filter(Boolean)
      .map((r) => ({
        id: r!.id,
        authorKey: r!.authorKey,
        evidenceVoice: r!.evidenceVoice,
        painStatement: r!.painStatement,
        verifiedQuote: r!.verifiedQuote,
        paySignal: r!.paySignal,
      }));

    const criticRes = await generateWithOneRepair<CriticOutput>({
      gateway: deps.gateway,
      systemPrompt: criticPrompt.content,
      userPrompt: JSON.stringify(
        {
          analysis: brief.analysis,
          concept: entry.concept,
          constraint_profile: constraintProfile,
          cited_verified_quotes: citedQuotes,
        },
        null,
        2,
      ),
      promptVersion: criticPrompt.version,
      promptContentHash: criticPrompt.contentHash,
      responseSchemaVersion: CRITIC_SCHEMA_VERSION,
      responseSchema: CRITIC_RESPONSE_SCHEMA,
      temperature: settings?.brainTemperatures?.critic ?? 0.1,
      isPrivate: built.dossier.hasPrivateSource,
      llmTier,
      model: resolveStageModel(settings, 'critic'),
      limits: settings?.geminiLimits,
      remainingCap: PHASE3_STAGE_CALL_CAPS.criticPerConcept,
      forceBypassCache: true,
      validate: (raw) => {
        const v = validateAndNormalizeCriticOutput(raw);
        return { valid: v.valid, value: v.critic, errorSummary: v.errorSummary };
      },
    });
    totalCalls += criticRes.callsMade;
    if (criticRes.ok && criticRes.value) {
      entry.critic = criticRes.value;
      entry.criticStatus = 'done';
    } else {
      entry.criticStatus = 'failed_retryable';
      entry.criticError = criticRes.errorMessage;
    }
    // Speculative runs never run validation plans
    entry.validationStatus = 'skipped';
  }

  const runDoc = await SpeculativeConceptRun.create({
    briefId: brief._id,
    clusterId: brief.clusterId,
    dossierHash: brief.dossierHash,
    isSpeculative: true,
    status: 'completed',
    concepts: entries,
    phase3CallCount: totalCalls,
    errorCode: null,
    errorMessage: null,
    promptVersions: { concepts: conceptsPrompt.version, critic: criticPrompt.version },
    model: conceptRes.model,
    rawInput: built.dossier.hasPrivateSource ? null : userPrompt,
    rawOutput: built.dossier.hasPrivateSource ? null : conceptRes.rawOutput,
    expiresAt,
  });

  return { status: 'completed', speculativeRunId: String(runDoc._id) };
}
