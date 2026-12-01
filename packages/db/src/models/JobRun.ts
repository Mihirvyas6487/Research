import mongoose, { Document, Schema } from 'mongoose';

export interface IJobRun extends Document {
  queue: string;
  jobName: string;
  targetId?: mongoose.Types.ObjectId;
  status: 'running' | 'completed' | 'failed';
  startedAt: Date;
  finishedAt?: Date;
  stats: {
    fetched: number;
    newCount: number;
    failed: number;
  };
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const JobRunSchema = new Schema<IJobRun>(
  {
    queue: { type: String, required: true, index: true },
    jobName: { type: String, required: true },
    targetId: { type: Schema.Types.ObjectId, required: false },
    status: { type: String, enum: ['running', 'completed', 'failed'], required: true },
    startedAt: { type: Date, required: true, default: Date.now },
    finishedAt: { type: Date, required: false },
    stats: {
      fetched: { type: Number, default: 0 },
      newCount: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
    },
    error: { type: String, required: false },
  },
  { timestamps: true },
);

export const JobRun = mongoose.model<IJobRun>('JobRun', JobRunSchema);
