import mongoose, { Schema } from 'mongoose';

export interface RejectedRecordInfo {
  index: number;
  rawRecord: unknown;
  issues: Array<{ path: string; code: string; message: string }>;
}

export interface IExtractionTrace {
  itemId: mongoose.Types.ObjectId;
  generation: number;
  model: string;
  promptVersion: string;
  rawInput: string;
  rawOutput: string;
  rejectedRecords: RejectedRecordInfo[];
  cached: boolean;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ExtractionTraceSchema = new Schema<IExtractionTrace>(
  {
    itemId: { type: Schema.Types.ObjectId, ref: 'Item', required: true, index: true },
    generation: { type: Number, required: true },
    model: { type: String, required: true },
    promptVersion: { type: String, required: true },
    rawInput: { type: String, required: true },
    rawOutput: { type: String, required: true },
    rejectedRecords: { type: [Schema.Types.Mixed], default: [] },
    cached: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
  },
  {
    collection: 'extraction_traces',
    timestamps: true,
  },
);

ExtractionTraceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
ExtractionTraceSchema.index({ itemId: 1, generation: -1 });

export const ExtractionTrace = mongoose.model<IExtractionTrace>(
  'ExtractionTrace',
  ExtractionTraceSchema,
);
