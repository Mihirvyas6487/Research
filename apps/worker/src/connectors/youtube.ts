import { Source, WatchTarget } from '@painradar/db';
import type { NormalizedItem, TopComment } from '@painradar/shared';
import type { Redis } from 'ioredis';
import { computeContentHash, stripHtmlToText } from '../utils/hash.js';
import type { Connector, WatchTargetInput } from './types.js';

const YOUTUBE_API_BASE = 'https://www.googleapis.com/youtube/v3';
const MAX_DAILY_SEARCH_CALLS = 20; // Safe ceiling inside YouTube's isolated 100 search.list/day bucket
const MAX_VIDEOS_PER_RUN = 5;

export const DEFAULT_YOUTUBE_TARGETS: Array<{
  value: string;
  type: 'keyword' | 'channel';
  enabled: boolean;
  frequencyMinutes: number;
}> = [
  {
    value: 'small business invoicing bookkeeping problems',
    type: 'keyword',
    enabled: true,
    frequencyMinutes: 1440,
  },
  {
    value: 'why I stopped using quickbooks',
    type: 'keyword',
    enabled: false,
    frequencyMinutes: 1440,
  },
];

export async function ensureDefaultYouTubeTargets(): Promise<void> {
  for (const t of DEFAULT_YOUTUBE_TARGETS) {
    await WatchTarget.updateOne(
      { sourceName: 'youtube', type: t.type, value: t.value },
      {
        $setOnInsert: {
          sourceName: 'youtube',
          type: t.type,
          value: t.value,
          enabled: t.enabled,
          frequencyMinutes: t.frequencyMinutes,
        },
      },
      { upsert: true },
    );
  }
}

interface YouTubeSearchResponse {
  items?: Array<{
    id?: { videoId?: string };
    snippet?: { title?: string; channelTitle?: string };
  }>;
}

interface YouTubePlaylistItemsResponse {
  items?: Array<{
    snippet?: {
      title?: string;
      channelTitle?: string;
      resourceId?: { videoId?: string };
    };
  }>;
}

interface YouTubeCommentThreadsResponse {
  items?: Array<{
    id?: string;
    snippet?: {
      totalReplyCount?: number;
      topLevelComment?: {
        id?: string;
        snippet?: {
          textOriginal?: string;
          textDisplay?: string;
          authorDisplayName?: string;
          likeCount?: number;
          publishedAt?: string;
        };
      };
    };
    replies?: {
      comments?: Array<{
        snippet?: {
          textOriginal?: string;
          textDisplay?: string;
          authorDisplayName?: string;
          likeCount?: number;
        };
      }>;
    };
  }>;
}

export interface YouTubeConnectorDeps {
  apiKey?: string;
  redis?: Redis;
  fetchFn?: typeof fetch;
  isEnabledFn?: () => Promise<boolean>;
}

/**
 * Fetches high-signal YouTube comment threads via Data API v3 (`commentThreads.list`).
 * Requires a free Google Cloud `YOUTUBE_API_KEY`.
 */
export class YouTubeConnector implements Connector {
  public readonly name = 'youtube' as const;
  public readonly rateLimit = {
    maxPerWindow: 2000,
    windowMs: 24 * 60 * 60 * 1000,
  };

  private readonly apiKey?: string;
  private readonly redis?: Redis;
  private readonly fetchFn: typeof fetch;
  private readonly isEnabledFn?: () => Promise<boolean>;

  constructor(deps: YouTubeConnectorDeps = {}) {
    this.apiKey = deps.apiKey ?? process.env.YOUTUBE_API_KEY;
    this.redis = deps.redis;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.isEnabledFn = deps.isEnabledFn;
  }

  public async isEnabled(): Promise<boolean> {
    if (!this.apiKey?.trim()) return false;
    if (this.isEnabledFn) return this.isEnabledFn();
    const src = await Source.findOne({ name: 'youtube' }).lean();
    return Boolean(src?.enabled);
  }

  private async checkSearchBudget(): Promise<void> {
    if (!this.redis) return;
    const dayKey = new Date().toISOString().slice(0, 10);
    const key = `ratelimit:youtube:search:${dayKey}`;
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.expire(key, 26 * 60 * 60);
    }
    if (count > MAX_DAILY_SEARCH_CALLS) {
      throw new Error('YouTube daily search.list budget guard reached (20/day)');
    }
  }

  private async getVideosForTarget(
    target: WatchTargetInput,
    apiKey: string,
  ): Promise<Array<{ videoId: string; videoTitle: string; channelTitle: string }>> {
    if (target.type === 'channel') {
      const cleanId = target.value.trim();
      const playlistId = cleanId.startsWith('UC') ? `UU${cleanId.slice(2)}` : cleanId;
      const params = new URLSearchParams({
        part: 'snippet',
        playlistId,
        maxResults: String(MAX_VIDEOS_PER_RUN),
        key: apiKey,
      });
      const res = await this.fetchFn(`${YOUTUBE_API_BASE}/playlistItems?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`YouTube playlistItems error: ${res.status} ${res.statusText}`);
      }
      const data = (await res.json()) as YouTubePlaylistItemsResponse;
      return (data.items ?? [])
        .map((it) => ({
          videoId: it.snippet?.resourceId?.videoId ?? '',
          videoTitle: it.snippet?.title ?? '',
          channelTitle: it.snippet?.channelTitle ?? 'youtube',
        }))
        .filter((v) => v.videoId.length > 0);
    }

    await this.checkSearchBudget();
    const params = new URLSearchParams({
      part: 'snippet',
      type: 'video',
      order: 'relevance',
      q: target.value.trim(),
      maxResults: String(MAX_VIDEOS_PER_RUN),
      key: apiKey,
    });
    const res = await this.fetchFn(`${YOUTUBE_API_BASE}/search?${params.toString()}`);
    if (!res.ok) {
      throw new Error(`YouTube search.list error: ${res.status} ${res.statusText}`);
    }
    const data = (await res.json()) as YouTubeSearchResponse;
    return (data.items ?? [])
      .map((it) => ({
        videoId: it.id?.videoId ?? '',
        videoTitle: it.snippet?.title ?? '',
        channelTitle: it.snippet?.channelTitle ?? 'youtube',
      }))
      .filter((v) => v.videoId.length > 0);
  }

  public async fetch(target: WatchTargetInput, since?: Date): Promise<NormalizedItem[]> {
    const apiKey = this.apiKey?.trim();
    if (!apiKey) {
      throw new Error('YOUTUBE_API_KEY is not configured');
    }

    const videos = await this.getVideosForTarget(target, apiKey);
    const fetchedAt = new Date();
    const items: NormalizedItem[] = [];

    for (const video of videos) {
      const params = new URLSearchParams({
        part: 'snippet,replies',
        videoId: video.videoId,
        order: 'relevance',
        maxResults: '30',
        textFormat: 'plainText',
        key: apiKey,
      });

      const res = await this.fetchFn(`${YOUTUBE_API_BASE}/commentThreads?${params.toString()}`);
      if (!res.ok) {
        if (res.status === 403 || res.status === 404) continue; // Comments disabled on video
        throw new Error(`YouTube commentThreads error: ${res.status} ${res.statusText}`);
      }

      const data = (await res.json()) as YouTubeCommentThreadsResponse;
      for (const thread of data.items ?? []) {
        const top = thread.snippet?.topLevelComment;
        const snippet = top?.snippet;
        const commentId = top?.id ?? thread.id;
        if (!commentId || !snippet) continue;

        const body = stripHtmlToText(snippet.textOriginal || snippet.textDisplay || '');
        if (body.length < 40) continue;

        const createdAtSource = snippet.publishedAt ? new Date(snippet.publishedAt) : fetchedAt;
        if (since && createdAtSource <= since) continue;

        const topComments: TopComment[] = (thread.replies?.comments ?? [])
          .slice(0, 4)
          .map((r) => ({
            text: stripHtmlToText(r.snippet?.textOriginal || r.snippet?.textDisplay || ''),
            score: r.snippet?.likeCount ?? 0,
            authorHandle: r.snippet?.authorDisplayName ?? null,
          }))
          .filter((c) => c.text.length > 0);

        const title = video.videoTitle
          ? `[YouTube] ${stripHtmlToText(video.videoTitle)}`
          : 'YouTube Comment';

        items.push({
          source: 'youtube',
          externalId: commentId,
          url: `https://www.youtube.com/watch?v=${encodeURIComponent(video.videoId)}&lc=${encodeURIComponent(commentId)}`,
          title,
          body,
          authorHandle: snippet.authorDisplayName ?? null,
          isPrivate: false,
          topComments,
          score: snippet.likeCount ?? 0,
          commentCount: thread.snippet?.totalReplyCount ?? topComments.length,
          createdAtSource,
          fetchedAt,
          communityLabel: `youtube:${video.channelTitle}`,
          contentHash: computeContentHash(title, body),
        });
      }
    }

    return items;
  }
}
