import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { Item, PainPoint, PainRecord } from '@painradar/db';
import { verifyEvidenceQuote } from '@painradar/worker';

dotenv.config({ path: '../../.env' });
dotenv.config();

export async function migratePainRecords(): Promise<{
  skipped: boolean;
  migrated: number;
  alreadyMigrated: number;
}> {
  const legacyCount = await PainPoint.countDocuments();
  if (legacyCount === 0) {
    console.log('PainPoint count is 0; skipping migratePainRecords.');
    return { skipped: true, migrated: 0, alreadyMigrated: 0 };
  }

  const points = await PainPoint.find().lean();
  let migrated = 0;
  let alreadyMigrated = 0;

  for (const pp of points) {
    const existing = await PainRecord.findOne({
      itemId: pp.itemId,
      legacy: true,
      painStatement: pp.problem,
      verbatimQuote: pp.evidenceQuote,
    }).lean();

    if (existing) {
      alreadyMigrated += 1;
      continue;
    }

    const item = await Item.findById(pp.itemId).lean();
    const quoteVerified = item
      ? verifyEvidenceQuote(pp.evidenceQuote, {
          title: item.title,
          body: item.body,
          topComments: item.topComments ?? [],
        })
      : false;

    await PainRecord.create({
      itemId: pp.itemId,
      clusterId: pp.clusterId ?? null,
      authorLabel: 'unknown',
      authorHandle: null,
      authorKey: `${String(pp.itemId)}:unknown`,
      postType: null,
      evidenceVoice: null,
      painStatement: pp.problem,
      verbatimQuote: pp.evidenceQuote,
      quoteVerified,
      whoHasIt: pp.who,
      currentWorkaround: pp.workaround ?? null,
      tools: pp.toolsMentioned ?? [],
      solutionStatus: null,
      solvedBy: null,
      paySignal: null,
      payEvidence: null,
      frequencySignal: null,
      painIntensity: pp.painLevel,
      confidence: pp.confidence,
      reason: null,
      generation: 1,
      isLatest: true,
      legacy: true,
      promptVersion: pp.promptVersion || 'v1',
      model: pp.model || 'legacy',
    });
    migrated += 1;
  }

  console.log(
    `migratePainRecords complete: migrated=${migrated}, alreadyMigrated=${alreadyMigrated}`,
  );
  return { skipped: false, migrated, alreadyMigrated };
}

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].endsWith('migratePainRecords.ts');

if (isDirectRun) {
  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) {
    console.error('MONGO_URI is required');
    process.exit(1);
  }
  mongoose
    .connect(mongoUri)
    .then(async () => {
      await migratePainRecords();
      await mongoose.disconnect();
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}
