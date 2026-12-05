import mongoose, { Schema } from 'mongoose';
import type { ClusterScoreBreakdown } from '@painradar/shared';

export interface ICluster {
  title: string;
  summary: string;
  memberIds: mongoose.Types.ObjectId[];
  distinctItems: number;
  distinctSources: number;
  avgPain: number;
  score: number;
  scoreBreakdown: ClusterScoreBreakdown;
  firstSeen: Date;
  lastSeen: Date;
  embedding?: number[];
  manualOverrides?: {
    titleLocked?: boolean;
    membershipLocked?: boolean;
  };
  dossierHash?: string | null;
  eligibility?: 'eligible' | 'insufficient_evidence' | null;
  eligibilityReason?: string | null;
  lastBrainRunAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const ClusterSchema = new Schema<ICluster>(
  {
    title: { type: String, required: true },
    summary: { type: String, default: '' },
    memberIds: { type: [Schema.Types.ObjectId], ref: 'PainPoint', default: [] },
    distinctItems: { type: Number, default: 0 },
    distinctSources: { type: Number, default: 0 },
    avgPain: { type: Number, default: 0 },
    score: { type: Number, default: 0, index: true },
    scoreBreakdown: {
      distinctItems: { type: Number, default: 0 },
      distinctSources: { type: Number, default: 0 },
      avgPain: { type: Number, default: 0 },
      recency: { type: Number, default: 0 },
      willingnessToPay: { type: Number, default: 0 },
    },
    firstSeen: { type: Date, required: true, default: Date.now },
    lastSeen: { type: Date, required: true, default: Date.now },
    embedding: { type: [Number], required: false },
    manualOverrides: {
      titleLocked: { type: Boolean, default: false },
      membershipLocked: { type: Boolean, default: false },
    },
    dossierHash: { type: String, default: null },
    eligibility: {
      type: String,
      enum: ['eligible', 'insufficient_evidence', null],
      default: null,
      index: true,
    },
    eligibilityReason: { type: String, default: null },
    lastBrainRunAt: { type: Date, default: null },
  },
  { timestamps: true },
);

ClusterSchema.index({ title: 'text', summary: 'text' });

export const Cluster = mongoose.model<ICluster>('Cluster', ClusterSchema);
