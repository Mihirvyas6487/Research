import {
  Cluster,
  Item,
  KillLog,
  OpportunityBrief,
  PainRecord,
  Settings,
} from '@painradar/db';
import { z } from 'zod';

export const FullBackupPayloadSchema = z.object({
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  data: z.object({
    pain_records: z.array(z.record(z.unknown())),
    clusters: z.array(z.record(z.unknown())),
    opportunity_briefs: z.array(z.record(z.unknown())),
    kill_log: z.array(z.record(z.unknown())),
    settings: z.array(z.record(z.unknown())),
    manual_items: z.array(z.record(z.unknown())),
  }),
});

export type FullBackupPayload = z.infer<typeof FullBackupPayloadSchema>;

export function formatBackupFilename(date = new Date()): string {
  const stamp = date.toISOString().replace(/[:.]/g, '-');
  return `painradar-backup-${stamp}.json`;
}

export async function buildFullBackupPayload(): Promise<FullBackupPayload> {
  const [pain_records, clusters, opportunity_briefs, kill_log, settings, manual_items] =
    await Promise.all([
      PainRecord.find().lean(),
      Cluster.find().lean(),
      OpportunityBrief.find().lean(),
      KillLog.find().lean(),
      Settings.find().lean(),
      Item.find({ source: 'manual' }).lean(),
    ]);

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    data: {
      pain_records: pain_records as unknown as Array<Record<string, unknown>>,
      clusters: clusters as unknown as Array<Record<string, unknown>>,
      opportunity_briefs: opportunity_briefs as unknown as Array<Record<string, unknown>>,
      kill_log: kill_log as unknown as Array<Record<string, unknown>>,
      settings: settings as unknown as Array<Record<string, unknown>>,
      manual_items: manual_items as unknown as Array<Record<string, unknown>>,
    },
  };
}

export interface RestoreSummary {
  pain_records: number;
  clusters: number;
  opportunity_briefs: number;
  kill_log: number;
  settings: number;
  manual_items: number;
}

async function upsertCollection(
  model: {
    updateOne: (
      filter: Record<string, unknown>,
      update: Record<string, unknown>,
      options: { upsert: boolean },
    ) => Promise<unknown>;
  },
  docs: Array<Record<string, unknown>>,
  keyField = '_id',
): Promise<number> {
  let count = 0;
  for (const doc of docs) {
    const key = doc[keyField] ?? doc._id;
    if (!key) continue;
    const filter = doc[keyField] ? { [keyField]: doc[keyField] } : { _id: doc._id };
    const rest = { ...doc };
    delete rest._id;
    const setPayload = doc._id && keyField === '_id' ? doc : rest;
    await model.updateOne(filter, { $set: setPayload }, { upsert: true });
    count += 1;
  }
  return count;
}

export async function restoreFullBackupPayload(input: unknown): Promise<RestoreSummary> {
  const parsed = FullBackupPayloadSchema.parse(input);
  const { data } = parsed;

  const [pain_records, clusters, opportunity_briefs, kill_log, settings, manual_items] =
    await Promise.all([
      upsertCollection(PainRecord, data.pain_records),
      upsertCollection(Cluster, data.clusters),
      upsertCollection(OpportunityBrief, data.opportunity_briefs),
      upsertCollection(KillLog, data.kill_log),
      upsertCollection(Settings, data.settings, 'key'),
      upsertCollection(Item, data.manual_items),
    ]);

  return {
    pain_records,
    clusters,
    opportunity_briefs,
    kill_log,
    settings,
    manual_items,
  };
}
