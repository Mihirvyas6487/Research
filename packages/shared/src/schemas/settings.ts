import { z } from 'zod';

export const UpdateSettingsSchema = z.object({
  thresholds: z
    .object({
      signalScoreMin: z.coerce.number().min(0).max(50).optional(),
      maxItemAgeDays: z.coerce.number().int().min(1).max(365).optional(),
      clusterSimilarityMin: z.coerce.number().min(0.1).max(1).optional(),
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
  retentionDays: z.coerce.number().int().min(7).max(3650).optional(),
});
export type UpdateSettingsInput = z.infer<typeof UpdateSettingsSchema>;

export interface SettingsDto {
  thresholds: {
    signalScoreMin: number;
    maxItemAgeDays: number;
    clusterSimilarityMin: number;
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
  retentionDays: number;
}

export interface LlmUsageSummaryDto {
  todayDate: string;
  todayCostUsd: number;
  dailyBudgetUsd: number;
  todayInputTokens: number;
  todayOutputTokens: number;
  last7dCostUsd: number;
}
