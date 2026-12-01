import mongoose, { Document, Schema } from 'mongoose';

export interface IUser extends Document {
  email: string;
  passwordHash: string;
  name: string;
  timezone: string;
  role: 'owner';
  totpSecret?: string;
  notificationPrefs: {
    inApp: boolean;
    webPush: boolean;
    email: boolean;
    maxPushesPerHour: number;
  };
  quietHours: {
    enabled: boolean;
    startHour: number;
    endHour: number;
  };
  failedLoginAttempts: number;
  lockUntil?: Date;
  refreshTokenHash?: string;
  refreshTokenFamily?: string;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    timezone: { type: String, required: true, default: 'UTC' },
    role: { type: String, enum: ['owner'], default: 'owner' },
    totpSecret: { type: String, required: false },
    notificationPrefs: {
      inApp: { type: Boolean, default: true },
      webPush: { type: Boolean, default: false },
      email: { type: Boolean, default: false },
      maxPushesPerHour: { type: Number, default: 5 },
    },
    quietHours: {
      enabled: { type: Boolean, default: false },
      startHour: { type: Number, default: 22 },
      endHour: { type: Number, default: 8 },
    },
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date, required: false },
    refreshTokenHash: { type: String, required: false },
    refreshTokenFamily: { type: String, required: false },
  },
  { timestamps: true },
);

export const User = mongoose.model<IUser>('User', UserSchema);
