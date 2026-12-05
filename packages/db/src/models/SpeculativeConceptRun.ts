import mongoose, { Schema } from 'mongoose';
import type { BriefConceptEntry } from '@painradar/shared';

export interface ISpeculativeConceptRun {
  briefId: mongoose.Types.ObjectId;
  clusterId: mongoose.Types.ObjectId;
  dossierHash: string;
  isSpeculative: true;
  status: 'completed' | 'failed_retryable';
  concepts: BriefConceptEntry[];
  phase3CallCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  promptVersions: {
    concepts: string;
    critic: string;
  };
  model: string | null;
  rawInput: string | null;
  rawOutput: string | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SpeculativeConceptRunSchema = new Schema<ISpeculativeConceptRun>(
  {
    briefId: {
      type: Schema.Types.ObjectId,
      ref: 'OpportunityBrief',
      required: true,
      index: true,
    },
    clusterId: {
      type: Schema.Types.ObjectId,
      ref: 'Cluster',
      required: true,
      index: true,
    },
    dossierHash: { type: String, required: true },
    isSpeculative: { type: Boolean, required: true, default: true },
    status: {
      type: String,
      enum: ['completed', 'failed_retryable'],
      required: true,
    },
    concepts: { type: [Schema.Types.Mixed], default: [] },
    phase3CallCount: { type: Number, default: 0 },
    errorCode: { type: String, default: null },
    errorMessage: { type: String, default: null },
    promptVersions: {
      concepts: { type: String, required: true, default: 'v2' },
      critic: { type: String, required: true, default: 'v2' },
    },
    model: { type: String, default: null },
    rawInput: { type: String, default: null },
    rawOutput: { type: String, default: null },
    expiresAt: { type: Date, required: true },
  },
  {
    collection: 'speculative_concept_runs',
    timestamps: true,
  },
);

SpeculativeConceptRunSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
SpeculativeConceptRunSchema.index({ briefId: 1, createdAt: -1 });

export const SpeculativeConceptRun = mongoose.model<ISpeculativeConceptRun>(
  'SpeculativeConceptRun',
  SpeculativeConceptRunSchema,
);
