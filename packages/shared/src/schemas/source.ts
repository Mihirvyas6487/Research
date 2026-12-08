import { z } from 'zod';
import { SourceNameSchema } from './common.js';

export const WatchTargetTypeSchema = z.enum([
  'keyword',
  'tag',
  'site',
  'sheet',
  'app',
  'forum',
  'filter',
  'channel',
]);
export type WatchTargetType = z.infer<typeof WatchTargetTypeSchema>;

export const CreateWatchTargetSchema = z.object({
  sourceName: SourceNameSchema,
  type: WatchTargetTypeSchema,
  value: z.string().trim().min(1, 'Target value is required').max(200),
  enabled: z.boolean().default(true),
  frequencyMinutes: z.coerce.number().int().min(60).max(10080).default(360),
});
export type CreateWatchTargetInput = z.infer<typeof CreateWatchTargetSchema>;

export const UpdateWatchTargetSchema = z.object({
  enabled: z.boolean().optional(),
  frequencyMinutes: z.coerce.number().int().min(60).max(10080).optional(),
  value: z.string().trim().min(1).max(200).optional(),
});
export type UpdateWatchTargetInput = z.infer<typeof UpdateWatchTargetSchema>;

export const UpdateSourceSchema = z.object({
  enabled: z.boolean().optional(),
  config: z.record(z.unknown()).optional(),
});
export type UpdateSourceInput = z.infer<typeof UpdateSourceSchema>;

export const BulkCreateTargetsSchema = z.object({
  sourceName: SourceNameSchema,
  type: WatchTargetTypeSchema,
  lines: z.string().trim().min(1, 'At least one target line is required'),
  frequencyMinutes: z.coerce.number().int().min(60).max(10080).default(360),
});
export type BulkCreateTargetsInput = z.infer<typeof BulkCreateTargetsSchema>;

export interface SourceDto {
  name: string;
  enabled: boolean;
  lastRunAt?: string | null;
  lastSuccessAt?: string | null;
  lastFetchedCount?: number | null;
  lastStatus: 'idle' | 'ok' | 'error';
  lastError?: string | null;
  idleReason?: string | null;
  quota?: {
    remaining?: number;
    resetAt?: string | null;
  } | null;
  itemsLast7d?: number;
}

export interface WatchTargetDto {
  id: string;
  sourceName: string;
  type: WatchTargetType;
  value: string;
  enabled: boolean;
  frequencyMinutes: number;
  lastRunAt?: string | null;
  lastError?: string | null;
  createdAt: string;
}
