import mongoose, { Schema } from 'mongoose';
import type { PayingSignal } from '@painradar/shared';

export interface IPainPoint {
  itemId: mongoose.Types.ObjectId;
  clusterId?: mongoose.Types.ObjectId;
  who: string;
  problem: string;
  workaround: string | null;
  toolsMentioned: string[];
  painLevel: number;
  payingSignal: PayingSignal;
  evidenceQuote: string;
  model: string;
  promptVersion: string;
  confidence: number;
  createdAt: Date;
  updatedAt: Date;
}

const PainPointSchema = new Schema<IPainPoint>(
  {
    itemId: { type: Schema.Types.ObjectId, ref: 'Item', required: true, index: true },
    clusterId: { type: Schema.Types.ObjectId, ref: 'Cluster', required: false, index: true },
    who: { type: String, required: true },
    problem: { type: String, required: true },
    workaround: { type: String, default: null },
    toolsMentioned: { type: [String], default: [] },
    painLevel: { type: Number, min: 1, max: 5, required: true },
    payingSignal: { type: String, enum: ['none', 'weak', 'strong'], default: 'none' },
    evidenceQuote: { type: String, required: true },
    model: { type: String, required: true },
    promptVersion: { type: String, required: true },
    confidence: { type: Number, min: 0, max: 1, required: true },
  },
  { timestamps: true },
);

PainPointSchema.index({ problem: 'text' });

export const PainPoint = mongoose.model<IPainPoint>('PainPoint', PainPointSchema);
