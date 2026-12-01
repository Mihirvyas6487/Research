import mongoose, { Schema } from 'mongoose';

export interface ILlmUsage {
  date: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number;
  itemId?: mongoose.Types.ObjectId;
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
  },
  { timestamps: true },
);

export const LlmUsage = mongoose.model<ILlmUsage>('LlmUsage', LlmUsageSchema);
