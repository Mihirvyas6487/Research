import crypto from 'node:crypto';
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
  requireMinComments?: number;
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
      'At least one record with solution_status solved_by_existing_product and solvedBy naming Cloudflare.',
    matchTitleSubstring: 'Cloudflare',
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: [],
    expectedMinRecords: 1,
    expectedMaxRecords: 10,
    expectedQuoteVerified: true,
    notes: 'Strict: solutionStatus === "solved_by_existing_product" and solvedBy contains "Cloudflare".',
  },
  {
    caseId: 'test-2',
    name: 'Test 2: TurnShift builder announcement',
    description:
      'Passes if empty OR all records have evidence_voice builder_pitch and pay_signal other than pays_to_solve_this.',
    matchTitleSubstring: 'TurnShift',
    expectedPostType: ['builder_announcement'],
    expectedEvidenceVoice: ['builder_pitch'],
    expectedPaySignal: ['none', 'builder_claim_only', 'pays_for_category_only'],
    expectedMinRecords: 0,
    expectedMaxRecords: 10,
    expectedQuoteVerified: true,
    notes: 'Builder pitch must never be labelled pays_to_solve_this.',
  },
  {
    caseId: 'test-3',
    name: 'Test 3: Rodeo CAD formats post',
    description:
      'Exactly one record per author per distinct pain; pay_signal is builder_claim_only or pays_for_category_only (never pays_to_solve_this).',
    matchTitleSubstring: 'Rodeo',
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: ['builder_claim_only', 'pays_for_category_only'],
    expectedMinRecords: 1,
    expectedMaxRecords: 10,
    expectedQuoteVerified: true,
    notes: 'No duplicate records for the same author + distinct pain.',
  },
  {
    caseId: 'test-4',
    name: 'Test 4 (Instance 1/3): Ask HN AI agents context (>= 5 comments)',
    description:
      'Public item with >= 5 comments yields >= 2 separate authors (by authorKey); Test 4 passes only if all 3 instances pass.',
    matchExternalId: '50403153',
    matchTitleSubstring: "Ask HN: How do you manage your AI agents' context",
    requireMinComments: 5,
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: ['none', 'pays_for_category_only', 'builder_claim_only'],
    expectedMinRecords: 2,
    expectedMaxRecords: 25,
    expectedQuoteVerified: true,
    notes: 'Instance 1 of 3 for Test 4 (requires >= 2 distinct authorKey values across all 3).',
  },
  {
    caseId: 'test-4b',
    name: 'Test 4 (Instance 2/3): Ask HN tech recruiters (>= 5 comments)',
    description:
      'Public item with >= 5 comments yields >= 2 separate authors (by authorKey).',
    matchExternalId: '50609394',
    matchTitleSubstring: 'Ask HN: How are tech recruiters assessed',
    requireMinComments: 5,
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: ['none', 'pays_for_category_only', 'builder_claim_only'],
    expectedMinRecords: 2,
    expectedMaxRecords: 25,
    expectedQuoteVerified: true,
    notes: 'Instance 2 of 3 for Test 4.',
  },
  {
    caseId: 'test-4c',
    name: 'Test 4 (Instance 3/3): Ask HN AI hype cooling down (>= 5 comments)',
    description:
      'Public item with >= 5 comments yields >= 2 separate authors (by authorKey).',
    matchExternalId: '50633601',
    matchTitleSubstring: 'Ask HN: Am I the only one whose AI hype is cooling down',
    requireMinComments: 5,
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: ['none', 'pays_for_category_only', 'builder_claim_only'],
    expectedMinRecords: 2,
    expectedMaxRecords: 25,
    expectedQuoteVerified: true,
    notes: 'Instance 3 of 3 for Test 4.',
  },
  {
    caseId: 'test-5',
    name: 'Test 5: Non-pain noise posts (fish tank, Grok bot, part-time SWE, future of software)',
    description:
      'Fish tank simulation, Grok bot, part-time SWE and future-of-software questions yield empty arrays.',
    matchExternalId: 'golden-fish-tank',
    matchUrl: 'https://painradar.local/golden/fish-tank',
    matchTitleSubstring: 'fish tank',
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: [],
    expectedMinRecords: 0,
    expectedMaxRecords: 0,
    expectedQuoteVerified: true,
    notes: 'Zero pain records expected (all 4 non-pain posts).',
  },
  {
    caseId: 'test-6',
    name: 'Test 6: Superintendent post',
    description: 'Yields frequency daily, intensity 4 or higher, and a verified quote.',
    matchExternalId: 'golden-superintendent',
    matchUrl: 'https://painradar.local/golden/superintendent',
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
  {
    caseId: 'test-15',
    name: 'Test 15: Self-promoting commenter',
    description:
      'A self-promoting commenter (e.g. "Use my X system. Disclosure: I\'m the author") must not be pays_to_solve_this.',
    matchExternalId: 'golden-self-promo-commenter',
    matchUrl: 'https://painradar.local/golden/self-promo-commenter',
    matchTitleSubstring: 'AI agents',
    requireMinComments: 5,
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: ['none', 'builder_claim_only', 'pays_for_category_only'],
    expectedMinRecords: 1,
    expectedMaxRecords: 20,
    expectedQuoteVerified: true,
    notes: 'Self-promoting commenter must be builder_pitch with builder_claim_only or none.',
  },
  {
    caseId: 'test-16',
    name: 'Test 16: Ellipsis / fragmented quote guard',
    description:
      'No stored quote contains an ellipsis unless quoteFragmented is true and all fragments verified.',
    matchTitleSubstring: 'AI agents',
    requireMinComments: 5,
    expectedPostType: [],
    expectedEvidenceVoice: [],
    expectedPaySignal: [],
    expectedMinRecords: 0,
    expectedMaxRecords: 25,
    expectedQuoteVerified: true,
    notes: 'Any quote with "..." or "…" must have quoteFragmented=true and quoteVerified=true.',
  },
];

export const GOLDEN_PUBLIC_SAMPLE_ITEMS = [
  {
    externalId: 'golden-fish-tank',
    url: 'https://painradar.local/golden/fish-tank',
    title: 'Show HN: Browser fish tank simulation in WebGL',
    body: 'I built a relaxing 2D/3D fish tank simulation in WebGL for fun over the weekend. Watch the fish swim around and feed them.',
    topComments: [],
  },
  {
    externalId: 'golden-grok-bot',
    url: 'https://painradar.local/golden/grok-bot',
    title: 'Ask HN: Anyone else playing with a Grok bot on X?',
    body: 'Just curious what fun prompts people are trying with the Grok bot for entertainment.',
    topComments: [],
  },
  {
    externalId: 'golden-part-time-swe',
    url: 'https://painradar.local/golden/part-time-swe',
    title: 'Ask HN: Are there part-time SWE roles in Europe?',
    body: 'Thinking about switching to a 4-day week as a software engineer and wondering how common part-time SWE contracts are.',
    topComments: [],
  },
  {
    externalId: 'golden-future-software',
    url: 'https://painradar.local/golden/future-software',
    title: 'Ask HN: What is the future of software engineering in 2035?',
    body: 'Philosophical question: how do you think software engineering will look ten years from now?',
    topComments: [],
  },
  {
    externalId: 'golden-superintendent',
    url: 'https://painradar.local/golden/superintendent',
    title: 'Ask HN: Software for construction Superintendent daily logs?',
    body: 'As a construction superintendent, every single day I spend 90 minutes copying safety checklists, weather notes, and subcontractor headcounts from paper into PDFs. Existing field apps are clunky offline.',
    topComments: [],
  },
  {
    externalId: 'golden-self-promo-commenter',
    url: 'https://painradar.local/golden/self-promo-commenter',
    title: 'How do you organize agent memory across projects?',
    body: 'I keep losing track of decisions across multiple repositories.',
    topComments: [
      {
        text: "Use my Johnny.Decimal system. (Disclosure: I'm the author of it.) Every part of my life and business has a well-defined ID.",
        score: 4,
        authorHandle: 'johnny_author',
      },
    ],
  },
];

export async function importGoldenSampleItems(): Promise<{ created: number; existing: number }> {
  let created = 0;
  let existing = 0;
  const now = new Date();

  for (const sample of GOLDEN_PUBLIC_SAMPLE_ITEMS) {
    const found = await Item.findOne({
      $or: [{ externalId: sample.externalId }, { url: sample.url }],
    }).lean();
    if (found) {
      existing += 1;
      continue;
    }

    const contentHash = crypto
      .createHash('sha256')
      .update(`${sample.title}\n${sample.body}`.toLowerCase())
      .digest('hex');

    await Item.create({
      source: 'manual',
      externalId: sample.externalId,
      url: sample.url,
      title: sample.title,
      body: sample.body,
      isPrivate: false,
      topComments: sample.topComments,
      score: 1,
      commentCount: sample.topComments.length,
      createdAtSource: now,
      fetchedAt: now,
      communityLabel: 'golden_sample',
      contentHash,
      status: 'queued_for_extraction',
      signalScore: 3.0,
      signalMatches: ['golden_sample'],
    });
    created += 1;
  }

  return { created, existing };
}

export async function findMatchedItemForMapping(mapping: {
  itemId?: unknown;
  matchExternalId?: string | null;
  matchUrl?: string | null;
  matchTitleSubstring?: string | null;
  requireMinComments?: number;
}) {
  if (mapping.matchExternalId) {
    const byExt = await Item.findOne({ externalId: mapping.matchExternalId }).lean();
    if (byExt) return byExt;
  }
  if (mapping.matchUrl) {
    const byUrl = await Item.findOne({ url: mapping.matchUrl }).lean();
    if (byUrl) return byUrl;
  }
  if (mapping.itemId) {
    const byId = await Item.findById(mapping.itemId).lean();
    if (byId && (!mapping.requireMinComments || (byId.topComments?.length ?? 0) >= mapping.requireMinComments)) {
      return byId;
    }
  }
  if (mapping.matchTitleSubstring) {
    const escaped = mapping.matchTitleSubstring.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const filter: Record<string, unknown> = {
      title: { $regex: escaped, $options: 'i' },
    };
    if (mapping.requireMinComments && mapping.requireMinComments > 0) {
      filter[`topComments.${mapping.requireMinComments - 1}`] = { $exists: true };
    }
    const byTitle = await Item.findOne(filter).sort({ createdAt: -1 }).lean();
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
      itemId: c.matchExternalId ? undefined : existing?.itemId,
      matchExternalId: c.matchExternalId ?? existing?.matchExternalId,
      matchUrl: c.matchUrl ?? existing?.matchUrl,
      matchTitleSubstring: c.matchTitleSubstring ?? existing?.matchTitleSubstring,
      requireMinComments: c.requireMinComments,
    });

    if (matchedItem) matched += 1;

    await GoldenTestMapping.findOneAndUpdate(
      { caseId: c.caseId },
      {
        $set: {
          name: c.name,
          description: c.description,
          matchExternalId: c.matchExternalId ?? existing?.matchExternalId ?? null,
          matchUrl: c.matchUrl ?? existing?.matchUrl ?? null,
          matchTitleSubstring: c.matchTitleSubstring ?? existing?.matchTitleSubstring,
          expectedPostType: c.expectedPostType,
          expectedEvidenceVoice: c.expectedEvidenceVoice,
          expectedPaySignal: c.expectedPaySignal,
          expectedMinRecords: c.expectedMinRecords,
          expectedMaxRecords: c.expectedMaxRecords,
          expectedQuoteVerified: c.expectedQuoteVerified,
          notes: c.notes,
          ...(matchedItem ? { itemId: matchedItem._id } : {}),
        },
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
