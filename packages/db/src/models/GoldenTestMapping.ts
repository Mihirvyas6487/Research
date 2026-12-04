import mongoose, { Schema } from 'mongoose';

export interface IGoldenTestMapping {
  caseId: string;
  name: string;
  description: string;
  matchExternalId?: string | null;
  matchUrl?: string | null;
  matchTitleSubstring?: string | null;
  itemId?: mongoose.Types.ObjectId | null;
  expectedPostType: string[];
  expectedEvidenceVoice: string[];
  expectedPaySignal: string[];
  expectedMinRecords: number;
  expectedMaxRecords: number;
  expectedQuoteVerified: boolean;
  notes: string;
  createdAt: Date;
  updatedAt: Date;
}

const GoldenTestMappingSchema = new Schema<IGoldenTestMapping>(
  {
    caseId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    description: { type: String, required: true },
    matchExternalId: { type: String, default: null },
    matchUrl: { type: String, default: null },
    matchTitleSubstring: { type: String, default: null },
    itemId: { type: Schema.Types.ObjectId, ref: 'Item', default: null },
    expectedPostType: { type: [String], default: [] },
    expectedEvidenceVoice: { type: [String], default: [] },
    expectedPaySignal: { type: [String], default: [] },
    expectedMinRecords: { type: Number, required: true, default: 0 },
    expectedMaxRecords: { type: Number, required: true, default: 10 },
    expectedQuoteVerified: { type: Boolean, required: true, default: true },
    notes: { type: String, default: '' },
  },
  {
    collection: 'golden_test_mappings',
    timestamps: true,
  },
);

export const GoldenTestMapping = mongoose.model<IGoldenTestMapping>(
  'GoldenTestMapping',
  GoldenTestMappingSchema,
);
