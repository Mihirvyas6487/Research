import { describe, expect, it, vi } from 'vitest';
import { YouTubeConnector } from '../connectors/youtube.js';

const playlistFixture = {
  items: [
    {
      snippet: {
        title: 'Why small business bookkeeping is broken',
        channelTitle: 'SMB Ops',
        resourceId: { videoId: 'vid123' },
      },
    },
  ],
};

const commentsFixture = {
  items: [
    {
      id: 'c1',
      snippet: {
        totalReplyCount: 1,
        topLevelComment: {
          id: 'c1',
          snippet: {
            textOriginal:
              'Every month I waste 4 hours matching Stripe fees against bank deposits manually.',
            authorDisplayName: 'JaneOwner',
            likeCount: 18,
            publishedAt: '2026-12-08T09:00:00Z',
          },
        },
      },
      replies: {
        comments: [
          {
            snippet: {
              textOriginal: 'Same problem with PayPal payouts too.',
              authorDisplayName: 'BobShop',
              likeCount: 3,
            },
          },
        ],
      },
    },
  ],
};

describe('YouTubeConnector', () => {
  it('returns isEnabled=false when YOUTUBE_API_KEY is missing', async () => {
    const connector = new YouTubeConnector({
      apiKey: '',
      isEnabledFn: async () => true,
    });
    expect(await connector.isEnabled()).toBe(false);
  });

  it('fetches channel playlist videos and commentThreads cleanly', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/playlistItems')) {
        return new Response(JSON.stringify(playlistFixture), { status: 200 });
      }
      if (url.includes('/commentThreads')) {
        return new Response(JSON.stringify(commentsFixture), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });

    const connector = new YouTubeConnector({
      apiKey: 'test-key',
      fetchFn: fetchMock as unknown as typeof fetch,
      isEnabledFn: async () => true,
    });

    const items = await connector.fetch({
      id: 't1',
      sourceName: 'youtube',
      type: 'channel',
      value: 'UC123456',
    });

    expect(items).toHaveLength(1);
    expect(items[0]!.source).toBe('youtube');
    expect(items[0]!.url).toBe('https://www.youtube.com/watch?v=vid123&lc=c1');
    expect(items[0]!.score).toBe(18);
    expect(items[0]!.topComments).toHaveLength(1);
  });
});
