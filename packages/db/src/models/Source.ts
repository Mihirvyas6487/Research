import mongoose, { Document, Schema } from 'mongoose';
import type { SourceName } from '@painradar/shared';

export interface ISource extends Document {
  name: SourceName;
  enabled: boolean;
  config: Record<string, unknown>;
  lastRunAt?: Date;
  lastSuccessAt?: Date;
  lastFetchedCount?: number;
  lastStatus: 'idle' | 'ok' | 'error';
  lastError?: string;
  quota?: {
    remaining?: number;
    resetAt?: Date;
  };
  createdAt: Date;
  updatedAt: Date;
}

const SourceSchema = new Schema<ISource>(
  {
    name: {
      type: String,
      enum: ['hn', 'stackexchange', 'manual', 'googlesheets'],
      required: true,
      unique: true,
    },
    enabled: { type: Boolean, default: false },
    config: { type: Schema.Types.Mixed, default: {} },
    lastRunAt: { type: Date, required: false },
    lastSuccessAt: { type: Date, required: false },
    lastFetchedCount: { type: Number, required: false },
    lastStatus: { type: String, enum: ['idle', 'ok', 'error'], default: 'idle' },
    lastError: { type: String, required: false },
    quota: {
      remaining: { type: Number, required: false },
      resetAt: { type: Date, required: false },
    },
  },
  { timestamps: true },
);

export const Source = mongoose.model<ISource>('Source', SourceSchema);
