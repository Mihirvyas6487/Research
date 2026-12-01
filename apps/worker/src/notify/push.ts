import { PushSubscription } from '@painradar/db';
import webpush from 'web-push';

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  icon?: string;
  timestamp?: number;
}

export interface SendPushDeps {
  sendNotificationFn?: typeof webpush.sendNotification;
}

function configureVapid(): boolean {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:founders@example.com';
  if (!pub || !priv) return false;
  webpush.setVapidDetails(subject, pub, priv);
  return true;
}

export async function sendWebPushToUser(
  userId: string,
  payload: PushPayload,
  deps: SendPushDeps = {},
): Promise<{ sent: number; removed: number }> {
  const sendFn = deps.sendNotificationFn ?? webpush.sendNotification;
  if (!deps.sendNotificationFn && !configureVapid()) {
    return { sent: 0, removed: 0 };
  }

  const subs = await PushSubscription.find({ userId }).lean();
  if (subs.length === 0) return { sent: 0, removed: 0 };

  const compactPayload = JSON.stringify({
    title: payload.title.slice(0, 120),
    body: payload.body.slice(0, 240),
    url: payload.url,
    tag: payload.tag,
    icon: payload.icon ?? '/icon.svg',
    timestamp: payload.timestamp ?? Date.now(),
  });

  let sent = 0;
  let removed = 0;

  for (const sub of subs) {
    try {
      await sendFn(
        {
          endpoint: sub.endpoint,
          keys: sub.keys,
        },
        compactPayload,
      );
      sent += 1;
      await PushSubscription.updateOne(
        { _id: sub._id },
        { $set: { lastSuccessAt: new Date() } },
      );
    } catch (err) {
      const statusCode = (err as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await PushSubscription.deleteOne({ _id: sub._id });
        removed += 1;
      }
    }
  }

  return { sent, removed };
}
