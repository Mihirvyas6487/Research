import fs from 'node:fs';
import path from 'node:path';
import { connectMongo, disconnectMongo } from '../config/db.js';
import { getEnv } from '../config/env.js';
import { closeRedis, getRedis } from '../config/redis.js';
import { buildFullBackupPayload, formatBackupFilename } from '../services/backupService.js';
import { resetPipelineData } from '../services/resetService.js';

async function main() {
  const skipBackup = process.argv.includes('--skip-backup');
  const env = getEnv();

  await connectMongo(env.MONGO_URI);
  const redis = getRedis(env.REDIS_URL);

  try {
    if (!skipBackup) {
      const backupsDir = path.resolve(process.cwd(), 'backups');
      fs.mkdirSync(backupsDir, { recursive: true });
      const backupPath = path.join(backupsDir, formatBackupFilename());
      const payload = await buildFullBackupPayload();
      fs.writeFileSync(backupPath, JSON.stringify(payload, null, 2), 'utf8');
      console.log(`Safety backup saved to ${backupPath}`);
    }

    const summary = await resetPipelineData({ redis });
    console.log('Pipeline reset completed:', JSON.stringify(summary, null, 2));
  } finally {
    await closeRedis().catch(() => undefined);
    await disconnectMongo().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('Reset failed:', err);
  process.exit(1);
});
