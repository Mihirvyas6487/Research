import { z } from 'zod';

export const ANALYSIS_SCHEMA_VERSION = 'v2.2';
export const CONCEPTS_SCHEMA_VERSION = 'v2.0';
export const CRITIC_SCHEMA_VERSION = 'v2.1';
export const VALIDATION_SCHEMA_VERSION = 'v2.0';
export const EVIDENCE_PLAN_SCHEMA_VERSION = 'v2.0';

export const HoldTypeSchema = z.enum([
  'pain_evidence_missing',
  'payment_evidence_missing',
  'scope_mixed',
  'product_feedback_only',
  'other',
]);
export type HoldType = z.infer<typeof HoldTypeSchema>;

export const StageStatusSchema = z.enum(['pending', 'done', 'failed_retryable']);
export type StageStatus = z.infer<typeof StageStatusSchema>;

export const ValidationStageStatusSchema = z.enum([
  'pending',
  'done',
  'skipped',
  'failed_retryable',
]);
export type ValidationStageStatus = z.infer<typeof ValidationStageStatusSchema>;

export const CriticVerdictSchema = z.enum(['interview', 'revise', 'drop']);
export type CriticVerdict = z.infer<typeof CriticVerdictSchema>;

export const ConstraintProfileSchema = z.object({
  team: z.string().trim().min(1),
  stack: z.string().trim().min(1),
  funding: z.string().trim().min(1),
  timeline: z.string().trim().min(1),
  locationAndMarket: z.string().trim().min(1),
  distribution: z.string().trim().min(1),
  restrictions: z.string().trim().min(1),
  skills: z.string().trim().optional().default(''),
  advantages: z.string().trim().optional().default(''),
  avoidDomains: z.string().trim().optional().default(''),
});
export type ConstraintProfile = z.infer<typeof ConstraintProfileSchema>;

export const DEFAULT_CONSTRAINT_PROFILE: ConstraintProfile = {
  team: 'Two part-time developers',
  stack: 'MERN stack',
  funding: 'Bootstrapped',
  timeline: 'MVP in about 3 months',
  locationAndMarket: 'Based in India, selling globally',
  distribution: 'Reachable through online communities',
  restrictions: 'No hardware or sales team',
  skills: '',
  advantages: '',
  avoidDomains: '',
};

export const ConceptItemSchema = z.object({
  one_liner: z.string().trim().min(1),
  target_customer: z.string().trim().min(1),
  wedge: z.string().trim().min(1),
  mvp_scope: z.array(z.string().trim().min(1)).min(1).max(5),
  not_in_mvp: z.array(z.string().trim().min(1)).default([]),
  pricing_hypothesis: z.string().trim().min(1),
  evidence_record_ids: z.array(z.string().trim().min(1)).min(1),
  assumptions_to_test: z.array(z.string().trim().min(1)).default([]),
  risks: z.array(z.string().trim().min(1)).default([]),
  overlap_with_other_concepts: z.string().trim().default(''),
  possible_competitors_to_verify: z.array(z.string().trim().min(1)).default([]),
});
export type ConceptItem = z.infer<typeof ConceptItemSchema>;

export const ConceptsOutputSchema = z.array(ConceptItemSchema).length(3);

export const CriticDimensionSchema = z.object({
  score: z.number().int().min(1).max(5),
  reason: z.string().trim().min(1),
});

export const CriticRawOutputSchema = z.object({
  scores: z.object({
    pain_severity: CriticDimensionSchema,
    frequency: CriticDimensionSchema,
    money_attached: CriticDimensionSchema,
    paid_alternatives_exist: CriticDimensionSchema,
    reachable_customers: CriticDimensionSchema,
    buildable_in_3_months: CriticDimensionSchema,
    unfair_advantage: CriticDimensionSchema,
  }),
  total: z.number().int().optional(),
  killer_risks: z.array(z.string().trim().min(1)).min(1).max(3),
  what_must_be_true: z.array(z.string().trim().min(1)).default([]),
  kill_criteria: z.array(z.string().trim().min(1)).default([]),
  cheapest_test: z.string().trim().min(1),
  outside_knowledge_claims: z.array(z.string().trim().min(1)).default([]),
  verdict: CriticVerdictSchema,
});

export interface OutsideKnowledgeClaim {
  claim: string;
  verifyBySearch: true;
}

export interface CriticOutput {
  scores: z.infer<typeof CriticRawOutputSchema>['scores'];
  total: number;
  killer_risks: string[];
  what_must_be_true: string[];
  kill_criteria: string[];
  cheapest_test: string;
  outside_knowledge_claims: OutsideKnowledgeClaim[];
  verdict: CriticVerdict;
}

export const ValidationPlanSchema = z.object({
  who_to_interview: z.array(z.string().trim().min(1)).min(1),
  where_to_find_them: z.array(z.string().trim().min(1)).min(1),
  screener_questions: z.array(z.string().trim().min(1)).length(3),
  interview_questions: z.array(z.string().trim().min(1)).length(6),
  landing_page_test: z.object({
    headline: z.string().trim().min(1),
    promise: z.string().trim().min(1),
    call_to_action: z.string().trim().min(1),
  }),
  success_threshold: z.string().trim().min(1),
  kill_threshold: z.string().trim().min(1),
  time_box: z.number().int().min(1),
});
export type ValidationPlan = z.infer<typeof ValidationPlanSchema>;

export const EvidencePlanV1Schema = z.object({
  evidence_needed: z.array(z.string().trim().min(1)).min(1),
  collection_channels: z
    .array(
      z.object({
        source: z.string().trim().min(1),
        search_phrases: z.array(z.string().trim().min(1)).default([]),
        communities: z.array(z.string().trim().min(1)).default([]),
      }),
    )
    .min(1),
  interview_targets: z.array(z.string().trim().min(1)).min(1),
  interview_questions: z.array(z.string().trim().min(1)).length(5),
});
export type EvidencePlanV1 = z.infer<typeof EvidencePlanV1Schema>;

export const EvidencePlanStageSchema = z.enum([
  '1_prevalence_and_severity',
  '2_current_coping_and_spend',
  '3_willingness_and_authority_to_pay',
]);

export const EvidencePlanV2Schema = z.object({
  evidence_needed: z
    .array(
      z.object({
        addresses: z.string().trim().min(1),
        stage: EvidencePlanStageSchema,
        description: z.string().trim().min(1),
        proposed_threshold: z.string().trim().min(1),
        rationale: z.string().trim().min(1),
      }),
    )
    .min(1),
  collection_channels: z
    .array(
      z.object({
        channel_type: z.string().trim().min(1),
        name: z.string().trim().min(1),
        why_relevant: z.string().trim().min(1),
        search_phrases: z.array(z.string().trim().min(1)).min(1),
        verify_exists: z.boolean().default(true),
      }),
    )
    .min(1),
  interview_targets: z
    .array(
      z.object({
        role: z.string().trim().min(1),
        why_this_role: z.string().trim().min(1),
        record_ids: z.array(z.string().trim().min(1)).min(1),
      }),
    )
    .min(1),
  interview_questions: z
    .array(
      z.object({
        question: z.string().trim().min(1),
        purpose: z.string().trim().min(1),
      }),
    )
    .length(5),
  stop_criteria: z.array(z.string().trim().min(1)).min(1),
});
export type EvidencePlanV2 = z.infer<typeof EvidencePlanV2Schema>;

export const EvidencePlanSchema = z.union([EvidencePlanV2Schema, EvidencePlanV1Schema]);
export type EvidencePlan = z.infer<typeof EvidencePlanSchema>;

export interface BriefConceptEntry {
  concept: ConceptItem;
  isThin: boolean;
  builderOnly: boolean;
  overlapWarning: boolean;
  criticStatus: StageStatus;
  critic: CriticOutput | null;
  criticError?: string | null;
  validationStatus: ValidationStageStatus;
  validationPlan: ValidationPlan | null;
  validationError?: string | null;
}

export const BrainVerdictSchema = z.enum(['proceed', 'hold', 'drop']);
export type BrainVerdict = z.infer<typeof BrainVerdictSchema>;

export const EvidenceStrengthSchema = z.enum(['strong', 'moderate', 'weak']);
export type EvidenceStrength = z.infer<typeof EvidenceStrengthSchema>;

export const ClusterCoherenceSchema = z.enum(['coherent', 'mixed', 'incoherent']);
export type ClusterCoherence = z.infer<typeof ClusterCoherenceSchema>;

export function truncateAtWordBoundary(text: string, maxLength = 80): string {
  const cleaned = text.trim();
  if (cleaned.length <= maxLength) return cleaned;
  const slice = cleaned.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace > 20 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[.,;:!?-]+$/, '')}...`;
}

export const BriefStatusSchema = z.enum([
  'awaiting_concepts',
  'hold',
  'dropped',
  'dry_run',
  'failed_retryable',
  'failed_permanent',
  'new',
  'shortlisted',
  'interviewing',
  'rejected',
  'killed',
]);
export type BriefStatus = z.infer<typeof BriefStatusSchema>;

export const AnalysisClaimSchema = z.object({
  claim: z.string().trim().min(1),
  record_ids: z.array(z.string().trim().min(1)).min(1),
});

export const AnalysisAlternativeSchema = z.object({
  name: z.string().trim().min(1),
  note: z.string().trim().default(''),
  record_ids: z.array(z.string().trim().min(1)).default([]),
});

export const AnalysisCitedPointSchema = z.object({
  point: z.string().trim().min(1),
  record_ids: z.array(z.string().trim().min(1)).default([]),
});

export const AnalysisSubProblemSchema = z.object({
  label: z.string().trim().min(1),
  record_ids: z.array(z.string().trim().min(1)).default([]),
});

export const AnalysisV2Schema = z.object({
  cluster_label: z.string().trim().min(1).optional(),
  problem_as_job_to_be_done: z.string().trim().min(1),
  segment: z.string().trim().min(1),
  frequency_and_severity: z.string().trim().min(1),
  alternatives_in_evidence: z.array(AnalysisAlternativeSchema).default([]),
  disconfirming_evidence: z.array(AnalysisCitedPointSchema).default([]),
  product_feedback: z.array(AnalysisCitedPointSchema).default([]),
  sub_problems: z.array(AnalysisSubProblemSchema).optional(),
  cluster_coherence: ClusterCoherenceSchema.optional(),
  gap_hypothesis: z.string().trim().min(1),
  evidence_strength: EvidenceStrengthSchema,
  claims: z.array(AnalysisClaimSchema).default([]),
  missing_evidence: z.array(z.string().trim()).default([]),
  verdict: BrainVerdictSchema,
  hold_type: HoldTypeSchema.nullable().optional(),
  verdict_reason: z.string().trim().min(1),
});
export type AnalysisV2 = z.infer<typeof AnalysisV2Schema>;

export type BrainRunType =
  | 'analysis'
  | 'concepts'
  | 'critic'
  | 'validation_plan'
  | 'evidence_plan'
  | 'speculative_concepts';

export interface BrainRunDto {
  id: string;
  type: BrainRunType;
  clusterId: string;
  promptVersion: string;
  model: string;
  inputHash: string;
  dossierHash: string;
  status: 'completed' | 'failed_retryable' | 'failed_permanent';
  tokensIn: number;
  tokensOut: number;
  errorCode: string | null;
  error: string | null;
  createdAt: string;
}

export interface OpportunityBriefDto {
  id: string;
  clusterId: string;
  briefTitle?: string;
  clusterTitle?: string;
  clusterScore?: number;
  dossierHash: string;
  analysis: AnalysisV2 | null;
  verdict: BrainVerdict | null;
  holdType?: HoldType | null;
  verdictReason: string | null;
  downgradedFromProceed: boolean;
  isDryRun?: boolean;
  ineligibilityReason?: string | null;
  status: BriefStatus;
  conceptsStatus?: StageStatus | null;
  evidencePlanStatus?: StageStatus | null;
  concepts?: BriefConceptEntry[];
  evidencePlan?: EvidencePlan | null;
  evidencePlanWarnings?: string[];
  evidencePlanError?: string | null;
  fieldEvidenceNotes?: FieldEvidenceNoteDto[];
  reviewerNote?: string | null;
  killReason?: string | null;
  phase3CallCount?: number;
  errorCode: string | null;
  errorMessage: string | null;
  attempts: number;
  promptVersions: {
    analysis: string;
    concepts?: string;
    critic?: string;
    validation?: string;
    evidencePlan?: string;
  };
  model: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SpeculativeConceptRunDto {
  id: string;
  briefId: string;
  clusterId: string;
  dossierHash: string;
  isSpeculative: true;
  status: 'completed' | 'failed_retryable';
  concepts: BriefConceptEntry[];
  phase3CallCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  promptVersions: {
    concepts: string;
    critic: string;
  };
  model: string | null;
  createdAt: string;
}

export const FieldEvidenceTypeSchema = z.enum([
  'reddit',
  'upwork',
  'survey',
  'interview',
  'other',
]);
export type FieldEvidenceType = z.infer<typeof FieldEvidenceTypeSchema>;

export const CreateFieldEvidenceNoteSchema = z.object({
  date: z.string().trim().min(1),
  type: FieldEvidenceTypeSchema,
  summary: z.string().trim().min(1).max(2000),
  responsesCount: z.coerce.number().int().min(0).optional(),
  paidCount: z.coerce.number().int().min(0).optional(),
});

export interface FieldEvidenceNoteDto {
  id: string;
  date: string;
  type: FieldEvidenceType;
  summary: string;
  responsesCount?: number | null;
  paidCount?: number | null;
  createdAt: string;
}

export const BriefReviewSchema = z.object({
  status: z.enum(['shortlisted', 'interviewing', 'rejected', 'killed']),
  reviewerNote: z.string().trim().optional(),
  tags: z.array(z.string().trim().min(1)).optional(),
});

export const KillLogOriginSchema = z.enum(['human_kill', 'auto_drop']);
export type KillLogOrigin = z.infer<typeof KillLogOriginSchema>;

export interface KillLogDto {
  id: string;
  briefId: string;
  briefUrl: string;
  clusterId: string;
  conceptOneLiner: string;
  reason: string;
  tags: string[];
  origin: KillLogOrigin;
  superseded: boolean;
  supersededAt?: string | null;
  createdAt: string;
}

export interface SourceYieldRowDto {
  sourceKey: string;
  itemsCollected: number;
  passedFilter: number;
  extracted: number;
  painRecords: number;
  nonBuilderShare: number;
  paySignalShare: number;
}

export interface FilterAuditResultDto {
  sampledCount: number;
  extractedCount: number;
  itemsYieldingRecords: number;
  totalRecordsExtracted: number;
  skippedPrivate: number;
  failedCount: number;
  ranAt: string;
}
