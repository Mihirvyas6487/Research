import { Source, WatchTarget } from '@painradar/db';
import type { NormalizedItem } from '@painradar/shared';
import type { Redis } from 'ioredis';
import { computeContentHash, stripHtmlToText } from '../utils/hash.js';
import type { Connector, WatchTargetInput } from './types.js';

const ITUNES_RSS_BASE = 'https://itunes.apple.com';
const MAX_PAGES = 3;
const MAX_ITEMS_PER_RUN = 15;
const MIN_BODY_CHARS = 90;
const MIN_BODY_WORDS = 15;

const WORKFLOW_SIGNAL_REGEX =
  /\b(manual|manually|export|import|sync|syncing|invoice|invoices|estimate|estimates|report|reports|receipt|receipts|billing|charge|charged|subscription|cancel|support|customer service|missing|feature|need|wish|tried|switched|alternative|hours|minutes|workaround|instead of|can't even|cannot|unable to|payroll|mileage|tax|taxes|bank|account|deposit|payout|refund|appointment|schedule|inventory|checkout|budget|workflow|save|email)\b/i;

export interface AppMetadata {
  trackName: string;
  primaryGenreName?: string;
}

export function isQualityComplaintReview(rawTitle: string, body: string): boolean {
  const cleanBody = body.trim();
  if (cleanBody.length < MIN_BODY_CHARS) return false;
  const wordCount = cleanBody.split(/\s+/).filter(Boolean).length;
  if (wordCount < MIN_BODY_WORDS) return false;
  return WORKFLOW_SIGNAL_REGEX.test(`${rawTitle}\n${cleanBody}`);
}

export const DEFAULT_APPSTORE_TARGETS: Array<{
  value: string;
  enabled: boolean;
  frequencyMinutes: number;
}> = [
  { value: 'us:584606479', enabled: true, frequencyMinutes: 720 }, // QuickBooks Accounting
  { value: 'us:335393788', enabled: true, frequencyMinutes: 720 }, // Square Point of Sale
  { value: 'us:371294472', enabled: true, frequencyMinutes: 720 }, // Shopify
  { value: 'us:1010865877', enabled: true, frequencyMinutes: 720 }, // YNAB
  { value: 'us:341232718', enabled: false, frequencyMinutes: 720 }, // MyFitnessPal
  { value: 'us:486759483', enabled: false, frequencyMinutes: 720 }, // TurboTax
];

export async function ensureDefaultAppStoreTargets(): Promise<void> {
  for (const t of DEFAULT_APPSTORE_TARGETS) {
    await WatchTarget.updateOne(
      { sourceName: 'appstore', type: 'app', value: t.value },
      {
        $setOnInsert: {
          sourceName: 'appstore',
          type: 'app',
          value: t.value,
          enabled: t.enabled,
          frequencyMinutes: t.frequencyMinutes,
        },
      },
      { upsert: true },
    );
  }
}

export interface ParsedAppStoreTarget {
  country: string;
  appId: string;
  maxRating: number;
}

export function parseAppStoreTarget(value: string): ParsedAppStoreTarget {
  const parts = value
    .trim()
    .split(':')
    .map((p) => p.trim())
    .filter(Boolean);

  let country = 'us';
  let appId = '';
  let maxRating = 2;

  if (parts.length === 1) {
    appId = parts[0]!;
  } else if (parts.length >= 2) {
    country = parts[0]!.toLowerCase();
    appId = parts[1]!;
    if (parts[2]) {
      const parsed = Number.parseInt(parts[2].replace(/^maxRating=/i, ''), 10);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 5) {
        maxRating = parsed;
      }
    }
  }

  return { country, appId, maxRating };
}

interface AppleRssLabel {
  label?: string;
}

interface AppleRssEntry {
  id?: AppleRssLabel;
  updated?: AppleRssLabel;
  title?: AppleRssLabel;
  content?: AppleRssLabel;
  author?: { name?: AppleRssLabel };
  link?: { attributes?: { href?: string } };
  'im:rating'?: AppleRssLabel;
  'im:voteSum'?: AppleRssLabel;
}

interface AppleRssResponse {
  feed?: {
    title?: AppleRssLabel;
    entry?: AppleRssEntry | AppleRssEntry[];
  };
}

export interface AppStoreConnectorDeps {
  redis?: Redis;
  fetchFn?: typeof fetch;
  isEnabledFn?: () => Promise<boolean>;
}

/**
 * Fetches low-rating (1-2 star) consumer & SMB reviews from Apple's public iTunes RSS JSON feed.
 */
export class AppStoreConnector implements Connector {
  public readonly name = 'appstore' as const;
  public readonly rateLimit = {
    maxPerWindow: 300,
    windowMs: 60 * 60 * 1000,
  };

  private readonly redis?: Redis;
  private readonly fetchFn: typeof fetch;
  private readonly isEnabledFn?: () => Promise<boolean>;
  private readonly metadataCache = new Map<string, AppMetadata>();

  constructor(deps: AppStoreConnectorDeps = {}) {
    this.redis = deps.redis;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.isEnabledFn = deps.isEnabledFn;
  }

  private async resolveAppMetadata(
    country: string,
    appId: string,
    fallbackTitle?: string,
  ): Promise<AppMetadata> {
    const cacheKey = `${country}:${appId}`;
    const memCached = this.metadataCache.get(cacheKey);
    if (memCached) return memCached;

    if (this.redis) {
      const redisCached = await this.redis.get(`appstore:meta:${cacheKey}`);
      if (redisCached) {
        const parsed = JSON.parse(redisCached) as AppMetadata;
        this.metadataCache.set(cacheKey, parsed);
        return parsed;
      }
    }

    try {
      const lookupUrl = `${ITUNES_RSS_BASE}/lookup?id=${encodeURIComponent(appId)}&country=${encodeURIComponent(country)}`;
      const res = await this.fetchFn(lookupUrl, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const payload = (await res.json()) as {
          results?: Array<{ trackName?: string; primaryGenreName?: string }>;
        };
        const hit = payload.results?.[0];
        if (hit?.trackName) {
          const meta: AppMetadata = {
            trackName: hit.trackName.trim(),
            primaryGenreName: hit.primaryGenreName?.trim(),
          };
          this.metadataCache.set(cacheKey, meta);
          if (this.redis) {
            await this.redis.set(`appstore:meta:${cacheKey}`, JSON.stringify(meta), 'EX', 7 * 86400);
          }
          return meta;
        }
      }
    } catch {
      // Fall back to RSS feed title below
    }

    return { trackName: fallbackTitle || `App ${appId}` };
  }

  public async isEnabled(): Promise<boolean> {
    if (this.isEnabledFn) return this.isEnabledFn();
    const src = await Source.findOne({ name: 'appstore' }).lean();
    return Boolean(src?.enabled);
  }

  private async checkRateLimit(): Promise<void> {
    if (!this.redis) return;
    const key = 'ratelimit:connector:appstore';
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.pexpire(key, this.rateLimit.windowMs);
    }
    if (count > this.rateLimit.maxPerWindow) {
      throw new Error('App Store connector self-imposed hourly rate limit reached');
    }
  }

  public async fetch(target: WatchTargetInput, since?: Date): Promise<NormalizedItem[]> {
    const { country, appId, maxRating } = parseAppStoreTarget(target.value);
    if (!/^\d+$/.test(appId)) {
      throw new Error(`Invalid App Store app ID in target '${target.value}'`);
    }

    const items: NormalizedItem[] = [];
    const seenIds = new Set<string>();
    const fetchedAt = new Date();

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      await this.checkRateLimit();
      const url = `${ITUNES_RSS_BASE}/${encodeURIComponent(country)}/rss/customerreviews/page=${page}/id=${encodeURIComponent(appId)}/sortBy=mostRecent/json`;
      const res = await this.fetchFn(url, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        if (page > 1 && res.status === 404) break;
        throw new Error(`Apple App Store RSS error: ${res.status} ${res.statusText}`);
      }

      const data = (await res.json()) as AppleRssResponse;
      const rawEntries = data.feed?.entry;
      const entries = Array.isArray(rawEntries) ? rawEntries : rawEntries ? [rawEntries] : [];
      if (entries.length === 0) break;

      const rssFallbackTitle = stripHtmlToText(data.feed?.title?.label || '')
        .replace(/^iTunes Store:\s*/i, '')
        .replace(/\s*Customer Reviews.*$/i, '')
        .trim();
      const meta = await this.resolveAppMetadata(country, appId, rssFallbackTitle);
      const appDisplay = meta.primaryGenreName
        ? `${meta.trackName} (${meta.primaryGenreName})`
        : meta.trackName;
      const communityLabel = `appstore:${meta.trackName}`;

      let reachedSinceCutoff = false;
      for (const entry of entries) {
        if (items.length >= MAX_ITEMS_PER_RUN) break;

        const ratingStr = entry['im:rating']?.label;
        if (!ratingStr) continue;

        const rating = Number.parseInt(ratingStr, 10);
        if (!Number.isFinite(rating) || rating < 1 || rating > maxRating) continue;

        const externalId = entry.id?.label?.trim();
        if (!externalId || seenIds.has(externalId)) continue;
        seenIds.add(externalId);

        const createdAtSource = entry.updated?.label ? new Date(entry.updated.label) : fetchedAt;
        if (since && createdAtSource <= since) {
          reachedSinceCutoff = true;
          continue;
        }

        const rawTitle = stripHtmlToText(entry.title?.label || '');
        const rawBody = stripHtmlToText(entry.content?.label || '');
        if (!isQualityComplaintReview(rawTitle, rawBody)) continue;

        const title = `[${appDisplay} · ★${rating}] ${rawTitle || 'App Review'}`;
        const contextHeader = meta.primaryGenreName
          ? `[App: ${meta.trackName} | Category: ${meta.primaryGenreName}]`
          : `[App: ${meta.trackName}]`;
        const body = `${contextHeader}\n\n${rawBody}`;
        const voteSum = Number.parseInt(entry['im:voteSum']?.label || '0', 10);
        const reviewUrl =
          entry.link?.attributes?.href ||
          `https://apps.apple.com/${country}/app/id${appId}?see-all=reviews`;

        items.push({
          source: 'appstore',
          externalId,
          url: reviewUrl,
          title,
          body,
          authorHandle: entry.author?.name?.label?.trim() || null,
          isPrivate: false,
          topComments: [],
          score: Number.isFinite(voteSum) ? voteSum : 0,
          commentCount: 0,
          createdAtSource,
          fetchedAt,
          communityLabel,
          contentHash: computeContentHash(title, body),
        });
      }

      if (reachedSinceCutoff || items.length >= MAX_ITEMS_PER_RUN) break;
    }

    return items;
  }
}
