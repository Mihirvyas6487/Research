import mongoose, { Schema } from 'mongoose';

export type PipelineTrigger = 'scheduled' | 'manual';
export type PipelineJobType =
  | 'scheduled_cycle'
  | 'backfill'
  | 'clustering'
  | 'brain_run'
  | 'golden_set';
export type PipelineRunStatus = 'running' | 'completed' | 'failed';

export interface PipelineRunCounts {
  fetchedBySource: Record<string, number>;
  passedFilter: number;
  extracted: number;
  painRecords: number;
  failedExtractions: number;
  clustersCreatedOrChanged: number;
  newlyEligibleClusters: number;
  briefsAnalyzed: number;
  llmCallsUsed: number;
}

export interface IPipelineRun {
  _id: mongoose.Types.ObjectId;
  trigger: PipelineTrigger;
  jobType: PipelineJobType;
  startedAt: Date;
  finishedAt?: Date;
  status: PipelineRunStatus;
  counts: PipelineRunCounts;
  errorMessages: string[];
  createdAt: Date;
  updatedAt: Date;
}

const PipelineRunSchema = new Schema<IPipelineRun>(
  {
    trigger: { type: String, enum: ['scheduled', 'manual'], required: true },
    jobType: {
      type: String,
      enum: ['scheduled_cycle', 'backfill', 'clustering', 'brain_run', 'golden_set'],
      required: true,
    },
    startedAt: { type: Date, required: true, default: () => new Date() },
    finishedAt: { type: Date, required: false },
    status: { type: String, enum: ['running', 'completed', 'failed'], default: 'running' },
    counts: {
      fetchedBySource: { type: Schema.Types.Mixed, default: {} },
      passedFilter: { type: Number, default: 0 },
      extracted: { type: Number, default: 0 },
      painRecords: { type: Number, default: 0 },
      failedExtractions: { type: Number, default: 0 },
      clustersCreatedOrChanged: { type: Number, default: 0 },
      newlyEligibleClusters: { type: Number, default: 0 },
      briefsAnalyzed: { type: Number, default: 0 },
      llmCallsUsed: { type: Number, default: 0 },
    },
    errorMessages: { type: [String], default: [] },
  },
  { timestamps: true, collection: 'pipeline_runs' },
);

PipelineRunSchema.index({ startedAt: -1 });
PipelineRunSchema.index({ trigger: 1, status: 1, startedAt: -1 });

export const PipelineRun = mongoose.model<IPipelineRun>('PipelineRun', PipelineRunSchema);
