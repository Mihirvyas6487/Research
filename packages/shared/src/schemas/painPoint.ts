import { z } from 'zod';
import { CursorPaginationQuerySchema } from './common.js';

export const PayingSignalSchema = z.enum(['none', 'weak', 'strong']);
export type PayingSignal = z.infer<typeof PayingSignalSchema>;

export const ExtractedPainPointSchema = z.object({
  who: z.string().trim().min(1),
  problem: z.string().trim().min(10),
  workaround: z.string().trim().nullable(),
  toolsMentioned: z.array(z.string().trim()).default([]),
  painLevel: z.number().int().min(1).max(5),
  payingSignal: PayingSignalSchema,
  evidenceQuote: z.string().trim().min(40, 'Evidence quote must be at least 40 characters'),
  confidence: z.number().min(0).max(1),
});
export type ExtractedPainPoint = z.infer<typeof ExtractedPainPointSchema>;

export const ExtractionOutputSchema = z.object({
  hasPainPoint: z.boolean(),
  painPoints: z.array(ExtractedPainPointSchema).default([]),
});
export type ExtractionOutput = z.infer<typeof ExtractionOutputSchema>;

export const PainPointsQuerySchema = CursorPaginationQuerySchema.extend({
  minPain: z.coerce.number().int().min(1).max(5).optional(),
  payingSignal: PayingSignalSchema.optional(),
  q: z.string().trim().optional(),
});
export type PainPointsQuery = z.infer<typeof PainPointsQuerySchema>;

export const UpdatePainPointSchema = z.object({
  who: z.string().trim().min(1).optional(),
  problem: z.string().trim().min(10).optional(),
  workaround: z.string().trim().nullable().optional(),
  painLevel: z.number().int().min(1).max(5).optional(),
  payingSignal: PayingSignalSchema.optional(),
});
export type UpdatePainPointInput = z.infer<typeof UpdatePainPointSchema>;

export interface PainPointDto {
  id: string;
  itemId: string;
  clusterId?: string | null;
  who: string;
  problem: string;
  workaround: string | null;
  toolsMentioned: string[];
  painLevel: number;
  payingSignal: PayingSignal;
  evidenceQuote: string;
  model: string;
  promptVersion: string;
  confidence: number;
  source?: string;
  sourceUrl?: string;
  createdAt: string;
}
