import { AlertRule, Notification, User } from '@painradar/db';
import type { AlertRuleType } from '@painradar/shared';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { sendWebPushToUser } from '../notify/push.js';
import { isInQuietHours } from '../notify/rules.js';
import { defaultEmailCoordinator } from '../notify/emailService.js';

export interface NotifyJobPayload {
  type: AlertRuleType;
  title: string;
  body: string;
  url: string;
  tag?: string;
  payload?: Record<string, unknown>;
}

export async function processNotifyJob(
  data: NotifyJobPayload,
  deps: { redis: Redis; logger: Logger },
): Promise<void> {
  const users = await User.find().lean();
  const now = new Date();
  const hourKey = now.toISOString().slice(0, 13);

  for (const user of users) {
    const userId = String(user._id);
    const rule = await AlertRule.findOne({ userId, type: data.type }).lean();
    if (rule && !rule.enabled) {
      continue;
    }

    if (user.notificationPrefs?.inApp !== false) {
      await Notification.create({
        userId: user._id,
        type: data.type,
        title: data.title,
        body: data.body,
        url: data.url,
        payload: data.payload,
      });
    }

    if (!user.notificationPrefs?.webPush) continue;
    if (isInQuietHours(now, user.quietHours, user.timezone)) continue;

    const maxPerHour = user.notificationPrefs?.maxPushesPerHour ?? 5;
    const rateKey = `push:hourly:${userId}:${hourKey}`;
    const count = await deps.redis.incr(rateKey);
    if (count === 1) {
      await deps.redis.expire(rateKey, 3600);
    }
    if (count > maxPerHour) {
      deps.logger.info({ userId, count, maxPerHour }, 'Hourly push cap reached, rolling to digest');
      continue;
    }

    await sendWebPushToUser(userId, {
      title: data.title,
      body: data.body,
      url: data.url,
      tag: data.tag ?? data.type,
    });
  }

  if (data.type === 'connector_failure' || data.type === 'llm_budget_reached') {
    await defaultEmailCoordinator.enqueueEvent({
      eventKey: `problem-alert:${data.type}:${now.toISOString().slice(0, 13)}:${data.title}`,
      eventType: 'problemAlerts',
      title: data.title,
      summaryLines: [data.body],
      linkPath: data.url || '/notifications',
    });
  }
}
