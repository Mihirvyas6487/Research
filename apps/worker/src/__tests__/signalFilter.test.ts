import { describe, expect, it } from 'vitest';
import { evaluateSignal, type FilterSettingsInput } from '../filter/signalFilter.js';

const baseSettings: FilterSettingsInput = {
  signalScoreMin: 3.0,
  maxItemAgeDays: 30,
  signalPhrases: ['is there a tool', 'we do this manually', 'frustrated with'],
  blocklistedCommunities: ['spam_sub'],
};

describe('evaluateSignal', () => {
  const now = new Date('2026-12-01T12:00:00.000Z');

  it('routes high-signal items to queued_for_extraction', () => {
    const result = evaluateSignal(
      {
        title: 'Is there a tool for reconciling invoices?',
        body: 'We do this manually every Friday and it is painful.',
        topComments: [{ text: 'Same here, very frustrated with current options.', score: 5 }],
        score: 25,
        commentCount: 12,
        createdAtSource: new Date('2026-11-30T12:00:00.000Z'),
        communityLabel: 'ask_hn',
      },
      baseSettings,
      now,
    );

    expect(result.excluded).toBe(false);
    expect(result.signalMatches).toEqual([
      'is there a tool',
      'we do this manually',
      'frustrated with',
    ]);
    expect(result.signalScore).toBeGreaterThanOrEqual(3.0);
    expect(result.status).toBe('queued_for_extraction');
  });

  it('marks low-signal items as filtered_out', () => {
    const result = evaluateSignal(
      {
        title: 'Interesting article on compilers',
        body: 'Just sharing a neat blog post.',
        topComments: [],
        score: 2,
        commentCount: 0,
        createdAtSource: new Date('2026-11-30T12:00:00.000Z'),
        communityLabel: 'hn',
      },
      baseSettings,
      now,
    );

    expect(result.excluded).toBe(false);
    expect(result.status).toBe('filtered_out');
    expect(result.signalScore).toBeLessThan(3.0);
  });

  it('excludes items older than maxItemAgeDays', () => {
    const result = evaluateSignal(
      {
        title: 'Is there a tool?',
        body: 'Old post',
        topComments: [],
        score: 100,
        commentCount: 50,
        createdAtSource: new Date('2026-09-01T12:00:00.000Z'),
        communityLabel: 'ask_hn',
      },
      baseSettings,
      now,
    );

    expect(result.excluded).toBe(true);
    expect(result.exclusionReason).toBe('max_age_exceeded');
    expect(result.status).toBe('filtered_out');
  });

  it('excludes blocklisted communities and spam', () => {
    const blocklisted = evaluateSignal(
      {
        title: 'Is there a tool?',
        body: 'Test',
        topComments: [],
        score: 50,
        commentCount: 10,
        createdAtSource: now,
        communityLabel: 'spam_sub',
      },
      baseSettings,
      now,
    );
    expect(blocklisted.excluded).toBe(true);
    expect(blocklisted.exclusionReason).toBe('blocklisted_community');

    const spam = evaluateSignal(
      {
        title: 'Use promo code SAVE50 and buy now!',
        body: 'Limited time offer',
        topComments: [],
        score: 50,
        commentCount: 10,
        createdAtSource: now,
        communityLabel: 'ask_hn',
      },
      baseSettings,
      now,
    );
    expect(spam.excluded).toBe(true);
    expect(spam.exclusionReason).toBe('spam_or_self_promo');
  });
});
