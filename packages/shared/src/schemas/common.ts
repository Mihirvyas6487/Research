import { z } from 'zod';

export const UserRoleSchema = z.enum(['owner']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorResponse = z.infer<typeof ApiErrorSchema>;

export const CursorPaginationQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type CursorPaginationQuery = z.infer<typeof CursorPaginationQuerySchema>;

export const SourceNameSchema = z.enum([
  'hn',
  'stackexchange',
  'manual',
  'googlesheets',
  'appstore',
  'discourse',
  'cfpb',
  'youtube',
  'bluesky',
]);
export type SourceName = z.infer<typeof SourceNameSchema>;
