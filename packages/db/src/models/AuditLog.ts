import mongoose, { Document, Schema } from 'mongoose';

export interface IAuditLog extends Document {
  event: string;
  userId?: mongoose.Types.ObjectId;
  email?: string;
  ip?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    event: { type: String, required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: false },
    email: { type: String, required: false },
    ip: { type: String, required: false },
    userAgent: { type: String, required: false },
    metadata: { type: Schema.Types.Mixed, required: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const AuditLog = mongoose.model<IAuditLog>('AuditLog', AuditLogSchema);
