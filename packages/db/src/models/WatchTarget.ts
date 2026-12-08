import mongoose, { Document, Schema } from 'mongoose';
import {
  SourceNameSchema,
  WatchTargetTypeSchema,
  type SourceName,
  type WatchTargetType,
} from '@painradar/shared';

export interface IWatchTarget extends Document {
  sourceName: SourceName;
  type: WatchTargetType;
  value: string;
  enabled: boolean;
  frequencyMinutes: number;
  lastRunAt?: Date;
  lastError?: string;
  createdAt: Date;
  updatedAt: Date;
}

const WatchTargetSchema = new Schema<IWatchTarget>(
  {
    sourceName: {
      type: String,
      enum: [...SourceNameSchema.options],
      required: true,
    },
    type: {
      type: String,
      enum: [...WatchTargetTypeSchema.options],
      required: true,
    },
    value: { type: String, required: true, trim: true },
    enabled: { type: Boolean, default: true },
    frequencyMinutes: { type: Number, default: 360, min: 60 },
    lastRunAt: { type: Date, required: false },
    lastError: { type: String, required: false },
  },
  { timestamps: true },
);

WatchTargetSchema.index({ sourceName: 1, value: 1 }, { unique: true });

export const WatchTarget = mongoose.model<IWatchTarget>('WatchTarget', WatchTargetSchema);
