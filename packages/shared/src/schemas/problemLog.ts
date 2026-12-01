import { z } from 'zod';

export const ProblemLogStatusSchema = z.enum([
  'new',
  'shortlisted',
  'interviewing',
  'validated',
  'rejected',
  'parked',
]);
export type ProblemLogStatus = z.infer<typeof ProblemLogStatusSchema>;

export const ProblemLogScoresSchema = z.object({
  pain: z.number().int().min(1).max(5).default(3),
  frequency: z.number().int().min(1).max(5).default(3),
  moneyAttached: z.number().int().min(1).max(5).default(3),
  existingPaidSolutions: z.number().int().min(1).max(5).default(3),
  reachability: z.number().int().min(1).max(5).default(3),
  buildability: z.number().int().min(1).max(5).default(3),
  unfairAdvantage: z.number().int().min(1).max(5).default(3),
});
export type ProblemLogScores = z.infer<typeof ProblemLogScoresSchema>;

export function computeProblemLogTotalScore(scores: ProblemLogScores): number {
  return (
    scores.pain +
    scores.frequency +
    scores.moneyAttached +
    scores.existingPaidSolutions +
    scores.reachability +
    scores.buildability +
    scores.unfairAdvantage
  );
}

export const CreateProblemLogSchema = z.object({
  title: z.string().trim().min(2).max(200),
  who: z.string().trim().default(''),
  problem: z.string().trim().min(5),
  currentWorkaround: z.string().trim().default(''),
  toolsMentioned: z.array(z.string().trim()).default([]),
  frequency: z.string().trim().default(''),
  pain: z.coerce.number().int().min(1).max(5).default(3),
  willingnessToPay: z.string().trim().default('none'),
  linkedClusterIds: z.array(z.string()).default([]),
  linkedPainPointIds: z.array(z.string()).default([]),
  linkedEvidence: z
    .array(
      z.object({
        itemId: z.string().optional(),
        url: z.string(),
        quote: z.string(),
      }),
    )
    .default([]),
  tags: z.array(z.string().trim()).default([]),
  status: ProblemLogStatusSchema.default('new'),
  scores: ProblemLogScoresSchema.optional(),
});

export const UpdateProblemLogSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  who: z.string().trim().optional(),
  problem: z.string().trim().min(5).optional(),
  currentWorkaround: z.string().trim().optional(),
  toolsMentioned: z.array(z.string().trim()).optional(),
  frequency: z.string().trim().optional(),
  pain: z.coerce.number().int().min(1).max(5).optional(),
  willingnessToPay: z.string().trim().optional(),
  tags: z.array(z.string().trim()).optional(),
  status: ProblemLogStatusSchema.optional(),
  scores: ProblemLogScoresSchema.optional(),
});

export const AddLogNoteSchema = z.object({
  text: z.string().trim().min(1).max(5000),
});

export const AddInterviewSchema = z.object({
  contactName: z.string().trim().max(120).optional(),
  date: z.string().trim().min(1),
  notes: z.string().trim().min(1).max(5000),
  signalStrength: z.enum(['low', 'medium', 'high']).default('medium'),
});

export const CreateSavedSearchSchema = z.object({
  name: z.string().trim().min(1).max(100),
  query: z.string().trim().default(''),
  filters: z.record(z.unknown()).default({}),
  notify: z.boolean().default(false),
});

export interface ProblemLogEntryDto {
  id: string;
  title: string;
  who: string;
  problem: string;
  currentWorkaround: string;
  toolsMentioned: string[];
  frequency: string;
  pain: number;
  willingnessToPay: string;
  linkedEvidence: Array<{ itemId?: string; url: string; quote: string }>;
  status: ProblemLogStatus;
  scores: ProblemLogScores;
  totalScore: number;
  linkedClusterIds: string[];
  linkedPainPointIds: string[];
  tags: string[];
  ownerId: string;
  notes: Array<{ authorId: string; authorName: string; text: string; createdAt: string }>;
  interviews: Array<{
    contactName?: string;
    date: string;
    notes: string;
    signalStrength: 'low' | 'medium' | 'high';
  }>;
  createdAt: string;
  updatedAt: string;
}
