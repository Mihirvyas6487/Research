import { Item, Settings } from '@painradar/db';
import type { Logger } from 'pino';

export async function processRetentionJob(
  logger: Logger,
  now: Date = new Date(),
): Promise<{ deletedCount: number; retentionDays: number }> {
  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const retentionDays = settings?.retentionDays ?? 180;
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

  // FR-RET-1: Delete raw Items older than retentionDays; PainPoints and ProblemLogEntries remain untouched
  const res = await Item.deleteMany({ createdAt: { $lt: cutoff } });
  const deletedCount = res.deletedCount ?? 0;

  logger.info({ retentionDays, cutoff: cutoff.toISOString(), deletedCount }, 'Retention job completed');
  return { deletedCount, retentionDays };
}
