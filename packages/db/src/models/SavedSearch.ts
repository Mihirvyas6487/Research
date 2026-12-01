import mongoose, { Schema } from 'mongoose';

export interface ISavedSearch {
  userId: mongoose.Types.ObjectId;
  name: string;
  query: string;
  filters: Record<string, unknown>;
  notify: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const SavedSearchSchema = new Schema<ISavedSearch>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    query: { type: String, default: '' },
    filters: { type: Schema.Types.Mixed, default: {} },
    notify: { type: Boolean, default: false },
  },
  { timestamps: true },
);

export const SavedSearch = mongoose.model<ISavedSearch>('SavedSearch', SavedSearchSchema);
