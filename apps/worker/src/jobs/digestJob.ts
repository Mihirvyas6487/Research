import { Cluster, Item, Notification, PainPoint, ProblemLogEntry, User } from '@painradar/db';
import type { Logger } from 'pino';
import { sendWebPushToUser } from '../notify/push.js';

export async function processDigestJob(logger: Logger): Promise<void> {
  const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [itemsCount, painCount, logCount, topClusters, users] = await Promise.all([
    Item.countDocuments({ createdAt: { $gte: since7d } }),
    PainPoint.countDocuments({ createdAt: { $gte: since7d } }),
    ProblemLogEntry.countDocuments({ createdAt: { $gte: since7d } }),
    Cluster.find().sort({ score: -1 }).limit(10).lean(),
    User.find().lean(),
  ]);

  const topTitle = topClusters[0]?.title ?? 'No clusters yet';
  const title = 'PainRadar Weekly Digest';
  const body = `${itemsCount} items, ${painCount} pain points, ${logCount} new log entries. Top cluster: ${topTitle}`;

  for (const user of users) {
    await Notification.create({
      userId: user._id,
      type: 'weekly_digest',
      title,
      body,
      url: '/clusters',
      payload: {
        itemsCount,
        painCount,
        logCount,
        topClusters: topClusters.map((c) => ({ id: String(c._id), title: c.title, score: c.score })),
      },
    });

    if (user.notificationPrefs?.webPush) {
      await sendWebPushToUser(String(user._id), {
        title,
        body,
        url: '/clusters',
        tag: 'weekly_digest',
      });
    }
  }

  logger.info({ itemsCount, painCount, logCount }, 'Weekly digest generated');
}
