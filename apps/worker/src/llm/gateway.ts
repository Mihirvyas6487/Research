import crypto from 'node:crypto';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { DateTime } from 'luxon';

export const PAUSE_UNTIL_KEY = 'llm:pausedUntil';
export const PAUSE_REASON_KEY = 'llm:pausedReason';
export const DEFAULT_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

export interface GeminiModelLimit {
  rpm: number;
  tpm: number;
  rpd: number;
  note?: string;
}

export interface GatewayCallParams {
  systemPrompt: string;
  userPrompt: string;
  promptVersion: string;
  promptContentHash: string;
  responseSchemaVersion: string;
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
  isPrivate: boolean;
  llmTier?: 'free' | 'paid';
  model?: string;
  limits?: Record<string, GeminiModelLimit>;
  bypassCache?: boolean;
  cacheTtlSeconds?: number;
}

export interface GatewayCallResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number;
  cached: boolean;
  model: string;
  promptVersion: string;
}

export class PrivateInputRefusedError extends Error {
  constructor(message = 'Refusing to send private input to Gemini while LLM_TIER=free') {
    super(message);
    this.name = 'PrivateInputRefusedError';
  }
}

export class QuotaPausedError extends Error {
  readonly pausedUntil: string;
  constructor(message: string, pausedUntil: string) {
    super(message);
    this.name = 'QuotaPausedError';
    this.pausedUntil = pausedUntil;
  }
}

export class MissingModelConfigError extends Error {
  constructor(
    message = 'LLM_MODEL environment variable is required (no default model is assumed)',
  ) {
    super(message);
    this.name = 'MissingModelConfigError';
  }
}

export function getPacificDateKey(now = new Date()): string {
  return DateTime.fromJSDate(now).setZone('America/Los_Angeles').toFormat('yyyy-MM-dd');
}

export function getNextPacificMidnight(now = new Date()): Date {
  return DateTime.fromJSDate(now)
    .setZone('America/Los_Angeles')
    .plus({ days: 1 })
    .startOf('day')
    .toJSDate();
}

export function getSecondsUntilPacificMidnight(now = new Date()): number {
  const nextMidnight = getNextPacificMidnight(now);
  return Math.max(1, Math.ceil((nextMidnight.getTime() - now.getTime()) / 1000));
}

export function getCurrentMinuteBucket(now = new Date()): string {
  const epochMinute = Math.floor(now.getTime() / 60000);
  return String(epochMinute);
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function computeGatewayCacheKey(params: {
  promptVersion: string;
  promptContentHash: string;
  responseSchemaVersion: string;
  model: string;
  input: string;
}): string {
  const hash = crypto
    .createHash('sha256')
    .update(
      `${params.promptVersion}:${params.promptContentHash}:${params.responseSchemaVersion}:${params.model}:${params.input}`,
    )
    .digest('hex');
  return `llm:cache:${hash}`;
}

export function requireLlmModel(override?: string): string {
  const resolved = (override || process.env.LLM_MODEL || '').trim();
  if (!resolved) {
    throw new MissingModelConfigError();
  }
  return resolved;
}

export interface GeminiGatewayOptions {
  redis: Redis;
  apiKey?: string;
  defaultModel?: string;
  defaultTier?: 'free' | 'paid';
  extractQueue?: Queue;
  fetchFn?: typeof fetch;
  nowFn?: () => Date;
  sleepFn?: (ms: number) => Promise<void>;
  maxRetries?: number;
  baseBackoffMs?: number;
}

export class GeminiGateway {
  private readonly redis: Redis;
  private readonly apiKey: string;
  private readonly defaultModel: string;
  private readonly defaultTier: 'free' | 'paid';
  private readonly extractQueue?: Queue;
  private readonly fetchFn: typeof fetch;
  private readonly nowFn: () => Date;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;

  constructor(options: GeminiGatewayOptions) {
    this.redis = options.redis;
    this.apiKey = (options.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
    this.defaultModel = (options.defaultModel ?? process.env.LLM_MODEL ?? '').trim();
    if (!this.defaultModel && process.env.NODE_ENV !== 'test') {
      throw new MissingModelConfigError();
    }
    const envTier = (process.env.LLM_TIER || 'free').toLowerCase();
    this.defaultTier = options.defaultTier ?? (envTier === 'paid' ? 'paid' : 'free');
    this.extractQueue = options.extractQueue;
    this.fetchFn = options.fetchFn ?? fetch;
    this.nowFn = options.nowFn ?? (() => new Date());
    this.sleepFn =
      options.sleepFn ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.maxRetries = options.maxRetries ?? 3;
    this.baseBackoffMs = options.baseBackoffMs ?? 1000;
  }

  async getPauseState(): Promise<{ paused: boolean; pausedUntil: string | null; reason: string | null }> {
    const [pausedUntil, reason] = await this.redis.mget(PAUSE_UNTIL_KEY, PAUSE_REASON_KEY);
    if (!pausedUntil) {
      return { paused: false, pausedUntil: null, reason: null };
    }
    const expiresAt = Date.parse(pausedUntil);
    if (Number.isNaN(expiresAt) || this.nowFn().getTime() >= expiresAt) {
      await this.redis.del(PAUSE_UNTIL_KEY, PAUSE_REASON_KEY);
      return { paused: false, pausedUntil: null, reason: null };
    }
    return { paused: true, pausedUntil, reason: reason ?? null };
  }

  async pauseUntil(until: Date, reason: string): Promise<void> {
    const ttlSeconds = Math.max(1, Math.ceil((until.getTime() - this.nowFn().getTime()) / 1000));
    await this.redis.set(PAUSE_UNTIL_KEY, until.toISOString(), 'EX', ttlSeconds);
    await this.redis.set(PAUSE_REASON_KEY, reason, 'EX', ttlSeconds);
    if (this.extractQueue) {
      await this.extractQueue.pause();
    }
  }

  async syncQueuePauseState(): Promise<{ paused: boolean; resumed: boolean; pausedUntil: string | null }> {
    const [rawUntil] = await this.redis.mget(PAUSE_UNTIL_KEY);
    if (!rawUntil) {
      if (this.extractQueue) {
        const isPaused = await this.extractQueue.isPaused();
        if (isPaused) {
          await this.extractQueue.resume();
          return { paused: false, resumed: true, pausedUntil: null };
        }
      }
      return { paused: false, resumed: false, pausedUntil: null };
    }

    const expiresAt = Date.parse(rawUntil);
    if (Number.isNaN(expiresAt) || this.nowFn().getTime() >= expiresAt) {
      await this.redis.del(PAUSE_UNTIL_KEY, PAUSE_REASON_KEY);
      if (this.extractQueue) {
        await this.extractQueue.resume();
      }
      return { paused: false, resumed: true, pausedUntil: null };
    }

    if (this.extractQueue) {
      const isPaused = await this.extractQueue.isPaused();
      if (!isPaused) {
        await this.extractQueue.pause();
      }
    }
    return { paused: true, resumed: false, pausedUntil: rawUntil };
  }

  async getDailyUsage(model?: string): Promise<{ date: string; requests: number; model: string }> {
    const resolvedModel = requireLlmModel(model ?? this.defaultModel);
    const date = getPacificDateKey(this.nowFn());
    const raw = await this.redis.get(`llm:rpd:${resolvedModel}:${date}`);
    return {
      date,
      requests: raw ? Number.parseInt(raw, 10) || 0 : 0,
      model: resolvedModel,
    };
  }

  private resolveLimits(model: string, limits?: Record<string, GeminiModelLimit>): GeminiModelLimit {
    const fallback: GeminiModelLimit = { rpm: 2, tpm: 32000, rpd: 20 };
    if (!limits) return fallback;
    return limits[model] ?? limits.default ?? fallback;
  }

  async generateJson(params: GatewayCallParams): Promise<GatewayCallResult> {
    const tier = params.llmTier ?? this.defaultTier;
    if (tier === 'free' && params.isPrivate) {
      throw new PrivateInputRefusedError();
    }

    const model = requireLlmModel(params.model ?? this.defaultModel);
    const cacheKey = computeGatewayCacheKey({
      promptVersion: params.promptVersion,
      promptContentHash: params.promptContentHash,
      responseSchemaVersion: params.responseSchemaVersion,
      model,
      input: `${params.systemPrompt}\n---\n${params.userPrompt}`,
    });

    if (!params.bypassCache) {
      const cachedRaw = await this.redis.get(cacheKey);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw) as { text: string };
        return {
          text: parsed.text,
          inputTokens: 0,
          outputTokens: 0,
          estimatedCost: 0,
          cached: true,
          model,
          promptVersion: params.promptVersion,
        };
      }
    }

    const pauseState = await this.getPauseState();
    if (pauseState.paused && pauseState.pausedUntil) {
      throw new QuotaPausedError(
        pauseState.reason || 'Gemini quota paused',
        pauseState.pausedUntil,
      );
    }

    if (!this.apiKey) {
      throw new Error('GEMINI_API_KEY is required when making Gemini API calls');
    }

    const now = this.nowFn();
    const limit = this.resolveLimits(model, params.limits);
    const pacificDate = getPacificDateKey(now);
    const rpdKey = `llm:rpd:${model}:${pacificDate}`;
    const minuteBucket = getCurrentMinuteBucket(now);
    const rpmKey = `llm:rpm:${model}:${minuteBucket}`;
    const tpmKey = `llm:tpm:${model}:${minuteBucket}`;

    const estimatedInput = estimateTokens(`${params.systemPrompt}\n${params.userPrompt}`);
    const estimatedTotal = estimatedInput + Math.min(params.maxOutputTokens ?? 1200, 512);

    const [rawRpd, rawRpm, rawTpm] = await this.redis.mget(rpdKey, rpmKey, tpmKey);
    const currentRpd = rawRpd ? Number.parseInt(rawRpd, 10) || 0 : 0;
    const currentRpm = rawRpm ? Number.parseInt(rawRpm, 10) || 0 : 0;
    const currentTpm = rawTpm ? Number.parseInt(rawTpm, 10) || 0 : 0;

    if (currentRpd + 1 > limit.rpd) {
      const midnight = getNextPacificMidnight(now);
      await this.pauseUntil(
        midnight,
        `Daily RPD limit (${limit.rpd}) reached for model ${model}`,
      );
      throw new QuotaPausedError(
        `Daily RPD limit (${limit.rpd}) reached for model ${model}`,
        midnight.toISOString(),
      );
    }

    if (currentRpm + 1 > limit.rpm || currentTpm + estimatedTotal > limit.tpm) {
      const jitterMs = Math.round(500 + Math.random() * 1000);
      await this.sleepFn(jitterMs);
      // Re-check after brief wait; if still at minute cap, pause briefly (60s)
      const [rpmAfter, tpmAfter] = await this.redis.mget(rpmKey, tpmKey);
      const rAfter = rpmAfter ? Number.parseInt(rpmAfter, 10) || 0 : 0;
      const tAfter = tpmAfter ? Number.parseInt(tpmAfter, 10) || 0 : 0;
      if (rAfter + 1 > limit.rpm || tAfter + estimatedTotal > limit.tpm) {
        const until = new Date(this.nowFn().getTime() + 60_000);
        await this.pauseUntil(until, `Minute rate limit reached for model ${model}`);
        throw new QuotaPausedError(
          `Minute rate limit reached for model ${model}`,
          until.toISOString(),
        );
      }
    }

    const ttlUntilMidnight = getSecondsUntilPacificMidnight(now) + 60;
    await this.redis.incr(rpdKey);
    await this.redis.expire(rpdKey, ttlUntilMidnight);
    await this.redis.incr(rpmKey);
    await this.redis.expire(rpmKey, 120);
    await this.redis.incrby(tpmKey, estimatedTotal);
    await this.redis.expire(tpmKey, 120);

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const bodyPayload: Record<string, unknown> = {
      systemInstruction: {
        parts: [{ text: params.systemPrompt }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: params.userPrompt }],
        },
      ],
      generationConfig: {
        temperature: params.temperature ?? 0.1,
        maxOutputTokens: params.maxOutputTokens ?? 2048,
        responseMimeType: 'application/json',
        ...(params.responseSchema ? { responseSchema: params.responseSchema } : {}),
      },
    };

    let lastErrorText = '';
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const response = await this.fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });

      if (response.ok) {
        const data = (await response.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            totalTokenCount?: number;
          };
        };

        const text =
          data.candidates?.[0]?.content?.parts
            ?.map((p) => p.text ?? '')
            .join('')
            .trim() ?? '';

        const inputTokens = data.usageMetadata?.promptTokenCount ?? estimatedInput;
        const outputTokens = data.usageMetadata?.candidatesTokenCount ?? estimateTokens(text);
        const actualTotal = data.usageMetadata?.totalTokenCount ?? inputTokens + outputTokens;

        // Reconcile pre-estimated TPM with actual usageMetadata
        const delta = actualTotal - estimatedTotal;
        if (delta !== 0) {
          await this.redis.incrby(tpmKey, delta);
        }

        const cacheTtl = params.cacheTtlSeconds ?? DEFAULT_CACHE_TTL_SECONDS;
        await this.redis.set(cacheKey, JSON.stringify({ text }), 'EX', cacheTtl);

        const estimatedCost = tier === 'free' ? 0 : (inputTokens * 0.1 + outputTokens * 0.4) / 1_000_000;

        return {
          text,
          inputTokens,
          outputTokens,
          estimatedCost,
          cached: false,
          model,
          promptVersion: params.promptVersion,
        };
      }

      lastErrorText = await response.text();
      if (response.status === 429) {
        const lower = lastErrorText.toLowerCase();
        const isDailyQuota =
          lower.includes('daily') ||
          lower.includes('per_day') ||
          lower.includes('requests_per_day') ||
          lower.includes('quota exceeded');

        if (isDailyQuota) {
          const midnight = getNextPacificMidnight(this.nowFn());
          await this.pauseUntil(midnight, `Google 429 daily quota exceeded: ${lastErrorText.slice(0, 200)}`);
          throw new QuotaPausedError(
            `Google 429 daily quota exceeded`,
            midnight.toISOString(),
          );
        }

        if (attempt < this.maxRetries) {
          const backoff = this.baseBackoffMs * 2 ** attempt * (0.5 + Math.random() * 0.5);
          await this.sleepFn(Math.round(backoff));
          continue;
        }

        // Exhausted retries on Google 429 -> treat as authoritative and pause
        const until = new Date(this.nowFn().getTime() + 60_000);
        await this.pauseUntil(until, `Google 429 rate limit: ${lastErrorText.slice(0, 200)}`);
        throw new QuotaPausedError('Google 429 rate limit exceeded', until.toISOString());
      }

      throw new Error(`Gemini API error (${response.status}): ${lastErrorText}`);
    }

    throw new Error(`Gemini API failed after retries: ${lastErrorText}`);
  }
}
