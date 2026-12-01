import { describe, expect, it, vi } from 'vitest';
import { RedditConnector, parseRedditTarget } from '../connectors/reddit.js';

describe('RedditConnector', () => {
  it('stays disabled when REDDIT_ENABLED is false', async () => {
    const connector = new RedditConnector({
      redditEnabledFlag: false,
      clientId: 'cid',
      clientSecret: 'csec',
    });
    expect(await connector.isEnabled()).toBe(false);
  });

  it('parses subreddit and mode', () => {
    expect(parseRedditTarget('r/SaaS:new')).toEqual({ subreddit: 'SaaS', mode: 'new' });
    expect(parseRedditTarget('bookkeeping')).toEqual({ subreddit: 'bookkeeping', mode: 'top' });
  });

  it('handles 429 Retry-After, normalizes posts, and strips author fields', async () => {
    let listingCalls = 0;
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/api/v1/access_token')) {
        return new Response(JSON.stringify({ access_token: 'tok-123', expires_in: 3600 }), {
          status: 200,
        });
      }
      if (url.includes('/r/SaaS/top.json')) {
        listingCalls += 1;
        if (listingCalls === 1) {
          return new Response('Rate limited', {
            status: 429,
            headers: { 'Retry-After': '0' },
          });
        }
        return new Response(
          JSON.stringify({
            data: {
              children: [
                {
                  data: {
                    id: 'abc123',
                    title: 'Is there a tool for reconciling Stripe fees?',
                    selftext: 'We do this manually every week.',
                    permalink: '/r/SaaS/comments/abc123/reconciling/',
                    subreddit: 'SaaS',
                    author: 'reddit_user_should_be_stripped',
                    score: 19,
                    num_comments: 4,
                    created_utc: 1730000000,
                  },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/comments/abc123.json')) {
        return new Response(
          JSON.stringify([
            {},
            {
              data: {
                children: [
                  {
                    data: {
                      author: 'comment_user_stripped',
                      body: 'We built an internal script.',
                      score: 5,
                    },
                  },
                ],
              },
            },
          ]),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const connector = new RedditConnector({
      fetchFn: fetchMock as unknown as typeof fetch,
      isEnabledFn: async () => true,
      clientId: 'cid',
      clientSecret: 'csec',
    });

    const items = await connector.fetch({
      id: 'red-1',
      sourceName: 'reddit',
      type: 'subreddit',
      value: 'SaaS:top',
    });

    expect(listingCalls).toBe(2);
    expect(items).toHaveLength(1);
    expect(items[0]?.source).toBe('reddit');
    expect(items[0]?.communityLabel).toBe('r/SaaS');
    expect(items[0]?.topComments).toEqual([{ text: 'We built an internal script.', score: 5 }]);
    expect(JSON.stringify(items[0])).not.toContain('reddit_user_should_be_stripped');
    expect(JSON.stringify(items[0])).not.toContain('comment_user_stripped');
  });
});
