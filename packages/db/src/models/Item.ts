import mongoose, { Document, Schema } from 'mongoose';
import { SourceNameSchema, type ItemStatus, type SourceName, type TopComment } from '@painradar/shared';

export interface IItem extends Document {
  source: SourceName;
  externalId: string;
  url: string;
  title: string;
  body: string;
  authorHandle?: string | null;
  isPrivate: boolean;
  topComments: TopComment[];
  score: number;
  commentCount: number;
  createdAtSource: Date;
  fetchedAt: Date;
  communityLabel: string;
  contentHash: string;
  license?: string;
  status: ItemStatus;
  signalScore: number;
  signalMatches: string[];
  extractionVersion?: string;
  extractionError?: string;
  extractionStatus?: 'done_with_records' | 'done_empty' | 'failed_retryable' | 'failed_permanent' | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  attempts: number;
  lastAttemptAt?: Date | null;
  firstFailedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const TopCommentSubSchema = new Schema<TopComment>(
  {
    text: { type: String, required: true },
    score: { type: Number, default: 0 },
    authorHandle: { type: String, default: null },
  },
  { _id: false },
);

const ItemSchema = new Schema<IItem>(
  {
    source: {
      type: String,
      enum: [...SourceNameSchema.options],
      required: true,
    },
    externalId: { type: String, required: true },
    url: { type: String, required: true },
    title: { type: String, default: '' },
    body: { type: String, default: '' },
    authorHandle: { type: String, default: null },
    isPrivate: { type: Boolean, default: false, index: true },
    topComments: { type: [TopCommentSubSchema], default: [] },
    score: { type: Number, default: 0 },
    commentCount: { type: Number, default: 0 },
    createdAtSource: { type: Date, required: true },
    fetchedAt: { type: Date, required: true, default: Date.now },
    communityLabel: { type: String, default: '' },
    contentHash: { type: String, required: true, index: true },
    license: { type: String, required: false },
    status: {
      type: String,
      enum: ['new', 'filtered_out', 'queued_for_extraction', 'extracted', 'extraction_failed'],
      default: 'new',
    },
    signalScore: { type: Number, default: 0 },
    signalMatches: { type: [String], default: [] },
    extractionVersion: { type: String, required: false },
    extractionError: { type: String, required: false },
    extractionStatus: {
      type: String,
      enum: ['done_with_records', 'done_empty', 'failed_retryable', 'failed_permanent', null],
      default: null,
      index: true,
    },
    errorCode: { type: String, default: null },
    errorMessage: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    lastAttemptAt: { type: Date, default: null },
    firstFailedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

ItemSchema.index({ source: 1, externalId: 1 }, { unique: true });
ItemSchema.index({ status: 1, createdAt: -1 });
ItemSchema.index({ title: 'text', body: 'text' });

export const Item = mongoose.model<IItem>('Item', ItemSchema);
