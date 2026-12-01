import { AlertRule, Notification, PushSubscription, User } from '@painradar/db';
import {
  AlertRuleTypeSchema,
  MarkNotificationsReadSchema,
  PushSubscriptionInputSchema,
  UpdateNotificationPrefsSchema,
  UpsertAlertRulesSchema,
} from '@painradar/shared';
import { Router, type Router as ExpressRouter } from 'express';
import webpush from 'web-push';
import { getEnv } from '../config/env.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { AppError } from '../utils/errors.js';

export const notificationsRouter: ExpressRouter = Router();
notificationsRouter.use(requireAuth);

export const alertRulesRouter: ExpressRouter = Router();
alertRulesRouter.use(requireAuth);

export const pushRouter: ExpressRouter = Router();
pushRouter.use(requireAuth);

notificationsRouter.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user!.id;
    const [items, unreadCount] = await Promise.all([
      Notification.find({ userId }).sort({ createdAt: -1 }).limit(50).lean(),
      Notification.countDocuments({ userId, readAt: { $exists: false } }),
    ]);

    res.json({
      unreadCount,
      notifications: items.map((n) => ({
        id: String(n._id),
        type: n.type,
        title: n.title,
        body: n.body,
        url: n.url,
        readAt: n.readAt ? n.readAt.toISOString() : null,
        createdAt: n.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post(
  '/read',
  validateBody(MarkNotificationsReadSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const body = req.body as { ids?: string[]; all?: boolean };
      const now = new Date();
      if (body.all) {
        await Notification.updateMany({ userId, readAt: { $exists: false } }, { $set: { readAt: now } });
      } else if (body.ids && body.ids.length > 0) {
        await Notification.updateMany(
          { userId, _id: { $in: body.ids } },
          { $set: { readAt: now } },
        );
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

alertRulesRouter.get('/', async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user!.id;
    const existing = await AlertRule.find({ userId }).lean();
    const byType = new Map(existing.map((r) => [r.type, r]));
    const rules = AlertRuleTypeSchema.options.map((type) => {
      const found = byType.get(type);
      return {
        id: found ? String(found._id) : type,
        type,
        enabled: found ? found.enabled : true,
        params: found?.params ?? {},
      };
    });
    res.json({ rules });
  } catch (err) {
    next(err);
  }
});

alertRulesRouter.put(
  '/',
  validateBody(UpsertAlertRulesSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const { rules } = req.body as {
        rules: Array<{ type: string; enabled: boolean; params: Record<string, unknown> }>;
      };
      for (const r of rules) {
        await AlertRule.updateOne(
          { userId, type: r.type },
          { $set: { enabled: r.enabled, params: r.params } },
          { upsert: true },
        );
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

pushRouter.get('/vapid-key', (_req, res) => {
  const env = getEnv();
  res.json({ publicKey: env.VAPID_PUBLIC_KEY || null });
});

pushRouter.get('/subscriptions', async (req: AuthenticatedRequest, res, next) => {
  try {
    const subs = await PushSubscription.find({ userId: req.user!.id }).lean();
    res.json({
      subscriptions: subs.map((s) => ({
        id: String(s._id),
        endpoint: s.endpoint,
        userAgent: s.userAgent ?? 'Browser',
        lastSuccessAt: s.lastSuccessAt ? s.lastSuccessAt.toISOString() : null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

pushRouter.post(
  '/subscribe',
  validateBody(PushSubscriptionInputSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { endpoint, keys } = req.body as {
        endpoint: string;
        keys: { p256dh: string; auth: string };
      };
      await PushSubscription.updateOne(
        { endpoint },
        {
          $set: {
            userId: req.user!.id,
            endpoint,
            keys,
            userAgent: req.headers['user-agent'],
          },
        },
        { upsert: true },
      );
      await User.updateOne(
        { _id: req.user!.id },
        { $set: { 'notificationPrefs.webPush': true } },
      );
      res.status(201).json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

pushRouter.delete('/subscribe', async (req: AuthenticatedRequest, res, next) => {
  try {
    const endpoint =
      typeof req.body?.endpoint === 'string'
        ? req.body.endpoint
        : typeof req.query.endpoint === 'string'
          ? req.query.endpoint
          : '';
    if (!endpoint) {
      throw new AppError(400, 'MISSING_ENDPOINT', 'Subscription endpoint is required');
    }
    await PushSubscription.deleteOne({ userId: req.user!.id, endpoint });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

pushRouter.post('/test', async (req: AuthenticatedRequest, res, next) => {
  try {
    const env = getEnv();
    if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
      throw new AppError(400, 'VAPID_NOT_CONFIGURED', 'VAPID keys are not configured in .env');
    }
    webpush.setVapidDetails(
      env.VAPID_SUBJECT || 'mailto:founders@example.com',
      env.VAPID_PUBLIC_KEY,
      env.VAPID_PRIVATE_KEY,
    );

    const subs = await PushSubscription.find({ userId: req.user!.id }).lean();
    let sent = 0;
    let removed = 0;
    const payload = JSON.stringify({
      title: 'PainRadar Test Push',
      body: 'Web push notifications are working on this device.',
      url: '/notifications',
      tag: 'test-push',
      icon: '/icon.svg',
      timestamp: Date.now(),
    });

    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload);
        sent += 1;
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) {
          await PushSubscription.deleteOne({ _id: s._id });
          removed += 1;
        }
      }
    }

    res.json({ sent, removed });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.patch(
  '/preferences',
  validateBody(UpdateNotificationPrefsSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as {
        timezone?: string;
        notificationPrefs?: Record<string, unknown>;
        quietHours?: Record<string, unknown>;
      };
      const setOps: Record<string, unknown> = {};
      if (body.timezone) setOps.timezone = body.timezone;
      if (body.notificationPrefs) {
        for (const [k, v] of Object.entries(body.notificationPrefs)) {
          if (v !== undefined) setOps[`notificationPrefs.${k}`] = v;
        }
      }
      if (body.quietHours) {
        for (const [k, v] of Object.entries(body.quietHours)) {
          if (v !== undefined) setOps[`quietHours.${k}`] = v;
        }
      }
      await User.updateOne({ _id: req.user!.id }, { $set: setOps });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);
