import { Item, JobRun, Source, WatchTarget } from '@painradar/db';
import type { Queue } from 'bullmq';
import type { Logger } from 'pino';
import type { Connector } from '../connectors/types.js';

export interface FetchJobPayload {
  targetId: string;
}

export async function processFetchJob(
  payload: FetchJobPayload,
  deps: {
    connectors: Map<string, Connector>;
    filterQueue: Queue;
    logger: Logger;
  },
): Promise<{ fetched: number; newCount: number }> {
  const target = await WatchTarget.findById(payload.targetId);
  if (!target) {
    deps.logger.warn({ targetId: payload.targetId }, 'WatchTarget not found, skipping fetch');
    return { fetched: 0, newCount: 0 };
  }

  const connector = deps.connectors.get(target.sourceName);
  if (!connector) {
    deps.logger.warn({ source: target.sourceName }, 'No connector registered for source');
    return { fetched: 0, newCount: 0 };
  }

  const enabled = await connector.isEnabled();
  if (!enabled) {
    deps.logger.info({ source: target.sourceName }, 'Source disabled, skipping fetch job');
    return { fetched: 0, newCount: 0 };
  }

  const jobRun = await JobRun.create({
    queue: 'fetch',
    jobName: `fetch:${target.sourceName}:${target.value}`,
    targetId: target._id,
    status: 'running',
    startedAt: new Date(),
  });

  try {
    const items = await connector.fetch(
      {
        id: String(target._id),
        sourceName: target.sourceName,
        type: target.type,
        value: target.value,
      },
      target.lastRunAt,
    );

    let newCount = 0;
    for (const item of items) {
      const existing = await Item.findOne({
        source: item.source,
        externalId: item.externalId,
      });

      if (!existing) {
        const created = await Item.create({
          ...item,
          status: 'new',
        });
        newCount += 1;
        await deps.filterQueue.add(
          'filter-item',
          { itemId: String(created._id) },
          { jobId: `filter-${String(created._id)}` },
        );
      } else {
        existing.score = item.score;
        existing.commentCount = item.commentCount;
        existing.topComments = item.topComments;
        existing.authorHandle = item.authorHandle ?? existing.authorHandle;
        existing.fetchedAt = item.fetchedAt;
        await existing.save();
      }
    }

    const now = new Date();
    target.lastRunAt = now;
    target.lastError = undefined;
    await target.save();

    await Source.updateOne(
      { name: target.sourceName },
      {
        $set: {
          lastRunAt: now,
          lastSuccessAt: now,
          lastFetchedCount: items.length,
          lastStatus: 'ok',
        },
        $unset: { lastError: 1 },
      },
    );

    jobRun.status = 'completed';
    jobRun.finishedAt = now;
    jobRun.stats = { fetched: items.length, newCount, failed: 0 };
    await jobRun.save();

    deps.logger.info(
      { targetId: String(target._id), fetched: items.length, newCount },
      'Fetch job completed',
    );
    return { fetched: items.length, newCount };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    target.lastError = message;
    await target.save();

    await Source.updateOne(
      { name: target.sourceName },
      { $set: { lastRunAt: new Date(), lastStatus: 'error', lastError: message } },
    );

    jobRun.status = 'failed';
    jobRun.finishedAt = new Date();
    jobRun.error = message;
    await jobRun.save();

    throw err;
  }
}
