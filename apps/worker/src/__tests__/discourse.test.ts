import { describe, expect, it, vi } from 'vitest';
import {
  DiscourseConnector,
  normalizeDiscourseEndpoint,
  parseRssFeedItems,
} from '../connectors/discourse.js';

const latestJsonFixture = {
  topic_list: {
    topics: [
      {
        id: 901,
        title: 'Shopify payout reconciliation takes hours manually',
        slug: 'shopify-payout-reconciliation',
        posts_count: 3,
        like_count: 14,
        created_at: '2026-12-08T08:00:00Z',
      },
    ],
  },
};

const topicDetailFixture = {
  id: 901,
  post_stream: {
    posts: [
      {
        id: 1,
        username: 'merchant_owner',
        cooked: '<p>We export CSVs every Friday because native reports miss fee splits.</p>',
        like_count: 5,
      },
      {
        id: 2,
        username: 'ops_lead',
        cooked: '<p>Same issue here, would gladly pay for an automated sync.</p>',
        like_count: 7,
      },
    ],
  },
};

describe('DiscourseConnector', () => {
  it('normalizes Discourse JSON and Khoros/forum RSS URLs', () => {
    expect(normalizeDiscourseEndpoint('https://community.shopify.com/latest.json')).toMatchObject({
      kind: 'json',
      communityLabel: 'discourse:community.shopify.com',
    });
    expect(
      normalizeDiscourseEndpoint('rss:https://community.magento.com/t5/bg-p/rss/board-id/questions'),
    ).toMatchObject({
      kind: 'rss',
      communityLabel: 'forum:community.magento.com',
    });
  });

  it('fetches Discourse topic list and hydrates post body and topComments', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/latest.json')) {
        return new Response(JSON.stringify(latestJsonFixture), { status: 200 });
      }
      if (url.endsWith('/t/901.json')) {
        return new Response(JSON.stringify(topicDetailFixture), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });

    const connector = new DiscourseConnector({
      fetchFn: fetchMock as unknown as typeof fetch,
      isEnabledFn: async () => true,
    });

    const items = await connector.fetch({
      id: 't1',
      sourceName: 'discourse',
      type: 'forum',
      value: 'https://community.shopify.com/latest.json',
    });

    expect(items).toHaveLength(1);
    expect(items[0]!.source).toBe('discourse');
    expect(items[0]!.externalId).toBe('community.shopify.com:901');
    expect(items[0]!.body).toContain('native reports miss fee splits');
    expect(items[0]!.topComments).toHaveLength(1);
    expect(items[0]!.commentCount).toBe(2);
  });

  it('parses RSS feed items for Khoros/Magento boards', () => {
    const rss = `<rss><channel><item>
      <title>Checkout tax calculation bug</title>
      <link>https://community.magento.com/t5/questions/m-p/123</link>
      <guid>mag-123</guid>
      <description><![CDATA[<p>Multi-warehouse tax rates break on B2B orders.</p>]]></description>
      <pubDate>Tue, 08 Dec 2026 10:00:00 GMT</pubDate>
    </item></channel></rss>`;

    const items = parseRssFeedItems(rss, 'forum:community.magento.com');
    expect(items).toHaveLength(1);
    expect(items[0]!.externalId).toBe('mag-123');
    expect(items[0]!.body).toContain('Multi-warehouse tax rates break');
  });
});
