import { describe, expect, it, vi } from 'vitest';
import {
  AppStoreConnector,
  isQualityComplaintReview,
  parseAppStoreTarget,
} from '../connectors/appstore.js';

const lookupFixture = {
  results: [
    {
      trackName: 'QuickBooks Accounting',
      primaryGenreName: 'Finance',
    },
  ],
};

const appleRssFixture = {
  feed: {
    title: { label: '' },
    entry: [
      {
        id: { label: 'rev-5star' },
        updated: { label: '2026-12-07T10:00:00Z' },
        title: { label: 'Love it!' },
        content: { label: 'Works great for my small business invoicing and daily accounting needs.' },
        author: { name: { label: 'HappyUser' } },
        'im:rating': { label: '5' },
        'im:voteSum': { label: '1' },
      },
      {
        id: { label: 'rev-junk' },
        updated: { label: '2026-12-08T09:00:00Z' },
        title: { label: 'Absolute trash' },
        content: { label: 'This app is horrible, theft, good luck.' },
        author: { name: { label: 'AngryUser' } },
        'im:rating': { label: '1' },
        'im:voteSum': { label: '0' },
      },
      {
        id: { label: 'rev-1star-good' },
        updated: { label: '2026-12-08T10:00:00Z' },
        title: { label: 'Bank sync & estimates keep breaking' },
        content: {
          label:
            'Every week my bank feed disconnects &amp; duplicates invoices, and estimates fail to save when emailing them out to clients manually.',
        },
        author: { name: { label: 'FrustratedBiz' } },
        link: { attributes: { href: 'https://apps.apple.com/us/review/id584606479?id=rev-1star-good' } },
        'im:rating': { label: '1' },
        'im:voteSum': { label: '9' },
      },
    ],
  },
};

describe('AppStoreConnector', () => {
  it('parses country, appId, and optional maxRating targets', () => {
    expect(parseAppStoreTarget('us:584606479')).toEqual({
      country: 'us',
      appId: '584606479',
      maxRating: 2,
    });
    expect(parseAppStoreTarget('gb:123456:maxRating=3')).toEqual({
      country: 'gb',
      appId: '123456',
      maxRating: 3,
    });
  });

  it('rejects short generic rants and accepts detailed workflow complaints', () => {
    expect(isQualityComplaintReview('Absolute trash', 'This app is horrible.')).toBe(false);
    expect(
      isQualityComplaintReview(
        'Bank sync broken',
        'Every week my bank feed disconnects and duplicates invoices, forcing me to reconcile transactions manually in spreadsheets.',
      ),
    ).toBe(true);
  });

  it('resolves real app name via lookup, drops junk rants, and keeps detailed 1-2 star complaints', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/lookup?')) {
        return new Response(JSON.stringify(lookupFixture), { status: 200 });
      }
      if (url.includes('/page=1/')) {
        return new Response(JSON.stringify(appleRssFixture), { status: 200 });
      }
      return new Response(JSON.stringify({ feed: { entry: [] } }), { status: 200 });
    });

    const connector = new AppStoreConnector({
      fetchFn: fetchMock as unknown as typeof fetch,
      isEnabledFn: async () => true,
    });

    const items = await connector.fetch({
      id: 't1',
      sourceName: 'appstore',
      type: 'app',
      value: 'us:584606479',
    });

    expect(items).toHaveLength(1);
    expect(items[0]!.source).toBe('appstore');
    expect(items[0]!.externalId).toBe('rev-1star-good');
    expect(items[0]!.title).toBe(
      '[QuickBooks Accounting (Finance) · ★1] Bank sync & estimates keep breaking',
    );
    expect(items[0]!.body).toContain('[App: QuickBooks Accounting | Category: Finance]');
    expect(items[0]!.body).toContain('duplicates invoices');
    expect(items[0]!.score).toBe(9);
    expect(items[0]!.communityLabel).toBe('appstore:QuickBooks Accounting');
  });
});
