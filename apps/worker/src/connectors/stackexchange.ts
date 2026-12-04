import { Source } from '@painradar/db';
import type { NormalizedItem, TopComment } from '@painradar/shared';
import { computeContentHash, stripHtmlToText } from '../utils/hash.js';
import type { Connector, WatchTargetInput } from './types.js';

const SE_API_BASE = 'https://api.stackexchange.com/2.3';
const MIN_QUOTA_BUFFER = 20;

interface SeOwner {
  display_name?: string | null;
}

interface SeAnswer {
  body?: string;
  score?: number;
  owner?: SeOwner;
}

interface SeQuestion {
  question_id: number;
  title?: string;
  body?: string;
  link?: string;
  score?: number;
  answer_count?: number;
  creation_date?: number;
  tags?: string[];
  owner?: SeOwner;
  answers?: SeAnswer[];
}

interface SeResponse {
  items?: SeQuestion[];
  backoff?: number;
  quota_remaining?: number;
  error_id?: number;
  error_message?: string;
}

export interface StackExchangeConnectorDeps {
  apiKey?: string;
  fetchFn?: typeof fetch;
  isEnabledFn?: () => Promise<boolean>;
  updateQuotaFn?: (remaining: number) => Promise<void>;
}

export function parseSeTarget(value: string): { site: string; tagged?: string } {
  const [sitePart, tagPart] = value.split(':');
  const site = (sitePart || 'stackoverflow').trim().toLowerCase();
  const tagged = tagPart ? tagPart.trim().replace(/,/g, ';') : undefined;
  return { site, tagged };
}

export class StackExchangeConnector implements Connector {
  public readonly name = 'stackexchange' as const;
  public readonly rateLimit = {
    maxPerWindow: 9000,
    windowMs: 24 * 60 * 60 * 1000,
  };

  private readonly apiKey?: string;
  private readonly fetchFn: typeof fetch;
  private readonly isEnabledFn?: () => Promise<boolean>;
  private readonly updateQuotaFn?: (remaining: number) => Promise<void>;

  constructor(deps: StackExchangeConnectorDeps = {}) {
    this.apiKey = deps.apiKey ?? process.env.STACKEXCHANGE_KEY;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.isEnabledFn = deps.isEnabledFn;
    this.updateQuotaFn = deps.updateQuotaFn;
  }

  public async isEnabled(): Promise<boolean> {
    if (this.isEnabledFn) return this.isEnabledFn();
    const src = await Source.findOne({ name: 'stackexchange' }).lean();
    return Boolean(src?.enabled);
  }

  private async recordQuota(remaining?: number): Promise<void> {
    if (remaining === undefined) return;
    if (this.updateQuotaFn) {
      await this.updateQuotaFn(remaining);
      return;
    }
    const resetAt = new Date();
    resetAt.setUTCHours(24, 0, 0, 0);
    await Source.updateOne(
      { name: 'stackexchange' },
      { $set: { quota: { remaining, resetAt } } },
    );
  }

  public async fetch(target: WatchTargetInput, since?: Date): Promise<NormalizedItem[]> {
    const { site, tagged } = parseSeTarget(target.value);
    const params = new URLSearchParams({
      order: 'desc',
      sort: 'activity',
      site,
      pagesize: '25',
      filter: 'withbody',
    });

    if (tagged) params.set('tagged', tagged);
    if (this.apiKey) params.set('key', this.apiKey);
    if (since) {
      params.set('fromdate', String(Math.floor(since.getTime() / 1000)));
    }

    const url = `${SE_API_BASE}/questions?${params.toString()}`;
    const res = await this.fetchFn(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      throw new Error(`Stack Exchange API error: ${res.status} ${res.statusText}`);
    }

    const data = (await res.json()) as SeResponse;
    await this.recordQuota(data.quota_remaining);

    if (data.quota_remaining !== undefined && data.quota_remaining <= MIN_QUOTA_BUFFER) {
      throw new Error(
        `Stack Exchange daily quota nearly exhausted (${data.quota_remaining} remaining). Pausing until reset.`,
      );
    }

    if (data.backoff && data.backoff > 0) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(data.backoff! * 1000, 10000)));
    }

    const now = new Date();
    const items: NormalizedItem[] = [];

    for (const q of data.items ?? []) {
      const externalId = String(q.question_id);
      const title = stripHtmlToText(q.title);
      const body = stripHtmlToText(q.body);
      if (!title && !body) continue;

      const topComments: TopComment[] = (q.answers ?? [])
        .map((a) => ({
          text: stripHtmlToText(a.body),
          score: a.score ?? 0,
          authorHandle: a.owner?.display_name?.trim() || null,
        }))
        .filter((a) => a.text.length > 0)
        .slice(0, 10);

      items.push({
        source: 'stackexchange',
        externalId,
        url: q.link || `https://${site}.stackexchange.com/questions/${externalId}`,
        title,
        body,
        authorHandle: q.owner?.display_name?.trim() || null,
        isPrivate: false,
        topComments,
        score: q.score ?? 0,
        commentCount: q.answer_count ?? topComments.length,
        createdAtSource: q.creation_date ? new Date(q.creation_date * 1000) : now,
        fetchedAt: now,
        communityLabel: site,
        contentHash: computeContentHash(title, body),
        license: 'CC BY-SA 4.0',
      });
    }

    return items;
  }
}
