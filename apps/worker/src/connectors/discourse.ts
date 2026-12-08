import { Source, WatchTarget } from '@painradar/db';
import type { NormalizedItem, TopComment } from '@painradar/shared';
import type { Redis } from 'ioredis';
import { computeContentHash, stripHtmlToText } from '../utils/hash.js';
import type { Connector, WatchTargetInput } from './types.js';

const USER_AGENT = 'PainRadar/1.0 (https://github.com/painradar; read-only research)';
const MAX_TOPICS_WITH_POSTS = 5;

export const DEFAULT_DISCOURSE_TARGETS: Array<{
  value: string;
  enabled: boolean;
  frequencyMinutes: number;
}> = [
  { value: 'https://community.shopify.com/latest.json', enabled: true, frequencyMinutes: 720 },
  {
    value: 'https://community.shopify.com/search.json?q=manual%20workaround',
    enabled: true,
    frequencyMinutes: 720,
  },
  { value: 'https://community.n8n.io/latest.json', enabled: true, frequencyMinutes: 720 },
  { value: 'https://forum.mage-os.org/latest.json', enabled: false, frequencyMinutes: 720 },
  {
    value: 'https://community.home-assistant.io/latest.json',
    enabled: false,
    frequencyMinutes: 720,
  },
];

export async function ensureDefaultDiscourseTargets(): Promise<void> {
  for (const t of DEFAULT_DISCOURSE_TARGETS) {
    await WatchTarget.updateOne(
      { sourceName: 'discourse', type: 'forum', value: t.value },
      {
        $setOnInsert: {
          sourceName: 'discourse',
          type: 'forum',
          value: t.value,
          enabled: t.enabled,
          frequencyMinutes: t.frequencyMinutes,
        },
      },
      { upsert: true },
    );
  }
}

interface DiscourseTopic {
  id: number;
  title?: string;
  slug?: string;
  posts_count?: number;
  reply_count?: number;
  like_count?: number;
  created_at?: string;
  last_posted_at?: string;
  excerpt?: string;
}

interface DiscoursePost {
  id: number;
  username?: string;
  cooked?: string;
  score?: number;
  like_count?: number;
  post_number?: number;
}

interface DiscourseListResponse {
  topic_list?: {
    topics?: DiscourseTopic[];
  };
  topics?: DiscourseTopic[];
  posts?: Array<{
    id: number;
    topic_id: number;
    username?: string;
    blurb?: string;
    created_at?: string;
    like_count?: number;
  }>;
}

interface DiscourseTopicDetailResponse {
  id: number;
  title?: string;
  slug?: string;
  like_count?: number;
  posts_count?: number;
  created_at?: string;
  post_stream?: {
    posts?: DiscoursePost[];
  };
}

export interface DiscourseConnectorDeps {
  redis?: Redis;
  fetchFn?: typeof fetch;
  isEnabledFn?: () => Promise<boolean>;
}

export function normalizeDiscourseEndpoint(rawValue: string): {
  kind: 'rss' | 'json';
  baseUrl: string;
  endpointUrl: string;
  communityLabel: string;
} {
  const trimmed = rawValue.trim().replace(/^rss:/i, '');
  const parsed = new URL(trimmed);
  const baseUrl = `${parsed.protocol}//${parsed.host}`;
  const isRss =
    rawValue.trim().toLowerCase().startsWith('rss:') ||
    /\/rss\b|\.rss$|\.xml$/i.test(parsed.pathname);

  if (isRss) {
    return {
      kind: 'rss',
      baseUrl,
      endpointUrl: parsed.toString(),
      communityLabel: `forum:${parsed.host}`,
    };
  }

  let endpointUrl = parsed.toString();
  if (!parsed.pathname.endsWith('.json')) {
    const path = parsed.pathname === '/' ? '/latest.json' : `${parsed.pathname.replace(/\/$/, '')}.json`;
    endpointUrl = `${baseUrl}${path}${parsed.search}`;
  }

  return {
    kind: 'json',
    baseUrl,
    endpointUrl,
    communityLabel: `discourse:${parsed.host}`,
  };
}

function extractXmlTag(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  if (!match?.[1]) return '';
  return match[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1').trim();
}

export function parseRssFeedItems(
  xml: string,
  communityLabel: string,
  since?: Date,
): NormalizedItem[] {
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  const fetchedAt = new Date();
  const items: NormalizedItem[] = [];

  for (const block of itemMatches) {
    const title = stripHtmlToText(extractXmlTag(block, 'title'));
    const link = extractXmlTag(block, 'link');
    const guid = extractXmlTag(block, 'guid') || link;
    const description = stripHtmlToText(
      extractXmlTag(block, 'content:encoded') || extractXmlTag(block, 'description'),
    );
    const pubDateRaw = extractXmlTag(block, 'pubDate');
    const author = stripHtmlToText(
      extractXmlTag(block, 'dc:creator') || extractXmlTag(block, 'author'),
    );
    const createdAtSource = pubDateRaw ? new Date(pubDateRaw) : fetchedAt;

    if (!guid || !link || (!title && !description)) continue;
    if (since && createdAtSource <= since) continue;

    items.push({
      source: 'discourse',
      externalId: guid,
      url: link,
      title,
      body: description,
      authorHandle: author || null,
      isPrivate: false,
      topComments: [],
      score: 0,
      commentCount: 0,
      createdAtSource,
      fetchedAt,
      communityLabel,
      contentHash: computeContentHash(title, description),
    });
  }

  return items;
}

/**
 * Reads public Discourse `.json` forums (e.g. Shopify Community, Mage-OS, n8n)
 * and public board RSS feeds (e.g. Khoros/Magento boards).
 */
export class DiscourseConnector implements Connector {
  public readonly name = 'discourse' as const;
  public readonly rateLimit = {
    maxPerWindow: 120,
    windowMs: 60 * 60 * 1000,
  };

  private readonly redis?: Redis;
  private readonly fetchFn: typeof fetch;
  private readonly isEnabledFn?: () => Promise<boolean>;

  constructor(deps: DiscourseConnectorDeps = {}) {
    this.redis = deps.redis;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.isEnabledFn = deps.isEnabledFn;
  }

  public async isEnabled(): Promise<boolean> {
    if (this.isEnabledFn) return this.isEnabledFn();
    const src = await Source.findOne({ name: 'discourse' }).lean();
    return Boolean(src?.enabled);
  }

  private async checkRateLimit(host: string): Promise<void> {
    if (!this.redis) return;
    const key = `ratelimit:connector:discourse:${host}`;
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.pexpire(key, this.rateLimit.windowMs);
    }
    if (count > this.rateLimit.maxPerWindow) {
      throw new Error(`Discourse connector hourly rate limit reached for ${host}`);
    }
  }

  private async fetchText(url: string, accept: string, host: string): Promise<string> {
    await this.checkRateLimit(host);
    const res = await this.fetchFn(url, {
      headers: {
        Accept: accept,
        'User-Agent': USER_AGENT,
      },
    });
    if (!res.ok) {
      throw new Error(`Discourse/Forum API error (${host}): ${res.status} ${res.statusText}`);
    }
    return res.text();
  }

  public async fetch(target: WatchTargetInput, since?: Date): Promise<NormalizedItem[]> {
    const { kind, baseUrl, endpointUrl, communityLabel } = normalizeDiscourseEndpoint(target.value);
    const host = new URL(baseUrl).host;

    if (kind === 'rss') {
      const xml = await this.fetchText(endpointUrl, 'application/rss+xml, application/xml, text/xml', host);
      return parseRssFeedItems(xml, communityLabel, since);
    }

    const rawJson = await this.fetchText(endpointUrl, 'application/json', host);
    const listData = JSON.parse(rawJson) as DiscourseListResponse;
    const topics = listData.topic_list?.topics ?? listData.topics ?? [];
    const fetchedAt = new Date();
    const items: NormalizedItem[] = [];
    const seenTopicIds = new Set<number>();

    const candidates = topics.slice(0, MAX_TOPICS_WITH_POSTS);
    for (const topic of candidates) {
      if (!topic.id || seenTopicIds.has(topic.id)) continue;
      seenTopicIds.add(topic.id);

      const createdAtSource = topic.created_at
        ? new Date(topic.created_at)
        : topic.last_posted_at
          ? new Date(topic.last_posted_at)
          : fetchedAt;
      if (since && createdAtSource <= since) continue;

      let body = stripHtmlToText(topic.excerpt || '');
      let authorHandle: string | null = null;
      let topComments: TopComment[] = [];

      try {
        const detailUrl = `${baseUrl}/t/${topic.id}.json`;
        const detailRaw = await this.fetchText(detailUrl, 'application/json', host);
        const detail = JSON.parse(detailRaw) as DiscourseTopicDetailResponse;
        const posts = detail.post_stream?.posts ?? [];
        if (posts[0]) {
          body = stripHtmlToText(posts[0].cooked || body);
          authorHandle = posts[0].username ?? null;
        }
        topComments = posts
          .slice(1, 5)
          .map((p) => ({
            text: stripHtmlToText(p.cooked || ''),
            score: p.like_count ?? p.score ?? 0,
            authorHandle: p.username ?? null,
          }))
          .filter((c) => c.text.length > 0);
      } catch {
        // Fall back to search/list excerpt if topic detail is throttled
      }

      const title = stripHtmlToText(topic.title || '');
      if (!title && !body) continue;

      const slug = topic.slug || 'topic';
      items.push({
        source: 'discourse',
        externalId: `${host}:${topic.id}`,
        url: `${baseUrl}/t/${encodeURIComponent(slug)}/${topic.id}`,
        title,
        body,
        authorHandle,
        isPrivate: false,
        topComments,
        score: topic.like_count ?? 0,
        commentCount: Math.max(0, (topic.posts_count ?? 1) - 1),
        createdAtSource,
        fetchedAt,
        communityLabel,
        contentHash: computeContentHash(title, body),
      });
    }

    return items;
  }
}
