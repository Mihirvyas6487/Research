import {
  Cluster,
  Item,
  Notification,
  OpportunityBrief,
  PainPoint,
  ProblemLogEntry,
  User,
} from '@painradar/db';
import type { Logger } from 'pino';
import { defaultEmailCoordinator } from '../notify/emailService.js';
import { sendWebPushToUser } from '../notify/push.js';

export async function processDigestJob(logger: Logger): Promise<void> {
  const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [itemsCount, painCount, logCount, topClusters, briefsAwaitingReview, fieldNotesCount, users] =
    await Promise.all([
      Item.countDocuments({ createdAt: { $gte: since7d } }),
      PainPoint.countDocuments({ createdAt: { $gte: since7d } }),
      ProblemLogEntry.countDocuments({ createdAt: { $gte: since7d } }),
      Cluster.find().sort({ score: -1 }).limit(10).lean(),
      OpportunityBrief.countDocuments({
        isDryRun: { $ne: true },
        status: { $in: ['hold', 'awaiting_concepts', 'ready'] },
      }),
      OpportunityBrief.countDocuments({
        'fieldEvidenceNotes.0': { $exists: true },
        updatedAt: { $gte: since7d },
      }),
      User.find().lean(),
    ]);

  const topTitle = topClusters[0]?.title ?? 'No clusters yet';
  const title = 'PainRadar Weekly Summary';
  const body = `${briefsAwaitingReview} briefs awaiting review, ${fieldNotesCount} briefs with recent field notes, ${itemsCount} items, ${painCount} pain points. Top cluster: ${topTitle}`;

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

  const weekKey = new Date().toISOString().slice(0, 10);
  await defaultEmailCoordinator.enqueueEvent(
    {
      eventKey: `weekly-summary:${weekKey}`,
      eventType: 'weeklySummary',
      title: 'Weekly Summary (Sunday)',
      summaryLines: [
        `Briefs awaiting review: ${briefsAwaitingReview}`,
        `Briefs with field evidence notes (7d): ${fieldNotesCount}`,
        `Top clusters: ${topClusters
          .slice(0, 3)
          .map((c) => `${c.title} (${c.score.toFixed(1)})`)
          .join('; ') || 'None'}`,
      ],
      linkPath: '/brain',
    },
    { flushImmediately: true },
  );

  logger.info({ itemsCount, painCount, logCount }, 'Weekly digest generated');
}
