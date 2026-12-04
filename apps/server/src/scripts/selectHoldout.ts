import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { GoldenTestMapping, Item } from '@painradar/db';
import { GOLDEN_PUBLIC_SAMPLE_ITEMS } from './goldenSetSeed.js';

dotenv.config({ path: '../../.env' });
dotenv.config();

const FIXED_SEED = 20261204;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(arr: T[], seed: number): T[] {
  const copy = [...arr];
  const rng = mulberry32(seed);
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

async function main(): Promise<void> {
  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) throw new Error('MONGO_URI is required');
  await mongoose.connect(mongoUri);

  const mappings = await GoldenTestMapping.find().lean();
  const excludedIds = new Set(
    mappings.map((m) => (m.itemId ? String(m.itemId) : '')).filter(Boolean),
  );
  const excludedExternalIds = new Set([
    ...mappings.map((m) => m.matchExternalId || '').filter(Boolean),
    ...GOLDEN_PUBLIC_SAMPLE_ITEMS.map((s) => s.externalId),
    // Earlier spot-check items
    '50403153',
    '50609394',
    '50633601',
  ]);

  // Exclude any already-extracted items (spot-checked or golden-set)
  const candidates = await Item.find({
    isPrivate: { $ne: true },
    status: { $ne: 'extracted' },
  })
    .sort({ _id: 1 })
    .select({ _id: 1, externalId: 1, title: 1, status: 1, signalScore: 1 })
    .lean();

  const eligible = candidates.filter(
    (c) => !excludedIds.has(String(c._id)) && !excludedExternalIds.has(c.externalId),
  );

  const aboveFilter = seededShuffle(
    eligible.filter((c) => c.status === 'queued_for_extraction' || c.status === 'new'),
    FIXED_SEED,
  );
  const filteredOut = seededShuffle(
    eligible.filter((c) => c.status === 'filtered_out'),
    FIXED_SEED + 1,
  );

  const takeAbove = aboveFilter.slice(0, 10);
  const takeFiltered = filteredOut.slice(0, 10);
  const selected = [...takeAbove, ...takeFiltered];

  if (selected.length < 20) {
    const used = new Set(selected.map((s) => String(s._id)));
    const remaining = seededShuffle(
      eligible.filter((c) => !used.has(String(c._id))),
      FIXED_SEED + 2,
    );
    selected.push(...remaining.slice(0, 20 - selected.length));
  }

  const outDir = path.resolve(process.cwd(), '../../reports');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'holdout-seed.json');

  const payload = {
    seed: FIXED_SEED,
    generatedAt: new Date().toISOString(),
    total: selected.length,
    aboveFilterCount: selected.filter((s) => s.status !== 'filtered_out').length,
    filteredOutCount: selected.filter((s) => s.status === 'filtered_out').length,
    items: selected.map((s) => ({
      id: String(s._id),
      externalId: s.externalId,
      status: s.status,
      signalScore: s.signalScore,
      title: s.title,
    })),
  };

  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`Saved ${selected.length} holdout items to ${outPath}`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
