import mongoose, { Schema } from 'mongoose';
import type { AnalysisV2, BrainVerdict, BriefStatus } from '@painradar/shared';

export interface IOpportunityBrief {
  clusterId: mongoose.Types.ObjectId;
  dossierHash: string;
  analysis: AnalysisV2 | null;
  verdict: BrainVerdict | null;
  verdictReason: string | null;
  downgradedFromProceed: boolean;
  isDryRun: boolean;
  ineligibilityReason: string | null;
  status: BriefStatus;
  errorCode: string | null;
  errorMessage: string | null;
  attempts: number;
  lastAttemptAt?: Date | null;
  firstFailedAt?: Date | null;
  promptVersions: {
    analysis: string;
  };
  model: string | null;
  rawInput: string | null;
  rawOutput: string | null;
  traceExpiresAt?: Date | null;
  reviewerNote?: string | null;
  killReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const OpportunityBriefSchema = new Schema<IOpportunityBrief>(
  {
    clusterId: {
      type: Schema.Types.ObjectId,
      ref: 'Cluster',
      required: true,
      index: true,
    },
    dossierHash: { type: String, required: true, index: true },
    analysis: { type: Schema.Types.Mixed, default: null },
    verdict: { type: String, enum: ['proceed', 'hold', 'drop', null], default: null, index: true },
    verdictReason: { type: String, default: null },
    downgradedFromProceed: { type: Boolean, default: false },
    isDryRun: { type: Boolean, default: false, index: true },
    ineligibilityReason: { type: String, default: null },
    status: {
      type: String,
      enum: [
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
      ],
      required: true,
      index: true,
    },
    errorCode: { type: String, default: null },
    errorMessage: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    lastAttemptAt: { type: Date, default: null },
    firstFailedAt: { type: Date, default: null },
    promptVersions: {
      analysis: { type: String, required: true, default: 'v2' },
    },
    model: { type: String, default: null },
    rawInput: { type: String, default: null },
    rawOutput: { type: String, default: null },
    traceExpiresAt: { type: Date, default: null },
    reviewerNote: { type: String, default: null },
    killReason: { type: String, default: null },
  },
  {
    collection: 'opportunity_briefs',
    timestamps: true,
  },
);

OpportunityBriefSchema.index({ clusterId: 1, isDryRun: 1 }, { unique: true });

export const OpportunityBrief = mongoose.model<IOpportunityBrief>(
  'OpportunityBrief',
  OpportunityBriefSchema,
);
