import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { GoldenTestMapping, Item } from '@painradar/db';

dotenv.config({ path: '../../.env' });
dotenv.config();

export interface GoldenCaseSeed {
  caseId: string;
  name: string;
  description: string;
  matchExternalId?: string | null;
  matchUrl?: string | null;
  matchTitleSubstring: string;
  expectedPostType: string[];
  expectedEvidenceVoice: string[];
  expectedPaySignal: string[];
  expectedMinRecords: number;
  expectedMaxRecords: number;
  expectedQuoteVerified: boolean;
  notes: string;
}

export const GOLDEN_SET_CASES: GoldenCaseSeed[] = [
  {
    caseId: 'test-1',
    name: 'Test 1: Cloudflare spending-limit post',
    description:
      'Yields solution_status solved_by_existing_product with solvedBy naming Cloudflare.',
    matchTitleSubstring: 'Cloudflare',
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: [],
    expectedMinRecords: 1,
    expectedMaxRecords: 10,
    expectedQuoteVerified: true,
    notes: 'Verify solutionStatus === "solved_by_existing_product" and solvedBy contains "Cloudflare".',
  },
  {
    caseId: 'test-2',
    name: 'Test 2: TurnShift builder announcement',
    description:
      'Yields evidence_voice builder_pitch and pay_signal other than pays_to_solve_this.',
    matchTitleSubstring: 'TurnShift',
    expectedPostType: ['builder_announcement'],
    expectedEvidenceVoice: ['builder_pitch'],
    expectedPaySignal: ['none', 'builder_claim_only', 'pays_for_category_only'],
    expectedMinRecords: 1,
    expectedMaxRecords: 10,
    expectedQuoteVerified: true,
    notes: 'Builder pitch must never be labelled pays_to_solve_this.',
  },
  {
    caseId: 'test-3',
    name: 'Test 3: Rodeo CAD formats post',
    description: 'Yields pay_signal pays_for_category_only.',
    matchTitleSubstring: 'Rodeo',
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: ['pays_for_category_only'],
    expectedMinRecords: 1,
    expectedMaxRecords: 10,
    expectedQuoteVerified: true,
    notes: 'Spending on CAD software as a whole category is pays_for_category_only.',
  },
  {
    caseId: 'test-4',
    name: 'Test 4: Ask HN AI-adoption thread',
    description:
      'Yields at least 2 separate records. A comment complaining about price is never labelled pays_to_solve_this.',
    matchTitleSubstring: 'Ask HN',
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: ['none', 'pays_for_category_only', 'builder_claim_only'],
    expectedMinRecords: 2,
    expectedMaxRecords: 25,
    expectedQuoteVerified: true,
    notes: 'Ensure separate per-person records for post author and commenters.',
  },
  {
    caseId: 'test-5',
    name: 'Test 5: Non-pain noise posts',
    description:
      'Fish tank simulation, Grok bot, part-time SWE and future-of-software questions yield empty arrays.',
    matchTitleSubstring: 'fish tank',
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: [],
    expectedMinRecords: 0,
    expectedMaxRecords: 0,
    expectedQuoteVerified: true,
    notes: 'Zero pain records expected.',
  },
  {
    caseId: 'test-6',
    name: 'Test 6: Superintendent post',
    description: 'Yields frequency daily, intensity 4 or higher, and a verified quote.',
    matchTitleSubstring: 'Superintendent',
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: [],
    expectedMinRecords: 1,
    expectedMaxRecords: 10,
    expectedQuoteVerified: true,
    notes: 'Verify frequencySignal === "daily" and painIntensity >= 4.',
  },
  {
    caseId: 'test-7',
    name: 'Test 7: Duplicated Firebase agentic-backends post',
    description: 'Duplicated item is processed once via contentHash dedupe.',
    matchTitleSubstring: 'Firebase',
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: [],
    expectedMinRecords: 0,
    expectedMaxRecords: 10,
    expectedQuoteVerified: true,
    notes: 'Check contentHash dedupe avoids duplicate LLM calls.',
  },
  {
    caseId: 'test-8',
    name: 'Test 8: Quote verification & cluster exclusion',
    description:
      'Every stored quote is verified against decoded text. Records with unverified quotes are excluded from clusters.',
    matchTitleSubstring: 'Rodeo',
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: [],
    expectedMinRecords: 1,
    expectedMaxRecords: 10,
    expectedQuoteVerified: true,
    notes: 'Verify quoteVerified === true against decoded text (no &#x2F; mismatch).',
  },
];

export async function findMatchedItemForMapping(mapping: {
  itemId?: unknown;
  matchExternalId?: string | null;
  matchUrl?: string | null;
  matchTitleSubstring?: string | null;
}) {
  if (mapping.itemId) {
    const byId = await Item.findById(mapping.itemId).lean();
    if (byId) return byId;
  }
  if (mapping.matchExternalId) {
    const byExt = await Item.findOne({ externalId: mapping.matchExternalId }).lean();
    if (byExt) return byExt;
  }
  if (mapping.matchUrl) {
    const byUrl = await Item.findOne({ url: mapping.matchUrl }).lean();
    if (byUrl) return byUrl;
  }
  if (mapping.matchTitleSubstring) {
    const escaped = mapping.matchTitleSubstring.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const byTitle = await Item.findOne({
      title: { $regex: escaped, $options: 'i' },
    })
      .sort({ createdAt: -1 })
      .lean();
    if (byTitle) return byTitle;
  }
  return null;
}

export async function seedGoldenSet(): Promise<{ seeded: number; matched: number }> {
  let seeded = 0;
  let matched = 0;

  for (const c of GOLDEN_SET_CASES) {
    const existing = await GoldenTestMapping.findOne({ caseId: c.caseId }).lean();
    const matchedItem = await findMatchedItemForMapping({
      itemId: existing?.itemId,
      matchExternalId: existing?.matchExternalId ?? c.matchExternalId,
      matchUrl: existing?.matchUrl ?? c.matchUrl,
      matchTitleSubstring: existing?.matchTitleSubstring ?? c.matchTitleSubstring,
    });

    if (matchedItem) matched += 1;

    await GoldenTestMapping.findOneAndUpdate(
      { caseId: c.caseId },
      {
        $setOnInsert: {
          caseId: c.caseId,
          name: c.name,
          description: c.description,
          matchExternalId: c.matchExternalId ?? null,
          matchUrl: c.matchUrl ?? null,
          matchTitleSubstring: c.matchTitleSubstring,
          expectedPostType: c.expectedPostType,
          expectedEvidenceVoice: c.expectedEvidenceVoice,
          expectedPaySignal: c.expectedPaySignal,
          expectedMinRecords: c.expectedMinRecords,
          expectedMaxRecords: c.expectedMaxRecords,
          expectedQuoteVerified: c.expectedQuoteVerified,
          notes: c.notes,
        },
        ...(matchedItem ? { $set: { itemId: matchedItem._id } } : {}),
      },
      { upsert: true, new: true },
    );
    seeded += 1;
  }

  return { seeded, matched };
}

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].endsWith('goldenSetSeed.ts');

if (isDirectRun) {
  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) {
    console.error('MONGO_URI is required');
    process.exit(1);
  }
  mongoose
    .connect(mongoUri)
    .then(async () => {
      const res = await seedGoldenSet();
      console.log(`Golden set seeded: ${res.seeded} cases, ${res.matched} matched to items.`);
      await mongoose.disconnect();
    })
    .catch((err) => {
      console.error('Golden set seed failed:', err);
      process.exit(1);
    });
}
