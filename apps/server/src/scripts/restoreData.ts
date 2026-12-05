import fs from 'node:fs';
import path from 'node:path';
import { connectMongo, disconnectMongo } from '../config/db.js';
import { getEnv } from '../config/env.js';
import { restoreFullBackupPayload } from '../services/backupService.js';

async function main() {
  const fileArg = process.argv[2];
  if (!fileArg) {
    console.error('Usage: tsx src/scripts/restoreData.ts <path-to-backup.json>');
    process.exit(1);
  }
  const filePath = path.resolve(fileArg);
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;

  await connectMongo(getEnv().MONGO_URI);
  try {
    const summary = await restoreFullBackupPayload(raw);
    console.log('Restore completed:', JSON.stringify(summary));
  } finally {
    await disconnectMongo();
  }
}

main().catch((err) => {
  console.error('Restore failed:', err);
  process.exit(1);
});
