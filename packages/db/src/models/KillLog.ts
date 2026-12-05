import mongoose, { Schema } from 'mongoose';

export interface IKillLog {
  briefId: mongoose.Types.ObjectId;
  clusterId: mongoose.Types.ObjectId;
  conceptOneLiner: string;
  reason: string;
  tags: string[];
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
  },
  {
    collection: 'kill_log',
    timestamps: true,
  },
);

export const KillLog = mongoose.model<IKillLog>('KillLog', KillLogSchema);
