import mongoose, { Document, Schema } from 'mongoose';
import {
  DEFAULT_ALLOWED_PROBLEM_SCOPES,
  DEFAULT_CONSTRAINT_PROFILE,
  type ConstraintProfile,
  type ProblemScope,
} from '@painradar/shared';

export interface ISettings extends Document {
  singletonKey: string;
  thresholds: {
    signalScoreMin: number;
    maxItemAgeDays: number;
    clusterSimilarityMin: number;
    conceptOverlapMax: number;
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
    evidencePlan?: string;
  };
  promptVersions: {
    extraction: string;
    analysis: string;
    concepts: string;
    critic: string;
    validation: string;
    evidencePlan: string;
  };
  constraintProfile: ConstraintProfile;
  brainTemperatures: {
    concepts: number;
    critic: number;
    validationPlan: number;
    evidencePlan: number;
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
  emailNotifications: {
    recipientEmail: string;
    dailyCap: number;
    bundleWindowMinutes: number;
    longJobThresholdSeconds: number;
    failedExtractionAlertThreshold: number;
    events: {
      pipelineRunFinished: boolean;
      clusterEligible: boolean;
      briefReady: boolean;
      longManualJobFinished: boolean;
      problemAlerts: boolean;
      weeklySummary: boolean;
    };
  };
  scopeFiltering: {
    enabled: boolean;
    allowedScopes: ProblemScope[];
    includeUntagged: boolean;
  };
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
      conceptOverlapMax: { type: Number, default: 0.4 },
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
      evidencePlan: { type: String, default: '' },
    },
    promptVersions: {
      extraction: { type: String, default: 'v2.2' },
      analysis: { type: String, default: 'v2.2' },
      concepts: { type: String, default: 'v2' },
      critic: { type: String, default: 'v2.1' },
      validation: { type: String, default: 'v2' },
      evidencePlan: { type: String, default: 'v2' },
    },
    constraintProfile: {
      team: { type: String, default: DEFAULT_CONSTRAINT_PROFILE.team },
      stack: { type: String, default: DEFAULT_CONSTRAINT_PROFILE.stack },
      funding: { type: String, default: DEFAULT_CONSTRAINT_PROFILE.funding },
      timeline: { type: String, default: DEFAULT_CONSTRAINT_PROFILE.timeline },
      locationAndMarket: { type: String, default: DEFAULT_CONSTRAINT_PROFILE.locationAndMarket },
      distribution: { type: String, default: DEFAULT_CONSTRAINT_PROFILE.distribution },
      restrictions: { type: String, default: DEFAULT_CONSTRAINT_PROFILE.restrictions },
      skills: { type: String, default: '' },
      advantages: { type: String, default: '' },
      avoidDomains: { type: String, default: '' },
    },
    brainTemperatures: {
      concepts: { type: Number, default: 0.8 },
      critic: { type: Number, default: 0.1 },
      validationPlan: { type: Number, default: 0.4 },
      evidencePlan: { type: Number, default: 0.3 },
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
    emailNotifications: {
      recipientEmail: { type: String, default: '' },
      dailyCap: { type: Number, default: 10 },
      bundleWindowMinutes: { type: Number, default: 15 },
      longJobThresholdSeconds: { type: Number, default: 120 },
      failedExtractionAlertThreshold: { type: Number, default: 5 },
      events: {
        pipelineRunFinished: { type: Boolean, default: true },
        clusterEligible: { type: Boolean, default: true },
        briefReady: { type: Boolean, default: true },
        longManualJobFinished: { type: Boolean, default: true },
        problemAlerts: { type: Boolean, default: true },
        weeklySummary: { type: Boolean, default: true },
      },
    },
    scopeFiltering: {
      enabled: { type: Boolean, default: true },
      allowedScopes: { type: [String], default: DEFAULT_ALLOWED_PROBLEM_SCOPES },
      includeUntagged: { type: Boolean, default: true },
    },
    retentionDays: { type: Number, default: 180 },
  },
  { timestamps: true },
);

export const Settings = mongoose.model<ISettings>('Settings', SettingsSchema);
