import { describe, expect, it } from 'vitest';
import { evaluateGoldenCase } from '../routes/goldenSet.js';
import { computeCommentMetrics } from '../scripts/compareCommentLabels.js';

describe('evaluateGoldenCase (v2.1 rules)', () => {
  it('evaluates Test 1 as passing for solved_by_existing_product or partially_solved naming Cloudflare', () => {
    expect(
      evaluateGoldenCase(
        'test-1',
        { expectedMinRecords: 1, expectedMaxRecords: 10, expectedQuoteVerified: true },
        [
          {
            authorKey: 'hn:op',
            postType: 'builder_announcement',
            evidenceVoice: 'first_hand_experience',
            painStatement: 'Runaway cloud bills.',
            verbatimQuote: 'crazy runaway cloud bills',
            paySignal: 'none',
            solvedBy: 'Cloudflare',
            solutionStatus: 'partially_solved',
            frequencySignal: 'unclear',
            painIntensity: 4,
            quoteVerified: true,
          },
        ],
        'extracted',
      ).passed,
    ).toBe(true);
  });

  it('evaluates Test 2 as passing when empty or builder_pitch without pays_to_solve_this', () => {
    expect(
      evaluateGoldenCase(
        'test-2',
        { expectedMinRecords: 0, expectedMaxRecords: 10, expectedQuoteVerified: true },
        [],
        'extracted',
      ).passed,
    ).toBe(true);

    expect(
      evaluateGoldenCase(
        'test-2',
        { expectedMinRecords: 0, expectedMaxRecords: 10, expectedQuoteVerified: true },
        [
          {
            authorKey: 'hn:founder',
            postType: 'builder_announcement',
            evidenceVoice: 'builder_pitch',
            painStatement: 'Calendar sync is slow.',
            verbatimQuote: 'We built TurnShift to fix calendar sync.',
            paySignal: 'pays_to_solve_this',
            solvedBy: 'TurnShift',
            solutionStatus: 'solved_by_existing_product',
            frequencySignal: 'daily',
            painIntensity: 3,
            quoteVerified: true,
          },
        ],
        'extracted',
      ).passed,
    ).toBe(false);
  });

  it('evaluates Test 3 requiring single record per author and non-pays_to_solve_this', () => {
    expect(
      evaluateGoldenCase(
        'test-3',
        { expectedMinRecords: 1, expectedMaxRecords: 10, expectedQuoteVerified: true },
        [
          {
            authorKey: 'hn:rodeo',
            postType: 'builder_announcement',
            evidenceVoice: 'builder_pitch',
            painStatement: 'CAD formats are locked.',
            verbatimQuote: 'people around me pay a shit ton for cad software',
            paySignal: 'pays_for_category_only',
            solvedBy: 'Rodeo',
            solutionStatus: 'partially_solved',
            frequencySignal: 'unclear',
            painIntensity: 4,
            quoteVerified: true,
          },
        ],
        'extracted',
      ).passed,
    ).toBe(true);
  });

  it('evaluates Test 15 and Test 16', () => {
    expect(
      evaluateGoldenCase(
        'test-15',
        { expectedMinRecords: 1, expectedMaxRecords: 20, expectedQuoteVerified: true },
        [
          {
            authorKey: 'hn:johnny',
            postType: 'advice_thread',
            evidenceVoice: 'builder_pitch',
            painStatement: 'Organizing memory.',
            verbatimQuote: "Use my Johnny.Decimal system. (Disclosure: I'm Johnny.)",
            paySignal: 'builder_claim_only',
            solvedBy: null,
            solutionStatus: 'partially_solved',
            frequencySignal: 'unclear',
            painIntensity: 3,
            quoteVerified: true,
          },
        ],
        'extracted',
      ).passed,
    ).toBe(true);

    expect(
      evaluateGoldenCase(
        'test-16',
        { expectedMinRecords: 0, expectedMaxRecords: 25, expectedQuoteVerified: true },
        [
          {
            authorKey: 'hn:c1',
            postType: 'question',
            evidenceVoice: 'commenter_experience',
            painStatement: 'Context management.',
            verbatimQuote: 'First part of quote ... second part of quote',
            paySignal: 'none',
            solvedBy: null,
            solutionStatus: 'unsolved',
            frequencySignal: 'daily',
            painIntensity: 3,
            quoteVerified: true,
            quoteFragmented: false,
          },
        ],
        'extracted',
      ).passed,
    ).toBe(false);
  });

  it('computes comment-label precision, recall, and product_feedback share', () => {
    const metrics = computeCommentMetrics(
      'v2.1',
      [
        { thread: 'T1', unitIndex: 0, humanPain: 'yes', humanScope: 'market_problem', humanNotes: '' },
        { thread: 'T1', unitIndex: 1, humanPain: 'yes', humanScope: 'market_problem', humanNotes: '' },
        { thread: 'T1', unitIndex: 2, humanPain: 'no', humanScope: 'product_feedback', humanNotes: '' },
      ],
      new Set(['T1::0', 'T1::2']),
    );
    expect(metrics.recall).toBe(0.5);
    expect(metrics.precision).toBe(0.5);
    expect(metrics.productFeedbackShare).toBe(0.5);
    expect(metrics.missed).toEqual([{ thread: 'T1', unitIndex: 1 }]);
    expect(metrics.extra).toEqual([{ thread: 'T1', unitIndex: 2, scope: 'product_feedback' }]);
  });
});
