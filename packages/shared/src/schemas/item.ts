import { z } from 'zod';
import { CursorPaginationQuerySchema, SourceNameSchema } from './common.js';

export const ItemStatusSchema = z.enum([
  'new',
  'filtered_out',
  'queued_for_extraction',
  'extracted',
  'extraction_failed',
]);
export type ItemStatus = z.infer<typeof ItemStatusSchema>;

export const TopCommentSchema = z.object({
  text: z.string(),
  score: z.number(),
  authorHandle: z.string().nullable().optional(),
});
export type TopComment = z.infer<typeof TopCommentSchema>;

export const NormalizedItemSchema = z.object({
  source: SourceNameSchema,
  externalId: z.string().min(1),
  url: z.string().url(),
  title: z.string(),
  body: z.string(),
  authorHandle: z.string().nullable().optional(),
  isPrivate: z.boolean().default(false),
  topComments: z.array(TopCommentSchema).default([]),
  score: z.number().default(0),
  commentCount: z.number().int().min(0).default(0),
  createdAtSource: z.coerce.date(),
  fetchedAt: z.coerce.date(),
  communityLabel: z.string(),
  contentHash: z.string(),
  license: z.string().optional(),
});
export type NormalizedItem = z.infer<typeof NormalizedItemSchema>;

export const ItemsQuerySchema = CursorPaginationQuerySchema.extend({
  source: SourceNameSchema.optional(),
  status: ItemStatusSchema.optional(),
  community: z.string().trim().optional(),
  minSignal: z.coerce.number().optional(),
  needsReview: z.coerce.boolean().optional(),
  failedOnly: z.coerce.boolean().optional(),
  q: z.string().trim().optional(),
});
export type ItemsQuery = z.infer<typeof ItemsQuerySchema>;

export const ExtractionStatusSchema = z.enum([
  'done_with_records',
  'done_empty',
  'failed_retryable',
  'failed_permanent',
]);
export type ExtractionStatus = z.infer<typeof ExtractionStatusSchema>;

export interface ItemDto {
  id: string;
  source: string;
  externalId: string;
  url: string;
  title: string;
  body: string;
  authorHandle?: string | null;
  isPrivate?: boolean;
  topComments: TopComment[];
  score: number;
  commentCount: number;
  createdAtSource: string;
  fetchedAt: string;
  communityLabel: string;
  contentHash: string;
  license?: string;
  status: ItemStatus;
  extractionStatus?: ExtractionStatus | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  attempts?: number;
  lastAttemptAt?: string | null;
  signalScore: number;
  signalMatches: string[];
}
