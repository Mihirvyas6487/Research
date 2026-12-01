import mongoose, { Schema } from 'mongoose';

export interface INotification {
  userId: mongoose.Types.ObjectId;
  type: string;
  title: string;
  body: string;
  url: string;
  readAt?: Date;
  payload?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, required: true },
    title: { type: String, required: true },
    body: { type: String, required: true },
    url: { type: String, default: '/' },
    readAt: { type: Date, required: false },
    payload: { type: Schema.Types.Mixed, required: false },
  },
  { timestamps: true },
);

NotificationSchema.index({ userId: 1, createdAt: -1 });

export const Notification = mongoose.model<INotification>('Notification', NotificationSchema);
