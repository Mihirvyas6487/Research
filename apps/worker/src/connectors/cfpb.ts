import { Source, WatchTarget } from '@painradar/db';
import type { NormalizedItem } from '@painradar/shared';
import type { Redis } from 'ioredis';
import { computeContentHash, stripHtmlToText } from '../utils/hash.js';
import type { Connector, WatchTargetInput } from './types.js';

const CFPB_API_BASE = 'https://www.consumerfinance.gov/data-research/consumer-complaints/search/api/v1/';
const DEFAULT_LOOKBACK_DAYS = 30;

export const DEFAULT_CFPB_TARGETS: Array<{
  value: string;
  enabled: boolean;
  frequencyMinutes: number;
}> = [
  {
    value: 'product=Credit reporting or other personal consumer reports',
    enabled: true,
    frequencyMinutes: 720,
  },
  { value: 'product=Debt collection', enabled: true, frequencyMinutes: 720 },
  { value: 'product=Checking or savings account', enabled: true, frequencyMinutes: 720 },
  { value: 'search=hidden fee', enabled: false, frequencyMinutes: 720 },
  { value: 'search=small business', enabled: false, frequencyMinutes: 720 },
];

export async function ensureDefaultCfpbTargets(): Promise<void> {
  for (const t of DEFAULT_CFPB_TARGETS) {
    await WatchTarget.updateOne(
      { sourceName: 'cfpb', type: 'filter', value: t.value },
      {
        $setOnInsert: {
          sourceName: 'cfpb',
          type: 'filter',
          value: t.value,
          enabled: t.enabled,
          frequencyMinutes: t.frequencyMinutes,
        },
      },
      { upsert: true },
    );
  }
}

export function parseCfpbTarget(value: string): { product?: string; searchTerm?: string } {
  const trimmed = value.trim();
  if (/^product=/i.test(trimmed)) {
    return { product: trimmed.slice('product='.length).trim() };
  }
  if (/^search=/i.test(trimmed)) {
    return { searchTerm: trimmed.slice('search='.length).trim() };
  }
  return { searchTerm: trimmed };
}

interface CfpbComplaintSource {
  complaint_id?: string | number;
  product?: string;
  sub_product?: string;
  issue?: string;
  sub_issue?: string;
  complaint_what_happened?: string;
  date_received?: string;
  company?: string;
  state?: string;
}

interface CfpbSearchResponse {
  hits?: {
    hits?: Array<{
      _id?: string;
      _source?: CfpbComplaintSource;
    }>;
  };
}

export interface CfpbConnectorDeps {
  redis?: Redis;
  fetchFn?: typeof fetch;
  isEnabledFn?: () => Promise<boolean>;
}

/**
 * Fetches anonymized consumer financial/billing/credit complaint narratives from the CFPB public API.
 */
export class CfpbConnector implements Connector {
  public readonly name = 'cfpb' as const;
  public readonly rateLimit = {
    maxPerWindow: 200,
    windowMs: 60 * 60 * 1000,
  };

  private readonly redis?: Redis;
  private readonly fetchFn: typeof fetch;
  private readonly isEnabledFn?: () => Promise<boolean>;

  constructor(deps: CfpbConnectorDeps = {}) {
    this.redis = deps.redis;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.isEnabledFn = deps.isEnabledFn;
  }

  public async isEnabled(): Promise<boolean> {
    if (this.isEnabledFn) return this.isEnabledFn();
    const src = await Source.findOne({ name: 'cfpb' }).lean();
    return Boolean(src?.enabled);
  }

  private async checkRateLimit(): Promise<void> {
    if (!this.redis) return;
    const key = 'ratelimit:connector:cfpb';
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.pexpire(key, this.rateLimit.windowMs);
    }
    if (count > this.rateLimit.maxPerWindow) {
      throw new Error('CFPB connector hourly rate limit reached');
    }
  }

  public async fetch(target: WatchTargetInput, since?: Date): Promise<NormalizedItem[]> {
    await this.checkRateLimit();

    const { product, searchTerm } = parseCfpbTarget(target.value);
    const minDate =
      since ?? new Date(Date.now() - DEFAULT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
    const minDateIso = minDate.toISOString().slice(0, 10);

    const params = new URLSearchParams({
      has_narrative: 'true',
      sort: 'created_date_desc',
      size: '50',
      date_received_min: minDateIso,
    });
    if (product) params.set('product', product);
    if (searchTerm) params.set('search_term', searchTerm);

    const res = await this.fetchFn(`${CFPB_API_BASE}?${params.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`CFPB API error: ${res.status} ${res.statusText}`);
    }

    const data = (await res.json()) as CfpbSearchResponse;
    const hits = data.hits?.hits ?? [];
    const fetchedAt = new Date();
    const items: NormalizedItem[] = [];

    for (const hit of hits) {
      const src = hit._source;
      if (!src) continue;

      const id = String(src.complaint_id ?? hit._id ?? '').trim();
      const narrative = stripHtmlToText(src.complaint_what_happened || '');
      if (!id || !narrative) continue;

      const createdAtSource = src.date_received ? new Date(src.date_received) : fetchedAt;
      if (since && createdAtSource <= since) continue;

      const titleParts = [src.product, src.issue].filter(Boolean);
      const title = titleParts.join(' — ') || 'CFPB Consumer Complaint';
      const communityLabel = src.product ? `cfpb:${src.product}` : 'cfpb';

      items.push({
        source: 'cfpb',
        externalId: id,
        url: `https://www.consumerfinance.gov/data-research/consumer-complaints/search/detail/${encodeURIComponent(id)}`,
        title,
        body: narrative,
        authorHandle: src.state ? `consumer:${src.state}` : null,
        isPrivate: false,
        topComments: [],
        score: 0,
        commentCount: 0,
        createdAtSource,
        fetchedAt,
        communityLabel,
        contentHash: computeContentHash(title, narrative),
      });
    }

    return items;
  }
}
