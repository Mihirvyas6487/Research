import { describe, expect, it, vi } from 'vitest';
import { HackerNewsConnector } from '../connectors/hn.js';

const algoliaSearchFixture = {
  hits: [
    {
      objectID: '41000001',
      title: 'Ask HN: Is there a tool for reconciling Stripe payouts?',
      story_text: 'We do this manually every week &amp; it takes 3 hours.<p>Any tips?',
      url: null,
      author: 'some_hn_user_should_not_be_stored',
      points: 42,
      num_comments: 15,
      created_at_i: 1730000000,
      _tags: ['story', 'ask_hn'],
    },
  ],
};

const algoliaItemFixture = {
  id: 41000001,
  children: [
    {
      author: 'commenter_1',
      text: '<p>We built a quick script because nothing else worked.</p>',
      points: 12,
    },
    {
      author: 'commenter_2',
      text: '',
      points: 1,
    },
  ],
};

describe('HackerNewsConnector', () => {
  it('normalizes Ask HN stories, strips HTML, and never stores author usernames', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/search_by_date')) {
        return new Response(JSON.stringify(algoliaSearchFixture), { status: 200 });
      }
      if (url.includes('/items/41000001')) {
        return new Response(JSON.stringify(algoliaItemFixture), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });

    const connector = new HackerNewsConnector({
      fetchFn: fetchMock as unknown as typeof fetch,
      isEnabledFn: async () => true,
    });

    const items = await connector.fetch({
      id: 'target-1',
      sourceName: 'hn',
      type: 'tag',
      value: 'ask_hn',
    });

    expect(items).toHaveLength(1);
    const item = items[0]!;
    expect(item.source).toBe('hn');
    expect(item.externalId).toBe('41000001');
    expect(item.url).toBe('https://news.ycombinator.com/item?id=41000001');
    expect(item.body).toContain('We do this manually every week & it takes 3 hours.');
    expect(item.topComments).toEqual([
      { text: 'We built a quick script because nothing else worked.', score: 12 },
    ]);
    expect(item.communityLabel).toBe('ask_hn');
    expect(item.contentHash).toMatch(/^[a-f0-9]{64}$/);

    // Privacy check: no author fields anywhere
    const serialized = JSON.stringify(item);
    expect(serialized).not.toContain('some_hn_user_should_not_be_stored');
    expect(serialized).not.toContain('commenter_1');
  });
});
