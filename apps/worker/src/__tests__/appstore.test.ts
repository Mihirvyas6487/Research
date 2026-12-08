import { describe, expect, it, vi } from 'vitest';
import { AppStoreConnector, parseAppStoreTarget } from '../connectors/appstore.js';

const appleRssFixture = {
  feed: {
    title: { label: 'iTunes Store: QuickBooks Accounting Customer Reviews' },
    entry: [
      {
        id: { label: 'rev-5star' },
        updated: { label: '2026-12-07T10:00:00Z' },
        title: { label: 'Love it!' },
        content: { label: 'Works great' },
        author: { name: { label: 'HappyUser' } },
        'im:rating': { label: '5' },
        'im:voteSum': { label: '1' },
      },
      {
        id: { label: 'rev-1star' },
        updated: { label: '2026-12-08T10:00:00Z' },
        title: { label: 'Bank sync keeps breaking' },
        content: { label: 'Every week my bank feed disconnects &amp; duplicates invoices.' },
        author: { name: { label: 'FrustratedBiz' } },
        link: { attributes: { href: 'https://apps.apple.com/us/review/id584606479?id=rev-1star' } },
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

  it('filters to low-rating reviews (1-2 stars) and normalizes fields', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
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
    expect(items[0]!.externalId).toBe('rev-1star');
    expect(items[0]!.title).toContain('★1');
    expect(items[0]!.body).toContain('& duplicates invoices');
    expect(items[0]!.score).toBe(9);
    expect(items[0]!.communityLabel).toBe('appstore:QuickBooks Accounting');
  });
});
