import { z } from 'zod';

export const AlertRuleTypeSchema = z.enum([
  'cluster_score_above',
  'cluster_growth',
  'high_pain_paying',
  'saved_search_match',
  'connector_failure',
  'llm_budget_reached',
  'weekly_digest',
]);
export type AlertRuleType = z.infer<typeof AlertRuleTypeSchema>;

export const AlertRuleInputSchema = z.object({
  type: AlertRuleTypeSchema,
  enabled: z.boolean(),
  params: z.record(z.unknown()).default({}),
});

export const UpsertAlertRulesSchema = z.object({
  rules: z.array(AlertRuleInputSchema),
});

export const PushSubscriptionInputSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

export const MarkNotificationsReadSchema = z.object({
  ids: z.array(z.string()).optional(),
  all: z.boolean().optional(),
});

export const UpdateNotificationPrefsSchema = z.object({
  timezone: z.string().trim().min(1).optional(),
  notificationPrefs: z
    .object({
      inApp: z.boolean().optional(),
      webPush: z.boolean().optional(),
      email: z.boolean().optional(),
      maxPushesPerHour: z.coerce.number().int().min(1).max(60).optional(),
    })
    .optional(),
  quietHours: z
    .object({
      enabled: z.boolean().optional(),
      startHour: z.coerce.number().int().min(0).max(23).optional(),
      endHour: z.coerce.number().int().min(0).max(23).optional(),
    })
    .optional(),
});

export interface NotificationDto {
  id: string;
  type: string;
  title: string;
  body: string;
  url: string;
  readAt: string | null;
  createdAt: string;
}

export interface AlertRuleDto {
  id: string;
  type: AlertRuleType;
  enabled: boolean;
  params: Record<string, unknown>;
}
