import { describe, expect, it } from 'vitest';
import { computeClusterScore } from '@painradar/shared';
import { cosineSimilarity, tokenizeToVector } from '../clustering/similarity.js';

describe('Clustering similarity & scoring', () => {
  it('computes high cosine similarity for overlapping pain point text', () => {
    const a = tokenizeToVector('Reconciling Stripe payouts manually in QuickBooks every week');
    const b = tokenizeToVector('Manual weekly reconciliation of Stripe payouts with QuickBooks');
    const c = tokenizeToVector('Kubernetes ingress TLS certificate rotation error');

    expect(cosineSimilarity(a, b)).toBeGreaterThan(0.4);
    expect(cosineSimilarity(a, c)).toBe(0);
  });

  it('computes explainable clusterScore breakdown', () => {
    const now = new Date('2026-12-01T00:00:00.000Z');
    const { score, breakdown } = computeClusterScore(
      {
        distinctItems: 5,
        distinctSources: 2,
        avgPain: 4,
        lastSeen: now,
        hasStrongPaySignalCount: 2,
        hasWeakPaySignalCount: 1,
        memberCount: 5,
      },
      {
        distinctItems: 0.3,
        distinctSources: 0.25,
        avgPain: 0.2,
        recency: 0.1,
        willingnessToPay: 0.15,
      },
      now,
    );

    expect(score).toBeGreaterThan(5);
    expect(breakdown.distinctItems).toBe(1.5);
    expect(breakdown.avgPain).toBe(1.6);
  });
});
