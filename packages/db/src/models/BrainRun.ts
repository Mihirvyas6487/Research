import mongoose, { Schema } from 'mongoose';
import type { BrainRunType } from '@painradar/shared';

export interface IBrainRun {
  type: BrainRunType;
  clusterId: mongoose.Types.ObjectId;
  promptVersion: string;
  model: string;
  inputHash: string;
  dossierHash: string;
  status: 'completed' | 'failed_retryable' | 'failed_permanent';
  tokensIn: number;
  tokensOut: number;
  errorCode: string | null;
  error: string | null;
  rawInput: string | null;
  rawOutput: string | null;
  rejectedClaims: Array<{ claim: string; reason: string }>;
  expiresAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const BrainRunSchema = new Schema<IBrainRun>(
  {
    type: {
      type: String,
      enum: [
        'analysis',
        'concepts',
        'critic',
        'validation_plan',
        'evidence_plan',
        'speculative_concepts',
      ],
      required: true,
      default: 'analysis',
    },
    clusterId: { type: Schema.Types.ObjectId, ref: 'Cluster', required: true, index: true },
    promptVersion: { type: String, required: true },
    model: { type: String, required: true },
    inputHash: { type: String, required: true, index: true },
    dossierHash: { type: String, required: true },
    status: {
      type: String,
      enum: ['completed', 'failed_retryable', 'failed_permanent'],
      required: true,
    },
    tokensIn: { type: Number, default: 0 },
    tokensOut: { type: Number, default: 0 },
    errorCode: { type: String, default: null },
    error: { type: String, default: null },
    rawInput: { type: String, default: null },
    rawOutput: { type: String, default: null },
    rejectedClaims: { type: [Schema.Types.Mixed], default: [] },
    expiresAt: { type: Date, default: null },
  },
  {
    collection: 'brain_runs',
    timestamps: true,
  },
);

BrainRunSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
BrainRunSchema.index({ clusterId: 1, createdAt: -1 });

export const BrainRun = mongoose.model<IBrainRun>('BrainRun', BrainRunSchema);
