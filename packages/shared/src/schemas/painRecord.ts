import { z } from 'zod';

export const RESPONSE_SCHEMA_VERSION = 'v2.0';

export const PostTypeSchema = z.enum([
  'complaint',
  'question',
  'builder_announcement',
  'advice_thread',
  'other',
]);
export type PostType = z.infer<typeof PostTypeSchema>;

export const EvidenceVoiceSchema = z.enum([
  'first_hand_experience',
  'commenter_experience',
  'builder_pitch',
  'speculation',
]);
export type EvidenceVoice = z.infer<typeof EvidenceVoiceSchema>;

export const SolutionStatusSchema = z.enum([
  'unsolved',
  'partially_solved',
  'solved_by_existing_product',
]);
export type SolutionStatus = z.infer<typeof SolutionStatusSchema>;

export const PaySignalV2Schema = z.enum([
  'pays_to_solve_this',
  'pays_for_category_only',
  'builder_claim_only',
  'none',
]);
export type PaySignalV2 = z.infer<typeof PaySignalV2Schema>;

export const FrequencySignalSchema = z.enum(['daily', 'weekly', 'occasional', 'unclear']);
export type FrequencySignal = z.infer<typeof FrequencySignalSchema>;

export const ConfidenceLevelSchema = z.enum(['high', 'medium', 'low']);
export type ConfidenceLevel = z.infer<typeof ConfidenceLevelSchema>;

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export const ExtractionV2RecordSchema = z.object({
  author: z.string().trim().min(1),
  post_type: PostTypeSchema,
  evidence_voice: EvidenceVoiceSchema,
  pain_statement: z.string().trim().min(5),
  verbatim_quote: z
    .string()
    .trim()
    .min(1)
    .refine((v) => countWords(v) <= 80, 'verbatim_quote must be at most 80 words'),
  who_has_it: z.string().trim().nullable(),
  current_workaround: z.string().trim().nullable(),
  tools_mentioned: z.array(z.string().trim()).default([]),
  solution_status: SolutionStatusSchema,
  solved_by: z.string().trim().nullable(),
  pay_signal: PaySignalV2Schema,
  pay_evidence: z.string().trim().nullable(),
  frequency_signal: FrequencySignalSchema,
  pain_intensity: z.number().int().min(1).max(5),
  confidence: ConfidenceLevelSchema,
  reason: z.string().trim().min(1),
});
export type ExtractionV2Record = z.infer<typeof ExtractionV2RecordSchema>;

export const ExtractionV2ArraySchema = z.array(ExtractionV2RecordSchema);
export type ExtractionV2Array = z.infer<typeof ExtractionV2ArraySchema>;

export interface PainRecordDto {
  id: string;
  itemId: string;
  clusterId?: string | null;
  authorLabel: string;
  authorHandle: string | null;
  authorKey: string;
  postType: PostType | null;
  evidenceVoice: EvidenceVoice | null;
  painStatement: string;
  verbatimQuote: string;
  verbatimQuoteFull?: string | null;
  quoteVerified: boolean;
  quoteTrimmed?: boolean;
  quoteFragmented?: boolean;
  payDowngraded?: boolean;
  whoHasIt: string | null;
  currentWorkaround: string | null;
  tools: string[];
  solutionStatus: SolutionStatus | null;
  solvedBy: string | null;
  solvedByIsAnnouncedProduct?: boolean;
  paySignal: PaySignalV2 | null;
  payEvidence: string | null;
  frequencySignal: FrequencySignal | null;
  painIntensity: number;
  confidence: ConfidenceLevel | string;
  reason: string | null;
  generation: number;
  isLatest: boolean;
  legacy: boolean;
  mergedFrom?: string[];
  promptVersion: string;
  model: string;
  createdAt: string;
}

export interface ExtractionTraceDto {
  generation: number;
  model: string;
  promptVersion: string;
  rawInput: string;
  rawOutput: string;
  cached: boolean;
  createdAt: string;
}

export interface GoldenSetCaseDto {
  testNumber: number;
  name: string;
  expectedSummary: string;
  matchedItem: {
    id: string;
    title: string;
    source: string;
    externalId: string;
    url: string;
    status: string;
  } | null;
  records: PainRecordDto[];
  passed: boolean | null;
  details: string;
}
