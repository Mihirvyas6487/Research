import crypto from 'node:crypto';
import { Cluster, Item, PainRecord, Settings } from '@painradar/db';
import { buildProblemScopeMongoFilter } from '@painradar/shared';
import { defaultEmailCoordinator } from '../notify/emailService.js';
import { DateTime } from 'luxon';

export type ItemKind = 'show_hn' | 'ask_hn' | 'launch_hn' | 'other';

export interface DossierRecordEntry {
  id: string;
  itemId: string;
  itemKind: ItemKind;
  source: string;
  authorKey: string;
  whoHasIt?: string | null;
  affectedPopulation?: string | null;
  problemScope?: string | null;
  painStatement: string;
  verifiedQuote: string;
  evidenceVoice: string | null;
  postType: string | null;
  solutionStatus: string | null;
  solvedBy: string | null;
  solvedByIsAnnouncedProduct: boolean;
  paySignal: string | null;
  painIntensity: number;
  workaround: string | null;
  tools: string[];
  createdAt: string;
}

export interface ClusterDossier {
  clusterId: string;
  clusterTitle: string;
  clusterSummary: string;
  recordCount: number;
  distinctAuthors: number;
  distinctNonBuilderAuthors: number;
  distinctItems: number;
  distinctSources: number;
  allBuilderPitch: boolean;
  hasPrivateSource: boolean;
  dateRange: { earliest: string; latest: string } | null;
  weeklyTrend: Array<{ week: string; count: number }>;
  countsBySolutionStatus: Record<string, number>;
  countsByPaySignal: Record<string, number>;
  countsByEvidenceVoice: Record<string, number>;
  trimmedRecordsDropped: number;
  estimatedTokens: number;
  records: DossierRecordEntry[];
}

export interface DossierBuildResult {
  dossier: ClusterDossier;
  dossierHash: string;
  eligible: boolean;
  eligibilityReason: string;
  becameEligible?: boolean;
}

export function deriveItemKind(title: string): ItemKind {
  const lower = title.trim().toLowerCase();
  if (lower.startsWith('show hn')) return 'show_hn';
  if (lower.startsWith('ask hn')) return 'ask_hn';
  if (lower.startsWith('launch hn')) return 'launch_hn';
  return 'other';
}

export function estimateDossierTokens(dossier: Omit<ClusterDossier, 'estimatedTokens'>): number {
  return Math.ceil(JSON.stringify(dossier).length / 4);
}

export function trimDossierRecordsToTokenCap(
  base: Omit<ClusterDossier, 'estimatedTokens' | 'trimmedRecordsDropped' | 'records'>,
  records: DossierRecordEntry[],
  maxTokens = 4000,
): { records: DossierRecordEntry[]; trimmedRecordsDropped: number; estimatedTokens: number } {
  const kept = [...records];
  let dropped = 0;

  while (kept.length > 1) {
    const est = estimateDossierTokens({
      ...base,
      trimmedRecordsDropped: dropped,
      records: kept,
    });
    if (est <= maxTokens) {
      return { records: kept, trimmedRecordsDropped: dropped, estimatedTokens: est };
    }

    // Prefer dropping lowest painIntensity among authors that still have > 1 record
    const authorCounts = new Map<string, number>();
    for (const r of kept) {
      authorCounts.set(r.authorKey, (authorCounts.get(r.authorKey) ?? 0) + 1);
    }

    let dropIdx = -1;
    for (let i = 0; i < kept.length; i++) {
      const curr = kept[i]!;
      if ((authorCounts.get(curr.authorKey) ?? 0) <= 1) continue;
      if (dropIdx === -1) {
        dropIdx = i;
        continue;
      }
      const best = kept[dropIdx]!;
      if (
        curr.painIntensity < best.painIntensity ||
        (curr.painIntensity === best.painIntensity && curr.createdAt < best.createdAt)
      ) {
        dropIdx = i;
      }
    }

    // Fallback: if every remaining author has only 1 record, drop lowest intensity overall
    if (dropIdx === -1) {
      dropIdx = 0;
      for (let i = 1; i < kept.length; i++) {
        const curr = kept[i]!;
        const best = kept[dropIdx]!;
        if (
          curr.painIntensity < best.painIntensity ||
          (curr.painIntensity === best.painIntensity && curr.createdAt < best.createdAt)
        ) {
          dropIdx = i;
        }
      }
    }
    kept.splice(dropIdx, 1);
    dropped += 1;
  }

  const finalEst = estimateDossierTokens({
    ...base,
    trimmedRecordsDropped: dropped,
    records: kept,
  });
  return { records: kept, trimmedRecordsDropped: dropped, estimatedTokens: finalEst };
}

export function computeDossierHash(records: DossierRecordEntry[]): string {
  const canonical = [...records]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((r) => ({
      id: r.id,
      painStatement: r.painStatement,
      verifiedQuote: r.verifiedQuote,
      solutionStatus: r.solutionStatus,
      solvedBy: r.solvedBy,
      solvedByIsAnnouncedProduct: r.solvedByIsAnnouncedProduct,
      paySignal: r.paySignal,
      evidenceVoice: r.evidenceVoice,
      authorKey: r.authorKey,
    }));
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export async function buildClusterDossier(
  clusterId: string,
  options?: { maxTokens?: number; skipClusterUpdate?: boolean },
): Promise<DossierBuildResult> {
  const cluster = await Cluster.findById(clusterId).lean();
  if (!cluster) {
    throw new Error(`Cluster not found: ${clusterId}`);
  }

  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const minNonBuilderAuthors = settings?.brainEligibility?.minDistinctNonBuilderAuthors ?? 3;
  const minItems = settings?.brainEligibility?.minDistinctItems ?? 2;
  const minRecords = settings?.brainEligibility?.minRecords ?? 5;

  const scopeFilter = buildProblemScopeMongoFilter(settings?.scopeFiltering);
  const rawRecords = await PainRecord.find({
    clusterId: cluster._id,
    isLatest: true,
    quoteVerified: true,
    legacy: { $ne: true },
    notRelevant: { $ne: true },
    ...scopeFilter,
  }).lean();

  const itemIds = Array.from(new Set(rawRecords.map((r) => String(r.itemId))));
  const items = await Item.find({
    _id: { $in: itemIds },
    extractionStatus: 'done_with_records',
  })
    .select({ _id: 1, title: 1, source: 1, isPrivate: 1 })
    .lean();
  const itemMap = new Map(items.map((i) => [String(i._id), i]));

  // Only keep records whose parent item has extractionStatus === 'done_with_records'
  const eligibleRecords = rawRecords.filter((r) => itemMap.has(String(r.itemId)));

  const distinctAuthorSet = new Set<string>();
  const nonBuilderAuthorSet = new Set<string>();
  const distinctItemSet = new Set<string>();
  const distinctSourceSet = new Set<string>();
  const countsBySolutionStatus: Record<string, number> = {};
  const countsByPaySignal: Record<string, number> = {};
  const countsByEvidenceVoice: Record<string, number> = {};
  const weekCounts = new Map<string, number>();
  let hasPrivateSource = false;

  const entries: DossierRecordEntry[] = eligibleRecords.map((r) => {
    const parent = itemMap.get(String(r.itemId))!;
    if (parent.isPrivate) hasPrivateSource = true;

    distinctAuthorSet.add(r.authorKey);
    if (r.evidenceVoice !== 'builder_pitch') {
      nonBuilderAuthorSet.add(r.authorKey);
    }
    distinctItemSet.add(String(r.itemId));
    distinctSourceSet.add(parent.source);

    const solKey = r.solutionStatus || 'null';
    countsBySolutionStatus[solKey] = (countsBySolutionStatus[solKey] ?? 0) + 1;

    const payKey = r.paySignal || 'null';
    countsByPaySignal[payKey] = (countsByPaySignal[payKey] ?? 0) + 1;

    const voiceKey = r.evidenceVoice || 'null';
    countsByEvidenceVoice[voiceKey] = (countsByEvidenceVoice[voiceKey] ?? 0) + 1;

    const weekKey = DateTime.fromJSDate(r.createdAt).toFormat("kkkk-'W'WW");
    weekCounts.set(weekKey, (weekCounts.get(weekKey) ?? 0) + 1);

    return {
      id: String(r._id),
      itemId: String(r.itemId),
      itemKind: deriveItemKind(parent.title),
      source: parent.source,
      authorKey: r.authorKey,
      whoHasIt: r.whoHasIt ?? null,
      affectedPopulation: r.affectedPopulation ?? null,
      problemScope: r.problemScope ?? null,
      painStatement: r.painStatement,
      verifiedQuote: r.verbatimQuote,
      evidenceVoice: r.evidenceVoice,
      postType: r.postType,
      solutionStatus: r.solutionStatus,
      solvedBy: r.solvedBy,
      solvedByIsAnnouncedProduct: Boolean(r.solvedByIsAnnouncedProduct),
      paySignal: r.paySignal,
      painIntensity: r.painIntensity,
      workaround: r.currentWorkaround,
      tools: r.tools ?? [],
      createdAt: r.createdAt.toISOString(),
    };
  });

  const timestamps = eligibleRecords.map((r) => r.createdAt.getTime());
  const dateRange =
    timestamps.length > 0
      ? {
          earliest: new Date(Math.min(...timestamps)).toISOString(),
          latest: new Date(Math.max(...timestamps)).toISOString(),
        }
      : null;

  const weeklyTrend = Array.from(weekCounts.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, count]) => ({ week, count }));

  const allBuilderPitch =
    entries.length > 0 && entries.every((r) => r.evidenceVoice === 'builder_pitch');

  const baseDossier = {
    clusterId: String(cluster._id),
    clusterTitle: cluster.title,
    clusterSummary: cluster.summary,
    recordCount: entries.length,
    distinctAuthors: distinctAuthorSet.size,
    distinctNonBuilderAuthors: nonBuilderAuthorSet.size,
    distinctItems: distinctItemSet.size,
    distinctSources: distinctSourceSet.size,
    allBuilderPitch,
    hasPrivateSource,
    dateRange,
    weeklyTrend,
    countsBySolutionStatus,
    countsByPaySignal,
    countsByEvidenceVoice,
  };

  const { records: trimmedRecords, trimmedRecordsDropped, estimatedTokens } =
    trimDossierRecordsToTokenCap(baseDossier, entries, options?.maxTokens ?? 4000);

  const dossier: ClusterDossier = {
    ...baseDossier,
    trimmedRecordsDropped,
    estimatedTokens,
    records: trimmedRecords,
  };

  const dossierHash = computeDossierHash(entries);

  const reasons: string[] = [];
  if (entries.length < minRecords) {
    reasons.push(`recordCount ${entries.length} < ${minRecords}`);
  }
  if (distinctItemSet.size < minItems) {
    reasons.push(`distinctItems ${distinctItemSet.size} < ${minItems}`);
  }
  if (nonBuilderAuthorSet.size < minNonBuilderAuthors) {
    reasons.push(`distinctNonBuilderAuthors ${nonBuilderAuthorSet.size} < ${minNonBuilderAuthors}`);
  }
  if (allBuilderPitch) {
    reasons.push('all records are builder_pitch');
  }

  const eligible = reasons.length === 0;
  const eligibilityReason = eligible ? 'eligible' : reasons.join('; ');

  const becameEligible =
    eligible && (cluster.eligibility !== 'eligible' || cluster.dossierHash !== dossierHash);

  if (!options?.skipClusterUpdate) {
    await Cluster.updateOne(
      { _id: cluster._id },
      {
        $set: {
          dossierHash,
          eligibility: eligible ? 'eligible' : 'insufficient_evidence',
          eligibilityReason,
        },
      },
    );

    if (becameEligible) {
      await defaultEmailCoordinator
        .enqueueEvent({
          eventKey: `cluster-eligible:${String(cluster._id)}:${dossierHash}`,
          eventType: 'clusterEligible',
          title: `Cluster became eligible: ${cluster.title}`,
          summaryLines: [
            `Cluster: ${cluster.title}`,
            `Records: ${entries.length} | Distinct items: ${distinctItemSet.size} | Non-builder authors: ${nonBuilderAuthorSet.size}`,
          ],
          linkPath: '/brain',
        })
        .catch(() => undefined);
    }
  }

  return {
    dossier,
    dossierHash,
    eligible,
    eligibilityReason,
    becameEligible,
  };
}
