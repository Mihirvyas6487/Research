import { z } from 'zod';

export const ManualPasteImportSchema = z.object({
  mode: z.literal('paste').default('paste'),
  title: z.string().trim().max(300).optional(),
  url: z.string().trim().url('Must be a valid URL').optional().or(z.literal('')),
  text: z.string().trim().min(10, 'Text must be at least 10 characters').max(50000),
  sourceLabel: z.string().trim().max(100).optional(),
  date: z.string().trim().optional(),
  isPrivate: z.boolean().default(true),
});
export type ManualPasteImportInput = z.infer<typeof ManualPasteImportSchema>;

export const ManualCsvImportSchema = z.object({
  mode: z.literal('csv'),
  csvText: z.string().trim().min(1, 'CSV content is required').max(1_000_000),
  isPrivate: z.boolean().default(true),
});
export type ManualCsvImportInput = z.infer<typeof ManualCsvImportSchema>;

export const ManualImportRequestSchema = z.discriminatedUnion('mode', [
  ManualPasteImportSchema,
  ManualCsvImportSchema,
]);
export type ManualImportRequest = z.infer<typeof ManualImportRequestSchema>;
