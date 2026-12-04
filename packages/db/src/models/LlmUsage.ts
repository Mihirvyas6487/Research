import mongoose, { Schema } from 'mongoose';

export interface ILlmUsage {
  date: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number;
  itemId?: mongoose.Types.ObjectId;
  promptVersion?: string;
  stage?: string;
  cached?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const LlmUsageSchema = new Schema<ILlmUsage>(
  {
    date: { type: String, required: true, index: true },
    model: { type: String, required: true },
    inputTokens: { type: Number, required: true, default: 0 },
    outputTokens: { type: Number, required: true, default: 0 },
    estimatedCost: { type: Number, required: true, default: 0 },
    itemId: { type: Schema.Types.ObjectId, ref: 'Item', required: false },
    promptVersion: { type: String, required: false },
    stage: { type: String, required: false },
    cached: { type: Boolean, default: false },
  },
  { timestamps: true },
);

export const LlmUsage = mongoose.model<ILlmUsage>('LlmUsage', LlmUsageSchema);
