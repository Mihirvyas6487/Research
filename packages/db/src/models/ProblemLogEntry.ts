import mongoose, { Schema } from 'mongoose';
import type { ProblemLogScores, ProblemLogStatus } from '@painradar/shared';

export interface IProblemLogEntry {
  title: string;
  who: string;
  problem: string;
  currentWorkaround: string;
  toolsMentioned: string[];
  frequency: string;
  pain: number;
  willingnessToPay: string;
  linkedEvidence: Array<{ itemId?: mongoose.Types.ObjectId; url: string; quote: string }>;
  status: ProblemLogStatus;
  scores: ProblemLogScores;
  totalScore: number;
  linkedClusterIds: mongoose.Types.ObjectId[];
  linkedPainPointIds: mongoose.Types.ObjectId[];
  tags: string[];
  ownerId: mongoose.Types.ObjectId;
  notes: Array<{
    authorId: mongoose.Types.ObjectId;
    authorName: string;
    text: string;
    createdAt: Date;
  }>;
  interviews: Array<{
    contactName?: string;
    date: string;
    notes: string;
    signalStrength: 'low' | 'medium' | 'high';
  }>;
  createdAt: Date;
  updatedAt: Date;
}

const ProblemLogEntrySchema = new Schema<IProblemLogEntry>(
  {
    title: { type: String, required: true, trim: true },
    who: { type: String, default: '' },
    problem: { type: String, required: true },
    currentWorkaround: { type: String, default: '' },
    toolsMentioned: { type: [String], default: [] },
    frequency: { type: String, default: '' },
    pain: { type: Number, min: 1, max: 5, default: 3 },
    willingnessToPay: { type: String, default: 'none' },
    linkedEvidence: {
      type: [
        new Schema(
          {
            itemId: { type: Schema.Types.ObjectId, ref: 'Item', required: false },
            url: { type: String, required: true },
            quote: { type: String, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    status: {
      type: String,
      enum: ['new', 'shortlisted', 'interviewing', 'validated', 'rejected', 'parked'],
      default: 'new',
      index: true,
    },
    scores: {
      pain: { type: Number, min: 1, max: 5, default: 3 },
      frequency: { type: Number, min: 1, max: 5, default: 3 },
      moneyAttached: { type: Number, min: 1, max: 5, default: 3 },
      existingPaidSolutions: { type: Number, min: 1, max: 5, default: 3 },
      reachability: { type: Number, min: 1, max: 5, default: 3 },
      buildability: { type: Number, min: 1, max: 5, default: 3 },
      unfairAdvantage: { type: Number, min: 1, max: 5, default: 3 },
    },
    totalScore: { type: Number, default: 21, index: true },
    linkedClusterIds: { type: [Schema.Types.ObjectId], ref: 'Cluster', default: [] },
    linkedPainPointIds: { type: [Schema.Types.ObjectId], ref: 'PainPoint', default: [] },
    tags: { type: [String], default: [] },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    notes: {
      type: [
        new Schema(
          {
            authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
            authorName: { type: String, required: true },
            text: { type: String, required: true },
            createdAt: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    interviews: {
      type: [
        new Schema(
          {
            contactName: { type: String, required: false },
            date: { type: String, required: true },
            notes: { type: String, required: true },
            signalStrength: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);

ProblemLogEntrySchema.index({ title: 'text', problem: 'text' });

export const ProblemLogEntry = mongoose.model<IProblemLogEntry>(
  'ProblemLogEntry',
  ProblemLogEntrySchema,
);
