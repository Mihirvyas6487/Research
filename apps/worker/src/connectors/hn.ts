import { Source } from '@painradar/db';
import type { NormalizedItem, TopComment } from '@painradar/shared';
import type { Redis } from 'ioredis';
import { computeContentHash, stripHtmlToText } from '../utils/hash.js';
import type { Connector, WatchTargetInput } from './types.js';

const HN_ALGOLIA_BASE = 'https://hn.algolia.com/api/v1';

interface AlgoliaHit {
  objectID: string;
  author?: string | null;
  title?: string | null;
  story_text?: string | null;
  comment_text?: string | null;
  url?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at_i?: number | null;
  _tags?: string[];
}

interface AlgoliaSearchResponse {
  hits: AlgoliaHit[];
}

interface AlgoliaItemChild {
  author?: string | null;
  text?: string | null;
  points?: number | null;
  children?: AlgoliaItemChild[];
}

interface AlgoliaItemResponse {
  id: number;
  author?: string | null;
  title?: string | null;
  text?: string | null;
  children?: AlgoliaItemChild[];
}

export interface HackerNewsConnectorDeps {
  redis?: Redis;
  fetchFn?: typeof fetch;
  isEnabledFn?: () => Promise<boolean>;
}

export class HackerNewsConnector implements Connector {
  public readonly name = 'hn' as const;
  public readonly rateLimit = {
    maxPerWindow: 2000, // Self-imposed cap well under Algolia's 10,000 req/hr
    windowMs: 60 * 60 * 1000,
  };

  private readonly redis?: Redis;
  private readonly fetchFn: typeof fetch;
  private readonly isEnabledFn?: () => Promise<boolean>;

  constructor(deps: HackerNewsConnectorDeps = {}) {
    this.redis = deps.redis;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.isEnabledFn = deps.isEnabledFn;
  }

  public async isEnabled(): Promise<boolean> {
    if (this.isEnabledFn) return this.isEnabledFn();
    const src = await Source.findOne({ name: 'hn' }).lean();
    return Boolean(src?.enabled);
  }

  private async checkRateLimit(): Promise<void> {
    if (!this.redis) return;
    const key = 'ratelimit:connector:hn';
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.pexpire(key, this.rateLimit.windowMs);
    }
    if (count > this.rateLimit.maxPerWindow) {
      throw new Error('HN connector self-imposed hourly rate limit reached');
    }
  }

  private async fetchJson<T>(url: string, cacheKey?: string): Promise<T> {
    if (cacheKey && this.redis) {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        return JSON.parse(cached) as T;
      }
    }

    await this.checkRateLimit();
    const res = await this.fetchFn(url, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HN Algolia API error: ${res.status} ${res.statusText}`);
    }
    const data = (await res.json()) as T;

    if (cacheKey && this.redis) {
      await this.redis.set(cacheKey, JSON.stringify(data), 'EX', 600);
    }
    return data;
  }

  private async fetchTopComments(storyId: string): Promise<TopComment[]> {
    try {
      const item = await this.fetchJson<AlgoliaItemResponse>(
        `${HN_ALGOLIA_BASE}/items/${encodeURIComponent(storyId)}`,
        `hn:item:${storyId}`,
      );
      const children = item.children ?? [];
      return children
        .map((c) => ({
          text: stripHtmlToText(c.text),
          score: c.points ?? 0,
          authorHandle: c.author?.trim() || null,
        }))
        .filter((c) => c.text.length > 0)
        .slice(0, 10);
    } catch {
      return [];
    }
  }

  public async fetch(target: WatchTargetInput, since?: Date): Promise<NormalizedItem[]> {
    const params = new URLSearchParams({
      hitsPerPage: '30',
    });

    if (target.type === 'tag') {
      params.set('tags', target.value);
    } else {
      params.set('query', target.value);
      params.set('tags', '(story,ask_hn)');
    }

    if (since) {
      const sinceSec = Math.floor(since.getTime() / 1000);
      params.set('numericFilters', `created_at_i>${sinceSec}`);
    }

    const searchUrl = `${HN_ALGOLIA_BASE}/search_by_date?${params.toString()}`;
    const response = await this.fetchJson<AlgoliaSearchResponse>(searchUrl);

    const now = new Date();
    const items: NormalizedItem[] = [];

    for (const hit of response.hits) {
      const externalId = hit.objectID;
      const title = stripHtmlToText(hit.title);
      const body = stripHtmlToText(hit.story_text || hit.comment_text);
      if (!title && !body) continue;

      const topComments = await this.fetchTopComments(externalId);
      const createdAtSource = hit.created_at_i ? new Date(hit.created_at_i * 1000) : now;
      const communityLabel = hit._tags?.includes('ask_hn') ? 'ask_hn' : target.value;

      items.push({
        source: 'hn',
        externalId,
        url: hit.url || `https://news.ycombinator.com/item?id=${externalId}`,
        title,
        body,
        authorHandle: hit.author?.trim() || null,
        isPrivate: false,
        topComments,
        score: hit.points ?? 0,
        commentCount: hit.num_comments ?? topComments.length,
        createdAtSource,
        fetchedAt: now,
        communityLabel,
        contentHash: computeContentHash(title, body),
      });
    }

    return items;
  }
}
