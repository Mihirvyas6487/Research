import { z } from 'zod';

export const ANALYSIS_SCHEMA_VERSION = 'v2.1';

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
  verdict_reason: z.string().trim().min(1),
});
export type AnalysisV2 = z.infer<typeof AnalysisV2Schema>;

export interface BrainRunDto {
  id: string;
  type: 'analysis';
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
  verdictReason: string | null;
  downgradedFromProceed: boolean;
  isDryRun?: boolean;
  ineligibilityReason?: string | null;
  status: BriefStatus;
  errorCode: string | null;
  errorMessage: string | null;
  attempts: number;
  promptVersions: {
    analysis: string;
  };
  model: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KillLogDto {
  id: string;
  briefId: string;
  clusterId: string;
  conceptOneLiner: string;
  reason: string;
  tags: string[];
  createdAt: string;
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
