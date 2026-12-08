import { z } from 'zod';
import { ConstraintProfileSchema, type ConstraintProfile } from './brain.js';
import { ProblemScopeSchema, type ProblemScope } from './painRecord.js';

export const LlmTierSchema = z.enum(['free', 'paid']);
export type LlmTier = z.infer<typeof LlmTierSchema>;

export const GeminiModelLimitSchema = z.object({
  rpm: z.coerce.number().int().min(1),
  tpm: z.coerce.number().int().min(1),
  rpd: z.coerce.number().int().min(1),
  note: z.string().optional(),
});
export type GeminiModelLimit = z.infer<typeof GeminiModelLimitSchema>;

export const UpdateSettingsSchema = z.object({
  thresholds: z
    .object({
      signalScoreMin: z.coerce.number().min(0).max(50).optional(),
      maxItemAgeDays: z.coerce.number().int().min(1).max(365).optional(),
      clusterSimilarityMin: z.coerce.number().min(0.05).max(1).optional(),
      conceptOverlapMax: z.coerce.number().min(0.05).max(1).optional(),
      test4MinRecall: z.coerce.number().min(0).max(1).optional(),
      test4MinPrecision: z.coerce.number().min(0).max(1).optional(),
    })
    .optional(),
  signalPhrases: z.array(z.string().trim().min(1)).optional(),
  blocklistedCommunities: z.array(z.string().trim().min(1)).optional(),
  budgetCaps: z
    .object({
      dailyUsdCap: z.coerce.number().min(0).max(500).optional(),
      maxInputChars: z.coerce.number().int().min(1000).max(100000).optional(),
      maxOutputTokens: z.coerce.number().int().min(200).max(8192).optional(),
    })
    .optional(),
  llmTier: LlmTierSchema.optional(),
  llmModels: z
    .object({
      extraction: z.string().trim().optional(),
      comparison: z.string().trim().optional(),
      analysis: z.string().trim().optional(),
      concepts: z.string().trim().optional(),
      critic: z.string().trim().optional(),
      validation: z.string().trim().optional(),
      evidencePlan: z.string().trim().optional(),
    })
    .optional(),
  promptVersions: z
    .object({
      extraction: z.enum(['v2', 'v2.1', 'v2.2']).optional(),
      analysis: z.enum(['v2', 'v2.1', 'v2.2']).optional(),
      concepts: z.enum(['v2']).optional(),
      critic: z.enum(['v2', 'v2.1']).optional(),
      validation: z.enum(['v2']).optional(),
      evidencePlan: z.enum(['v1', 'v2']).optional(),
    })
    .optional(),
  scopeFiltering: z
    .object({
      enabled: z.boolean().optional(),
      allowedScopes: z.array(ProblemScopeSchema).min(1).optional(),
      includeUntagged: z.boolean().optional(),
    })
    .optional(),
  constraintProfile: ConstraintProfileSchema.partial().optional(),
  brainTemperatures: z
    .object({
      concepts: z.coerce.number().min(0).max(2).optional(),
      critic: z.coerce.number().min(0).max(2).optional(),
      validationPlan: z.coerce.number().min(0).max(2).optional(),
      evidencePlan: z.coerce.number().min(0).max(2).optional(),
    })
    .optional(),
  brainEligibility: z
    .object({
      minDistinctNonBuilderAuthors: z.coerce.number().int().min(1).max(50).optional(),
      minDistinctItems: z.coerce.number().int().min(1).max(50).optional(),
      minRecords: z.coerce.number().int().min(1).max(100).optional(),
    })
    .optional(),
  brainNightlyTopK: z.coerce.number().int().min(1).max(50).optional(),
  brainNightlyEnabled: z.boolean().optional(),
  brainReserveRpd: z.coerce.number().int().min(0).max(500).optional(),
  geminiLimits: z.record(GeminiModelLimitSchema).optional(),
  emailNotifications: z
    .object({
      recipientEmail: z
        .string()
        .trim()
        .refine(
          (val) =>
            val === '' ||
            val
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
              .every((e) => z.string().email().safeParse(e).success),
          'Enter one or more valid comma-separated email addresses',
        )
        .optional(),
      dailyCap: z.coerce.number().int().min(1).max(100).optional(),
      bundleWindowMinutes: z.coerce.number().int().min(1).max(120).optional(),
      longJobThresholdSeconds: z.coerce.number().int().min(10).max(3600).optional(),
      failedExtractionAlertThreshold: z.coerce.number().int().min(1).max(500).optional(),
      events: z
        .object({
          pipelineRunFinished: z.boolean().optional(),
          clusterEligible: z.boolean().optional(),
          briefReady: z.boolean().optional(),
          longManualJobFinished: z.boolean().optional(),
          problemAlerts: z.boolean().optional(),
          weeklySummary: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),
  retentionDays: z.coerce.number().int().min(7).max(3650).optional(),
});
export type UpdateSettingsInput = z.infer<typeof UpdateSettingsSchema>;

export interface SettingsDto {
  thresholds: {
    signalScoreMin: number;
    maxItemAgeDays: number;
    clusterSimilarityMin: number;
    conceptOverlapMax?: number;
    test4MinRecall?: number;
    test4MinPrecision?: number;
  };
  signalPhrases: string[];
  blocklistedCommunities: string[];
  scoringWeights: {
    distinctItems: number;
    distinctSources: number;
    avgPain: number;
    recency: number;
    willingnessToPay: number;
  };
  budgetCaps: {
    dailyUsdCap: number;
    maxInputChars: number;
    maxOutputTokens: number;
  };
  llmTier: LlmTier;
  llmModels: {
    extraction: string;
    comparison?: string;
    analysis?: string;
    concepts?: string;
    critic?: string;
    validation?: string;
    evidencePlan?: string;
  };
  promptVersions?: {
    extraction: string;
    analysis?: string;
    concepts?: string;
    critic?: string;
    validation?: string;
    evidencePlan?: string;
  };
  constraintProfile?: ConstraintProfile;
  brainTemperatures?: {
    concepts: number;
    critic: number;
    validationPlan: number;
    evidencePlan: number;
  };
  brainEligibility?: {
    minDistinctNonBuilderAuthors: number;
    minDistinctItems: number;
    minRecords: number;
  };
  brainNightlyTopK?: number;
  brainNightlyEnabled?: boolean;
  brainReserveRpd?: number;
  filterAuditLastResult?: {
    sampledCount: number;
    extractedCount: number;
    itemsYieldingRecords: number;
    totalRecordsExtracted: number;
    skippedPrivate: number;
    failedCount: number;
    ranAt: string;
  } | null;
  geminiLimits: Record<string, GeminiModelLimit>;
  emailNotifications?: {
    recipientEmail: string;
    dailyCap: number;
    bundleWindowMinutes: number;
    longJobThresholdSeconds: number;
    failedExtractionAlertThreshold: number;
    events: {
      pipelineRunFinished: boolean;
      clusterEligible: boolean;
      briefReady: boolean;
      longManualJobFinished: boolean;
      problemAlerts: boolean;
      weeklySummary: boolean;
    };
  };
  retentionDays: number;
  scopeFiltering?: {
    enabled: boolean;
    allowedScopes: ProblemScope[];
    includeUntagged: boolean;
  };
}

export interface LlmUsageSummaryDto {
  todayDate: string;
  todayCostUsd: number;
  dailyBudgetUsd: number;
  todayInputTokens: number;
  todayOutputTokens: number;
  todayRequests: number;
  dailyRequestLimit: number;
  model: string;
  pausedUntil: string | null;
  last7dCostUsd: number;
}
