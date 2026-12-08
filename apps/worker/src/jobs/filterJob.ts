import { Item, Settings } from '@painradar/db';
import type { Queue } from 'bullmq';
import type { Logger } from 'pino';
import { evaluateSignal } from '../filter/signalFilter.js';

export interface FilterJobPayload {
  itemId: string;
}

export async function processFilterJob(
  payload: FilterJobPayload,
  logger: Logger,
  extractQueue?: Queue,
): Promise<void> {
  const item = await Item.findById(payload.itemId);
  if (!item) {
    logger.warn({ itemId: payload.itemId }, 'Item not found for filtering');
    return;
  }

  const settingsDoc = await Settings.findOne({ singletonKey: 'global' }).lean();
  const result = evaluateSignal(
    {
      source: item.source,
      title: item.title,
      body: item.body,
      topComments: item.topComments,
      score: item.score,
      commentCount: item.commentCount,
      createdAtSource: item.createdAtSource,
      communityLabel: item.communityLabel,
    },
    {
      signalScoreMin: settingsDoc?.thresholds?.signalScoreMin ?? 3.0,
      maxItemAgeDays: settingsDoc?.thresholds?.maxItemAgeDays ?? 30,
      signalPhrases: settingsDoc?.signalPhrases ?? [],
      blocklistedCommunities: settingsDoc?.blocklistedCommunities ?? [],
    },
  );

  item.signalScore = result.signalScore;
  item.signalMatches = result.signalMatches;
  item.status = result.status;
  await item.save();

  if (result.status === 'queued_for_extraction' && extractQueue) {
    await extractQueue.add(
      'extract-item',
      { itemId: String(item._id) },
      { jobId: `extract-${String(item._id)}`, attempts: 2 },
    );
  }

  logger.info(
    {
      itemId: String(item._id),
      status: result.status,
      signalScore: result.signalScore,
      matches: result.signalMatches.length,
    },
    'Filtered item',
  );
}
