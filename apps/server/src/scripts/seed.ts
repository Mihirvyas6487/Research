import bcrypt from 'bcryptjs';
import { connectMongo, disconnectMongo } from '../config/db.js';
import { getEnv } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Settings } from '../models/Settings.js';
import { User } from '../models/User.js';

const BCRYPT_COST = 12;

export async function seedDatabase(): Promise<void> {
  const env = getEnv();

  const seedUsers = [
    {
      email: env.SEED_USER_1_EMAIL,
      password: env.SEED_USER_1_PASSWORD,
      name: 'Founder 1',
    },
    {
      email: env.SEED_USER_2_EMAIL,
      password: env.SEED_USER_2_PASSWORD,
      name: 'Founder 2',
    },
  ].filter((u): u is { email: string; password: string; name: string } =>
    Boolean(u.email && u.password),
  );

  for (const candidate of seedUsers) {
    const normalizedEmail = candidate.email.toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (!existing) {
      const passwordHash = await bcrypt.hash(candidate.password, BCRYPT_COST);
      await User.create({
        email: normalizedEmail,
        passwordHash,
        name: candidate.name,
        role: 'owner',
        timezone: 'UTC',
      });
      logger.info({ email: normalizedEmail }, 'Seeded founder account');
    } else {
      logger.info({ email: normalizedEmail }, 'Founder account already exists, skipping');
    }
  }

  await Settings.updateOne(
    { singletonKey: 'global' },
    { $setOnInsert: { singletonKey: 'global' } },
    { upsert: true },
  );
  logger.info('Ensured singleton settings document');
}

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('seed.ts') || process.argv[1].endsWith('seed.js'));

if (isDirectRun) {
  (async () => {
    const env = getEnv();
    await connectMongo(env.MONGO_URI);
    await seedDatabase();
    await disconnectMongo();
    process.exit(0);
  })().catch((err) => {
    logger.error({ err }, 'Seed script failed');
    process.exit(1);
  });
}
