import mongoose, { Document, Schema } from 'mongoose';

export type NotificationLogStatus =
  | 'sent'
  | 'failed'
  | 'suppressed_cap'
  | 'suppressed_quiet_hours'
  | 'bundled';

export interface INotificationLog extends Document {
  eventKey: string;
  eventType: string;
  channel: 'email' | 'push' | 'in_app';
  status: NotificationLogStatus;
  recipient?: string;
  subject?: string;
  error?: string;
  sentAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationLogSchema = new Schema<INotificationLog>(
  {
    eventKey: { type: String, required: true, unique: true, trim: true },
    eventType: { type: String, required: true, trim: true },
    channel: { type: String, enum: ['email', 'push', 'in_app'], required: true, default: 'email' },
    status: {
      type: String,
      enum: ['sent', 'failed', 'suppressed_cap', 'suppressed_quiet_hours', 'bundled'],
      required: true,
    },
    recipient: { type: String, required: false },
    subject: { type: String, required: false },
    error: { type: String, required: false },
    sentAt: { type: Date, required: true, default: () => new Date() },
  },
  { timestamps: true, collection: 'notification_logs' },
);

NotificationLogSchema.index({ channel: 1, status: 1, sentAt: -1 });

export const NotificationLog = mongoose.model<INotificationLog>(
  'NotificationLog',
  NotificationLogSchema,
);
