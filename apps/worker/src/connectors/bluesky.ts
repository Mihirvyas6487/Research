import { Source, WatchTarget } from '@painradar/db';
import type { NormalizedItem } from '@painradar/shared';
import type { Redis } from 'ioredis';
import { computeContentHash, stripHtmlToText } from '../utils/hash.js';
import type { Connector, WatchTargetInput } from './types.js';

const BSKY_PUBLIC_SEARCH = 'https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts';

export const DEFAULT_BLUESKY_TARGETS: Array<{
  value: string;
  enabled: boolean;
  frequencyMinutes: number;
}> = [
  { value: 'why is there no app', enabled: true, frequencyMinutes: 360 },
  { value: 'hate paying for', enabled: true, frequencyMinutes: 360 },
  { value: 'tracking in a spreadsheet', enabled: true, frequencyMinutes: 360 },
  { value: 'customer support nightmare', enabled: false, frequencyMinutes: 360 },
];

export async function ensureDefaultBlueskyTargets(): Promise<void> {
  for (const t of DEFAULT_BLUESKY_TARGETS) {
    await WatchTarget.updateOne(
      { sourceName: 'bluesky', type: 'keyword', value: t.value },
      {
        $setOnInsert: {
          sourceName: 'bluesky',
          type: 'keyword',
          value: t.value,
          enabled: t.enabled,
          frequencyMinutes: t.frequencyMinutes,
        },
      },
      { upsert: true },
    );
  }
}

interface BlueskyPostView {
  uri?: string;
  cid?: string;
  author?: {
    did?: string;
    handle?: string;
    displayName?: string;
  };
  record?: {
    text?: string;
    createdAt?: string;
  };
  replyCount?: number;
  repostCount?: number;
  likeCount?: number;
  indexedAt?: string;
}

interface BlueskySearchResponse {
  posts?: BlueskyPostView[];
}

export function atUriToBskyUrl(uri: string, handle?: string | null): string {
  const match = uri.match(/^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/);
  if (!match) return 'https://bsky.app';
  const actor = handle || match[1]!;
  return `https://bsky.app/profile/${encodeURIComponent(actor)}/post/${encodeURIComponent(match[2]!)}`;
}

export interface BlueskyConnectorDeps {
  redis?: Redis;
  fetchFn?: typeof fetch;
  isEnabledFn?: () => Promise<boolean>;
}

/**
 * Fetches public Bluesky posts via the unauthenticated `app.bsky.feed.searchPosts` XRPC API.
 */
export class BlueskyConnector implements Connector {
  public readonly name = 'bluesky' as const;
  public readonly rateLimit = {
    maxPerWindow: 600, // Well under Bluesky's 3,000 req / 5 min IP cap
    windowMs: 5 * 60 * 1000,
  };

  private readonly redis?: Redis;
  private readonly fetchFn: typeof fetch;
  private readonly isEnabledFn?: () => Promise<boolean>;

  constructor(deps: BlueskyConnectorDeps = {}) {
    this.redis = deps.redis;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.isEnabledFn = deps.isEnabledFn;
  }

  public async isEnabled(): Promise<boolean> {
    if (this.isEnabledFn) return this.isEnabledFn();
    const src = await Source.findOne({ name: 'bluesky' }).lean();
    return Boolean(src?.enabled);
  }

  private async checkRateLimit(): Promise<void> {
    if (!this.redis) return;
    const key = 'ratelimit:connector:bluesky';
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.pexpire(key, this.rateLimit.windowMs);
    }
    if (count > this.rateLimit.maxPerWindow) {
      throw new Error('Bluesky connector 5-minute rate limit reached');
    }
  }

  public async fetch(target: WatchTargetInput, since?: Date): Promise<NormalizedItem[]> {
    await this.checkRateLimit();

    const params = new URLSearchParams({
      q: target.value.trim(),
      sort: 'latest',
      limit: '50',
    });
    if (since) {
      params.set('since', since.toISOString());
    }

    const res = await this.fetchFn(`${BSKY_PUBLIC_SEARCH}?${params.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Bluesky API error: ${res.status} ${res.statusText}`);
    }

    const data = (await res.json()) as BlueskySearchResponse;
    const fetchedAt = new Date();
    const items: NormalizedItem[] = [];

    for (const post of data.posts ?? []) {
      const uri = post.uri?.trim();
      const text = stripHtmlToText(post.record?.text || '');
      if (!uri || !text) continue;

      const dateStr = post.record?.createdAt || post.indexedAt;
      const createdAtSource = dateStr ? new Date(dateStr) : fetchedAt;
      if (since && createdAtSource <= since) continue;

      const handle = post.author?.handle?.trim() || null;
      const firstLine = text.split('\n')[0]?.slice(0, 120) || 'Bluesky Post';

      items.push({
        source: 'bluesky',
        externalId: uri,
        url: atUriToBskyUrl(uri, handle),
        title: firstLine,
        body: text,
        authorHandle: handle,
        isPrivate: false,
        topComments: [],
        score: (post.likeCount ?? 0) + (post.repostCount ?? 0),
        commentCount: post.replyCount ?? 0,
        createdAtSource,
        fetchedAt,
        communityLabel: `bluesky:${target.value.trim()}`,
        contentHash: computeContentHash(firstLine, text),
      });
    }

    return items;
  }
}
