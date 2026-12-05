const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'but',
  'in',
  'on',
  'at',
  'to',
  'for',
  'of',
  'with',
  'is',
  'are',
  'was',
  'were',
  'be',
  'this',
  'that',
  'it',
  'we',
  'they',
  'our',
  'their',
]);

export type TermVector = Map<string, number>;

export function tokenizeToVector(text: string): TermVector {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));

  const vec: TermVector = new Map();
  for (const t of tokens) {
    vec.set(t, (vec.get(t) ?? 0) + 1);
  }
  return vec;
}

export function cosineSimilarity(a: TermVector, b: TermVector): number {
  if (a.size === 0 || b.size === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (const [k, valA] of a.entries()) {
    normA += valA * valA;
    const valB = b.get(k);
    if (valB !== undefined) {
      dot += valA * valB;
    }
  }
  for (const valB of b.values()) {
    normB += valB * valB;
  }

  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export interface ClusterableRecord {
  id: string;
  painStatement: string;
  whoHasIt?: string | null;
  currentWorkaround?: string | null;
  notRelevant?: boolean;
}

export interface SimulatedClusterSummary {
  size: number;
  title: string;
  memberTitles: string[];
}

export interface ClusteringPreviewResult {
  threshold: number;
  totalRecords: number;
  clusterCount: number;
  sizeDistribution: Record<string, number>;
  largestClusters: SimulatedClusterSummary[];
}

export function simulateClustering(
  records: ClusterableRecord[],
  threshold: number,
): ClusteringPreviewResult {
  const active = records.filter((r) => !r.notRelevant);
  const buckets: Array<{
    title: string;
    memberTitles: string[];
    vector: TermVector;
  }> = [];

  for (const rec of active) {
    const vec = tokenizeToVector(
      `${rec.whoHasIt ?? ''} ${rec.painStatement} ${rec.currentWorkaround ?? ''}`,
    );
    let bestBucket: (typeof buckets)[number] | null = null;
    let bestSim = 0;

    for (const bucket of buckets) {
      const sim = cosineSimilarity(vec, bucket.vector);
      if (sim >= threshold && sim > bestSim) {
        bestSim = sim;
        bestBucket = bucket;
      }
    }

    if (bestBucket) {
      bestBucket.memberTitles.push(rec.painStatement);
    } else {
      buckets.push({
        title: rec.painStatement.slice(0, 80),
        memberTitles: [rec.painStatement],
        vector: vec,
      });
    }
  }

  const sizeDistribution: Record<string, number> = {};
  for (const b of buckets) {
    const key = String(b.memberTitles.length);
    sizeDistribution[key] = (sizeDistribution[key] ?? 0) + 1;
  }

  const largestClusters = [...buckets]
    .sort((a, b) => b.memberTitles.length - a.memberTitles.length)
    .slice(0, 10)
    .map((b) => ({
      size: b.memberTitles.length,
      title: b.title,
      memberTitles: b.memberTitles,
    }));

  return {
    threshold,
    totalRecords: active.length,
    clusterCount: buckets.length,
    sizeDistribution,
    largestClusters,
  };
}
