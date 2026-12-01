import { Source, WatchTarget } from '@painradar/db';
import type { Queue } from 'bullmq';
import type { Logger } from 'pino';

export async function enqueueDueTargets(fetchQueue: Queue, logger: Logger): Promise<number> {
  const enabledSources = await Source.find({ enabled: true }).lean();
  const enabledNames = new Set(enabledSources.map((s) => s.name));
  if (enabledNames.size === 0) return 0;

  const targets = await WatchTarget.find({
    enabled: true,
    sourceName: { $in: Array.from(enabledNames) },
  }).lean();

  const now = Date.now();
  let enqueued = 0;

  for (const target of targets) {
    const intervalMs = Math.max(60, target.frequencyMinutes) * 60 * 1000;
    const lastRunMs = target.lastRunAt ? new Date(target.lastRunAt).getTime() : 0;
    if (!lastRunMs || now - lastRunMs >= intervalMs) {
      const targetId = String(target._id);
      await fetchQueue.add(
        'fetch-target',
        { targetId },
        {
          jobId: `fetch-${targetId}-${Math.floor(now / (5 * 60 * 1000))}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
        },
      );
      enqueued += 1;
    }
  }

  if (enqueued > 0) {
    logger.info({ enqueued }, 'Scheduled due fetch targets');
  }
  return enqueued;
}
