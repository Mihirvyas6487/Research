import mongoose, { Schema } from 'mongoose';
import type {
  AnalysisV2,
  BrainVerdict,
  BriefConceptEntry,
  BriefStatus,
  EvidencePlan,
  FieldEvidenceNoteDto,
  HoldType,
  StageStatus,
} from '@painradar/shared';

export interface IOpportunityBrief {
  clusterId: mongoose.Types.ObjectId;
  dossierHash: string;
  analysis: AnalysisV2 | null;
  verdict: BrainVerdict | null;
  holdType?: HoldType | null;
  verdictReason: string | null;
  downgradedFromProceed: boolean;
  isDryRun: boolean;
  ineligibilityReason: string | null;
  status: BriefStatus;
  conceptsStatus?: StageStatus | null;
  evidencePlanStatus?: StageStatus | null;
  conceptsDossierHash?: string | null;
  evidencePlanDossierHash?: string | null;
  concepts: BriefConceptEntry[];
  evidencePlan: EvidencePlan | null;
  evidencePlanWarnings?: string[];
  evidencePlanError?: string | null;
  phase3CallCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  attempts: number;
  lastAttemptAt?: Date | null;
  firstFailedAt?: Date | null;
  promptVersions: {
    analysis: string;
    concepts?: string;
    critic?: string;
    validation?: string;
    evidencePlan?: string;
  };
  model: string | null;
  rawInput: string | null;
  rawOutput: string | null;
  traceExpiresAt?: Date | null;
  reviewerNote?: string | null;
  killReason?: string | null;
  fieldEvidenceNotes?: FieldEvidenceNoteDto[];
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
    holdType: {
      type: String,
      enum: [
        'pain_evidence_missing',
        'payment_evidence_missing',
        'scope_mixed',
        'product_feedback_only',
        'other',
        null,
      ],
      default: null,
      index: true,
    },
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
    conceptsStatus: {
      type: String,
      enum: ['pending', 'done', 'failed_retryable', null],
      default: null,
      index: true,
    },
    evidencePlanStatus: {
      type: String,
      enum: ['pending', 'done', 'failed_retryable', null],
      default: null,
      index: true,
    },
    conceptsDossierHash: { type: String, default: null },
    evidencePlanDossierHash: { type: String, default: null },
    concepts: { type: [Schema.Types.Mixed], default: [] },
    evidencePlan: { type: Schema.Types.Mixed, default: null },
    evidencePlanWarnings: { type: [String], default: [] },
    evidencePlanError: { type: String, default: null },
    phase3CallCount: { type: Number, default: 0 },
    errorCode: { type: String, default: null },
    errorMessage: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    lastAttemptAt: { type: Date, default: null },
    firstFailedAt: { type: Date, default: null },
    promptVersions: {
      analysis: { type: String, required: true, default: 'v2.1' },
      concepts: { type: String, required: false },
      critic: { type: String, required: false },
      validation: { type: String, required: false },
      evidencePlan: { type: String, required: false },
    },
    model: { type: String, default: null },
    rawInput: { type: String, default: null },
    rawOutput: { type: String, default: null },
    traceExpiresAt: { type: Date, default: null },
    reviewerNote: { type: String, default: null },
    killReason: { type: String, default: null },
    fieldEvidenceNotes: { type: [Schema.Types.Mixed], default: [] },
  },
  {
    collection: 'opportunity_briefs',
    timestamps: true,
  },
);

OpportunityBriefSchema.index({ clusterId: 1, isDryRun: 1 }, { unique: true });
OpportunityBriefSchema.index({
  'analysis.cluster_label': 'text',
  'analysis.problem_as_job_to_be_done': 'text',
  verdictReason: 'text',
});

export const OpportunityBrief = mongoose.model<IOpportunityBrief>(
  'OpportunityBrief',
  OpportunityBriefSchema,
);
