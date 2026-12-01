import { Source } from '@painradar/db';
import type { NormalizedItem, TopComment } from '@painradar/shared';
import type { Redis } from 'ioredis';
import { computeContentHash, stripHtmlToText } from '../utils/hash.js';
import type { Connector, WatchTargetInput } from './types.js';

const REDDIT_TOKEN_URL = 'https://www.reddit.com/api/v1/access_token';
const REDDIT_OAUTH_BASE = 'https://oauth.reddit.com';

interface RedditPostData {
  id: string;
  title?: string;
  selftext?: string;
  permalink?: string;
  subreddit?: string;
  score?: number;
  num_comments?: number;
  created_utc?: number;
}

interface RedditListingResponse {
  data?: {
    children?: Array<{ data: RedditPostData }>;
  };
}

interface RedditCommentThing {
  data?: {
    body?: string;
    score?: number;
  };
}

export interface RedditConnectorDeps {
  redis?: Redis;
  fetchFn?: typeof fetch;
  isEnabledFn?: () => Promise<boolean>;
  clientId?: string;
  clientSecret?: string;
  userAgent?: string;
  redditEnabledFlag?: boolean;
}

export function parseRedditTarget(value: string): { subreddit: string; mode: 'top' | 'new' } {
  const [subPart, modePart] = value.split(':');
  const subreddit = (subPart || '').replace(/^r\//i, '').trim();
  const mode = modePart?.trim().toLowerCase() === 'new' ? 'new' : 'top';
  return { subreddit, mode };
}

export class RedditConnector implements Connector {
  public readonly name = 'reddit' as const;
  public readonly rateLimit = {
    maxPerWindow: 30, // Well under 100 req/min limit
    windowMs: 60 * 1000,
  };

  private readonly redis?: Redis;
  private readonly fetchFn: typeof fetch;
  private readonly isEnabledFn?: () => Promise<boolean>;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly userAgent: string;
  private readonly redditEnabledFlag?: boolean;

  private cachedToken: { token: string; expiresAtMs: number } | null = null;

  constructor(deps: RedditConnectorDeps = {}) {
    this.redis = deps.redis;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.isEnabledFn = deps.isEnabledFn;
    this.clientId = deps.clientId ?? process.env.REDDIT_CLIENT_ID ?? '';
    this.clientSecret = deps.clientSecret ?? process.env.REDDIT_CLIENT_SECRET ?? '';
    this.userAgent =
      deps.userAgent ?? process.env.REDDIT_USER_AGENT ?? 'web:painradar:1.0 (by u/painradar)';
    this.redditEnabledFlag = deps.redditEnabledFlag;
  }

  public async isEnabled(): Promise<boolean> {
    if (this.isEnabledFn) return this.isEnabledFn();
    const flagEnabled =
      this.redditEnabledFlag !== undefined
        ? this.redditEnabledFlag
        : process.env.REDDIT_ENABLED === 'true';
    if (!flagEnabled || !this.clientId || !this.clientSecret) {
      return false;
    }
    const src = await Source.findOne({ name: 'reddit' }).lean();
    return Boolean(src?.enabled);
  }

  private async checkRateLimit(): Promise<void> {
    if (!this.redis) return;
    const key = 'ratelimit:connector:reddit';
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.pexpire(key, this.rateLimit.windowMs);
    }
    if (count > this.rateLimit.maxPerWindow) {
      throw new Error('Reddit connector per-minute rate limit reached');
    }
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAtMs - 30_000) {
      return this.cachedToken.token;
    }

    const basicAuth = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    const res = await this.fetchFn(REDDIT_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': this.userAgent,
      },
      body: 'grant_type=client_credentials',
    });

    if (!res.ok) {
      throw new Error(`Reddit OAuth2 token error: ${res.status} ${res.statusText}`);
    }

    const data = (await res.json()) as { access_token: string; expires_in?: number };
    this.cachedToken = {
      token: data.access_token,
      expiresAtMs: Date.now() + (data.expires_in ?? 3600) * 1000,
    };
    return data.access_token;
  }

  private async fetchWithBackoff<T>(url: string): Promise<T> {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await this.checkRateLimit();
      const token = await this.getAccessToken();
      const res = await this.fetchFn(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          'User-Agent': this.userAgent,
          Accept: 'application/json',
        },
      });

      if (res.status === 429 && attempt < maxAttempts) {
        const retryAfterSec = Number(res.headers.get('Retry-After') || '2');
        const jitterMs = Math.floor(Math.random() * 250);
        const delayMs = Math.min(retryAfterSec * 1000 * attempt + jitterMs, 10000);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      if (res.status >= 500 && attempt < maxAttempts) {
        const delayMs = Math.min(1000 * 2 ** (attempt - 1), 8000);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      if (!res.ok) {
        throw new Error(`Reddit API error: ${res.status} ${res.statusText}`);
      }

      return (await res.json()) as T;
    }

    throw new Error('Reddit API retry limit exceeded');
  }

  private async fetchTopComments(subreddit: string, postId: string): Promise<TopComment[]> {
    try {
      const url = `${REDDIT_OAUTH_BASE}/r/${encodeURIComponent(subreddit)}/comments/${encodeURIComponent(
        postId,
      )}.json?limit=10&depth=1&raw_json=1`;
      const listings = await this.fetchWithBackoff<[unknown, { data?: { children?: RedditCommentThing[] } }]>(
        url,
      );
      const commentChildren = listings[1]?.data?.children ?? [];
      return commentChildren
        .map((c) => ({
          text: stripHtmlToText(c.data?.body),
          score: c.data?.score ?? 0,
        }))
        .filter((c) => c.text.length > 0 && c.text !== '[deleted]' && c.text !== '[removed]')
        .slice(0, 10);
    } catch {
      return [];
    }
  }

  public async fetch(target: WatchTargetInput): Promise<NormalizedItem[]> {
    const { subreddit, mode } = parseRedditTarget(target.value);
    if (!subreddit) {
      throw new Error('Invalid subreddit target');
    }

    const query = mode === 'top' ? 't=month&limit=25&raw_json=1' : 'limit=25&raw_json=1';
    const url = `${REDDIT_OAUTH_BASE}/r/${encodeURIComponent(subreddit)}/${mode}.json?${query}`;
    const listing = await this.fetchWithBackoff<RedditListingResponse>(url);

    const now = new Date();
    const items: NormalizedItem[] = [];

    for (const child of listing.data?.children ?? []) {
      const p = child.data;
      const title = stripHtmlToText(p.title);
      const body = stripHtmlToText(p.selftext);
      if (!title && !body) continue;

      const subName = p.subreddit || subreddit;
      const topComments = await this.fetchTopComments(subName, p.id);

      items.push({
        source: 'reddit',
        externalId: p.id,
        url: p.permalink
          ? `https://www.reddit.com${p.permalink}`
          : `https://www.reddit.com/r/${subName}/comments/${p.id}`,
        title,
        body,
        topComments,
        score: p.score ?? 0,
        commentCount: p.num_comments ?? topComments.length,
        createdAtSource: p.created_utc ? new Date(p.created_utc * 1000) : now,
        fetchedAt: now,
        communityLabel: `r/${subName}`,
        contentHash: computeContentHash(title, body),
      });
    }

    return items;
  }
}
