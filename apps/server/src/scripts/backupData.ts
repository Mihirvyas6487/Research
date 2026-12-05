import fs from 'node:fs';
import path from 'node:path';
import { connectMongo, disconnectMongo } from '../config/db.js';
import { getEnv } from '../config/env.js';
import { buildFullBackupPayload, formatBackupFilename } from '../services/backupService.js';

async function main() {
  const outArgIdx = process.argv.indexOf('--out');
  const outDir =
    outArgIdx >= 0 && process.argv[outArgIdx + 1]
      ? path.resolve(process.argv[outArgIdx + 1]!)
      : path.resolve(process.cwd(), 'backups');

  fs.mkdirSync(outDir, { recursive: true });
  const filePath = path.join(outDir, formatBackupFilename());

  await connectMongo(getEnv().MONGO_URI);
  try {
    const payload = await buildFullBackupPayload();
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
    console.log(`Backup written to ${filePath}`);
  } finally {
    await disconnectMongo();
  }
}

main().catch((err) => {
  console.error('Backup failed:', err);
  process.exit(1);
});
