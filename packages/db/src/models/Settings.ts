import mongoose, { Document, Schema } from 'mongoose';

export interface ISettings extends Document {
  singletonKey: string;
  thresholds: {
    signalScoreMin: number;
    maxItemAgeDays: number;
    clusterSimilarityMin: number;
    test4MinRecall: number;
    test4MinPrecision: number;
  };
  signalPhrases: string[];
  blocklistedCommunities: string[];
  scoringWeights: {
    distinctItems: number;
    distinctSources: number;
    avgPain: number;
    recency: number;
    willingnessToPay: number;
  };
  budgetCaps: {
    dailyUsdCap: number;
    maxInputChars: number;
    maxOutputTokens: number;
  };
  llmTier: 'free' | 'paid';
  llmModels: {
    extraction: string;
    comparison?: string;
    analysis?: string;
    concepts?: string;
    critic?: string;
    validation?: string;
  };
  promptVersions: {
    extraction: string;
    analysis: string;
  };
  brainEligibility: {
    minDistinctNonBuilderAuthors: number;
    minDistinctItems: number;
    minRecords: number;
  };
  brainNightlyTopK: number;
  brainNightlyEnabled: boolean;
  brainReserveRpd: number;
  filterAuditLastResult?: {
    sampledCount: number;
    extractedCount: number;
    itemsYieldingRecords: number;
    totalRecordsExtracted: number;
    skippedPrivate: number;
    failedCount: number;
    ranAt: string;
  } | null;
  geminiLimits: Record<
    string,
    {
      rpm: number;
      tpm: number;
      rpd: number;
      note?: string;
    }
  >;
  retentionDays: number;
  createdAt: Date;
  updatedAt: Date;
}

const SettingsSchema = new Schema<ISettings>(
  {
    singletonKey: { type: String, required: true, unique: true, default: 'global' },
    thresholds: {
      signalScoreMin: { type: Number, default: 3.0 },
      maxItemAgeDays: { type: Number, default: 30 },
      clusterSimilarityMin: { type: Number, default: 0.78 },
      test4MinRecall: { type: Number, default: 0.6 },
      test4MinPrecision: { type: Number, default: 0.7 },
    },
    signalPhrases: {
      type: [String],
      default: [
        'is there a tool',
        'how do you handle',
        'frustrated with',
        'alternative to',
        'we do this manually',
        'wish there was',
        'anyone know a tool',
        'wasting hours',
      ],
    },
    blocklistedCommunities: { type: [String], default: [] },
    scoringWeights: {
      distinctItems: { type: Number, default: 0.3 },
      distinctSources: { type: Number, default: 0.25 },
      avgPain: { type: Number, default: 0.2 },
      recency: { type: Number, default: 0.1 },
      willingnessToPay: { type: Number, default: 0.15 },
    },
    budgetCaps: {
      dailyUsdCap: { type: Number, default: 2.0 },
      maxInputChars: { type: Number, default: 12000 },
      maxOutputTokens: { type: Number, default: 1200 },
    },
    llmTier: { type: String, enum: ['free', 'paid'], default: 'free' },
    llmModels: {
      extraction: { type: String, default: '' },
      comparison: { type: String, default: '' },
      analysis: { type: String, default: '' },
      concepts: { type: String, default: '' },
      critic: { type: String, default: '' },
      validation: { type: String, default: '' },
    },
    promptVersions: {
      extraction: { type: String, default: 'v2.1' },
      analysis: { type: String, default: 'v2.1' },
    },
    brainEligibility: {
      minDistinctNonBuilderAuthors: { type: Number, default: 3 },
      minDistinctItems: { type: Number, default: 2 },
      minRecords: { type: Number, default: 5 },
    },
    brainNightlyTopK: { type: Number, default: 5 },
    brainNightlyEnabled: { type: Boolean, default: false },
    brainReserveRpd: { type: Number, default: 5 },
    filterAuditLastResult: { type: Schema.Types.Mixed, default: null },
    geminiLimits: {
      type: Schema.Types.Mixed,
      default: {
        default: {
          rpm: 2,
          tpm: 32000,
          rpd: 20,
          note: 'replace from AI Studio',
        },
      },
    },
    retentionDays: { type: Number, default: 180 },
  },
  { timestamps: true },
);

export const Settings = mongoose.model<ISettings>('Settings', SettingsSchema);
