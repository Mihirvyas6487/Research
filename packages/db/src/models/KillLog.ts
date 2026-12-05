import mongoose, { Schema } from 'mongoose';
import type { KillLogOrigin } from '@painradar/shared';

export interface IKillLog {
  briefId: mongoose.Types.ObjectId;
  clusterId: mongoose.Types.ObjectId;
  conceptOneLiner: string;
  reason: string;
  tags: string[];
  origin: KillLogOrigin;
  superseded: boolean;
  supersededAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const KillLogSchema = new Schema<IKillLog>(
  {
    briefId: { type: Schema.Types.ObjectId, ref: 'OpportunityBrief', required: true, index: true },
    clusterId: { type: Schema.Types.ObjectId, ref: 'Cluster', required: true, index: true },
    conceptOneLiner: { type: String, required: true },
    reason: { type: String, required: true },
    tags: { type: [String], default: [] },
    origin: {
      type: String,
      enum: ['human_kill', 'auto_drop'],
      required: true,
      default: 'human_kill',
      index: true,
    },
    superseded: { type: Boolean, required: true, default: false, index: true },
    supersededAt: { type: Date, default: null },
  },
  {
    collection: 'kill_log',
    timestamps: true,
  },
);

export const KillLog = mongoose.model<IKillLog>('KillLog', KillLogSchema);
