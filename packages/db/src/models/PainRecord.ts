import mongoose, { Schema } from 'mongoose';
import type {
  ConfidenceLevel,
  EvidenceVoice,
  FrequencySignal,
  PaySignalV2,
  PostType,
  ProblemScope,
  SolutionStatus,
} from '@painradar/shared';

export interface IPainRecord {
  itemId: mongoose.Types.ObjectId;
  clusterId?: mongoose.Types.ObjectId | null;
  authorLabel: string;
  authorHandle: string | null;
  authorKey: string;
  postType: PostType | null;
  evidenceVoice: EvidenceVoice | null;
  painStatement: string;
  verbatimQuote: string;
  verbatimQuoteFull: string | null;
  quoteVerified: boolean;
  quoteTrimmed: boolean;
  quoteFragmented: boolean;
  payDowngraded: boolean;
  whoHasIt: string | null;
  affectedPopulation: string | null;
  problemScope: ProblemScope | null;
  currentWorkaround: string | null;
  tools: string[];
  solutionStatus: SolutionStatus | null;
  solvedBy: string | null;
  solvedByIsAnnouncedProduct: boolean;
  paySignal: PaySignalV2 | null;
  payEvidence: string | null;
  frequencySignal: FrequencySignal | null;
  painIntensity: number;
  confidence: ConfidenceLevel | string;
  reason: string | null;
  generation: number;
  isLatest: boolean;
  legacy: boolean;
  mergedFrom: mongoose.Types.ObjectId[];
  notRelevant: boolean;
  manualClusterId?: mongoose.Types.ObjectId | null;
  promptVersion: string;
  model: string;
  createdAt: Date;
  updatedAt: Date;
}

const PainRecordSchema = new Schema<IPainRecord>(
  {
    itemId: { type: Schema.Types.ObjectId, ref: 'Item', required: true, index: true },
    clusterId: { type: Schema.Types.ObjectId, ref: 'Cluster', default: null, index: true },
    authorLabel: { type: String, required: true },
    authorHandle: { type: String, default: null },
    authorKey: { type: String, required: true, index: true },
    postType: {
      type: String,
      enum: ['complaint', 'question', 'builder_announcement', 'advice_thread', 'other', null],
      default: null,
    },
    evidenceVoice: {
      type: String,
      enum: ['first_hand_experience', 'commenter_experience', 'builder_pitch', 'speculation', null],
      default: null,
    },
    painStatement: { type: String, required: true },
    verbatimQuote: { type: String, required: true },
    verbatimQuoteFull: { type: String, default: null },
    quoteVerified: { type: Boolean, required: true, default: false, index: true },
    quoteTrimmed: { type: Boolean, required: true, default: false },
    quoteFragmented: { type: Boolean, required: true, default: false },
    payDowngraded: { type: Boolean, required: true, default: false },
    whoHasIt: { type: String, default: null },
    affectedPopulation: { type: String, default: null },
    problemScope: {
      type: String,
      enum: ['mass_human', 'smb_or_professional', 'niche_tech_dev', 'product_feedback', null],
      default: null,
      index: true,
    },
    currentWorkaround: { type: String, default: null },
    tools: { type: [String], default: [] },
    solutionStatus: {
      type: String,
      enum: ['unsolved', 'partially_solved', 'solved_by_existing_product', null],
      default: null,
    },
    solvedBy: { type: String, default: null },
    solvedByIsAnnouncedProduct: { type: Boolean, required: true, default: false },
    paySignal: {
      type: String,
      enum: ['pays_to_solve_this', 'pays_for_category_only', 'builder_claim_only', 'none', null],
      default: null,
    },
    payEvidence: { type: String, default: null },
    frequencySignal: {
      type: String,
      enum: ['daily', 'weekly', 'occasional', 'unclear', null],
      default: null,
    },
    painIntensity: { type: Number, required: true, min: 1, max: 5 },
    confidence: { type: String, required: true },
    reason: { type: String, default: null },
    generation: { type: Number, required: true, default: 1, index: true },
    isLatest: { type: Boolean, required: true, default: true, index: true },
    legacy: { type: Boolean, required: true, default: false, index: true },
    mergedFrom: { type: [Schema.Types.ObjectId], default: [] },
    notRelevant: { type: Boolean, required: true, default: false, index: true },
    manualClusterId: { type: Schema.Types.ObjectId, ref: 'Cluster', default: null },
    promptVersion: { type: String, required: true },
    model: { type: String, required: true },
  },
  {
    collection: 'pain_records',
    timestamps: true,
  },
);

PainRecordSchema.index({ itemId: 1, generation: -1 });
PainRecordSchema.index({ isLatest: 1, quoteVerified: 1, legacy: 1, clusterId: 1 });
PainRecordSchema.index({ painStatement: 'text', verbatimQuote: 'text', whoHasIt: 'text' });

export const PainRecord = mongoose.model<IPainRecord>('PainRecord', PainRecordSchema);
