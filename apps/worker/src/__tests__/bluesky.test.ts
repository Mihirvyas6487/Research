import { describe, expect, it, vi } from 'vitest';
import { BlueskyConnector, atUriToBskyUrl } from '../connectors/bluesky.js';

const bskyFixture = {
  posts: [
    {
      uri: 'at://did:plc:abc123/app.bsky.feed.post/3kxyz',
      author: {
        did: 'did:plc:abc123',
        handle: 'smallbiz.bsky.social',
      },
      record: {
        text: 'Why is there no simple app for tracking split contractor reimbursements without an ERP?',
        createdAt: '2026-12-08T11:00:00Z',
      },
      replyCount: 4,
      repostCount: 2,
      likeCount: 11,
    },
  ],
};

describe('BlueskyConnector', () => {
  it('converts AT-URI to public bsky.app URL', () => {
    expect(
      atUriToBskyUrl('at://did:plc:abc123/app.bsky.feed.post/3kxyz', 'smallbiz.bsky.social'),
    ).toBe('https://bsky.app/profile/smallbiz.bsky.social/post/3kxyz');
  });

  it('fetches and normalizes searchPosts results', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      expect(url).toContain('app.bsky.feed.searchPosts');
      return new Response(JSON.stringify(bskyFixture), { status: 200 });
    });

    const connector = new BlueskyConnector({
      fetchFn: fetchMock as unknown as typeof fetch,
      isEnabledFn: async () => true,
    });

    const items = await connector.fetch({
      id: 't1',
      sourceName: 'bluesky',
      type: 'keyword',
      value: 'why is there no app',
    });

    expect(items).toHaveLength(1);
    expect(items[0]!.source).toBe('bluesky');
    expect(items[0]!.url).toBe('https://bsky.app/profile/smallbiz.bsky.social/post/3kxyz');
    expect(items[0]!.score).toBe(13);
    expect(items[0]!.commentCount).toBe(4);
  });

  it('authenticates with BLUESKY_HANDLE and BLUESKY_APP_PASSWORD when provided', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('com.atproto.server.createSession')) {
        return new Response(JSON.stringify({ accessJwt: 'jwt-123' }), { status: 200 });
      }
      expect(url).toContain('https://bsky.social/xrpc/app.bsky.feed.searchPosts');
      expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer jwt-123');
      return new Response(JSON.stringify(bskyFixture), { status: 200 });
    });

    const connector = new BlueskyConnector({
      handle: 'founder.bsky.social',
      appPassword: 'app-pw-123',
      fetchFn: fetchMock as unknown as typeof fetch,
      isEnabledFn: async () => true,
    });

    const items = await connector.fetch({
      id: 't1',
      sourceName: 'bluesky',
      type: 'keyword',
      value: 'why is there no app',
    });

    expect(items).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
