import { describe, expect, it } from 'vitest';
import { computeEvaluationMetrics } from '../llm/evaluate.js';
import { verifyEvidenceQuote } from '../llm/evidence.js';

describe('verifyEvidenceQuote', () => {
  const source = {
    title: 'Ask HN: Tool for reconciling Stripe payouts?',
    body: 'Every Friday I spend 3 hours   exporting CSVs from Stripe and matching fees.',
    topComments: [
      { text: 'We built a custom script because Zapier broke on partial refunds.', score: 8 },
    ],
  };

  it('accepts verbatim quote >= 40 chars with normalized whitespace and case', () => {
    const ok = verifyEvidenceQuote(
      'every friday i spend 3 hours exporting csvs from stripe and matching fees.',
      source,
    );
    expect(ok).toBe(true);
  });

  it('accepts verbatim quote from topComments', () => {
    const ok = verifyEvidenceQuote(
      'We built a custom script because Zapier broke on partial refunds.',
      source,
    );
    expect(ok).toBe(true);
  });

  it('rejects quotes shorter than 40 characters', () => {
    expect(verifyEvidenceQuote('Every Friday I spend 3 hours', source)).toBe(false);
  });

  it('rejects hallucinated quotes not present in source', () => {
    expect(
      verifyEvidenceQuote(
        'This exact sentence was never written anywhere in the original post or comments.',
        source,
      ),
    ).toBe(false);
  });
});

describe('computeEvaluationMetrics', () => {
  it('computes precision and recall', () => {
    const metrics = computeEvaluationMetrics([
      { id: '1', expectedHasPainPoint: true, predictedHasPainPoint: true },
      { id: '2', expectedHasPainPoint: false, predictedHasPainPoint: true },
      { id: '3', expectedHasPainPoint: true, predictedHasPainPoint: false },
    ]);
    expect(metrics.truePositives).toBe(1);
    expect(metrics.falsePositives).toBe(1);
    expect(metrics.falseNegatives).toBe(1);
    expect(metrics.precision).toBe(0.5);
    expect(metrics.recall).toBe(0.5);
  });
});
