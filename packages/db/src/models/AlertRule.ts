import mongoose, { Schema } from 'mongoose';
import type { AlertRuleType } from '@painradar/shared';

export interface IAlertRule {
  userId: mongoose.Types.ObjectId;
  type: AlertRuleType;
  params: Record<string, unknown>;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const AlertRuleSchema = new Schema<IAlertRule>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: {
      type: String,
      enum: [
        'cluster_score_above',
        'cluster_growth',
        'high_pain_paying',
        'saved_search_match',
        'connector_failure',
        'llm_budget_reached',
        'weekly_digest',
      ],
      required: true,
    },
    params: { type: Schema.Types.Mixed, default: {} },
    enabled: { type: Boolean, default: true },
  },
  { timestamps: true },
);

AlertRuleSchema.index({ userId: 1, type: 1 }, { unique: true });

export const AlertRule = mongoose.model<IAlertRule>('AlertRule', AlertRuleSchema);
