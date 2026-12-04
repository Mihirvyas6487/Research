import { Cluster, Item, LlmUsage, PainRecord, Settings } from '@painradar/db';
import {
  ExtractionV2ArraySchema,
  RESPONSE_SCHEMA_VERSION,
  type ExtractionV2Record,
  type TopComment,
} from '@painradar/shared';
import type { Queue } from 'bullmq';
import type { Logger } from 'pino';
import { verifyV2Quote } from '../llm/evidence.js';
import {
  getPacificDateKey,
  PrivateInputRefusedError,
  QuotaPausedError,
  type GeminiGateway,
} from '../llm/gateway.js';
import { loadPrompt } from '../llm/promptRegistry.js';
import { computeContentHash, decodeHtmlEntities } from '../utils/hash.js';

export interface ExtractJobPayload {
  itemId: string;
  force?: boolean;
}

export const EXTRACTION_V2_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      author: { type: 'STRING' },
      post_type: {
        type: 'STRING',
        enum: ['complaint', 'question', 'builder_announcement', 'advice_thread', 'other'],
      },
      evidence_voice: {
        type: 'STRING',
        enum: ['first_hand_experience', 'commenter_experience', 'builder_pitch', 'speculation'],
      },
      pain_statement: { type: 'STRING' },
      verbatim_quote: { type: 'STRING' },
      who_has_it: { type: 'STRING', nullable: true },
      current_workaround: { type: 'STRING', nullable: true },
      tools_mentioned: {
        type: 'ARRAY',
        items: { type: 'STRING' },
      },
      solution_status: {
        type: 'STRING',
        enum: ['unsolved', 'partially_solved', 'solved_by_existing_product'],
      },
      solved_by: { type: 'STRING', nullable: true },
      pay_signal: {
        type: 'STRING',
        enum: ['pays_to_solve_this', 'pays_for_category_only', 'builder_claim_only', 'none'],
      },
      pay_evidence: { type: 'STRING', nullable: true },
      frequency_signal: {
        type: 'STRING',
        enum: ['daily', 'weekly', 'occasional', 'unclear'],
      },
      pain_intensity: { type: 'INTEGER' },
      confidence: {
        type: 'STRING',
        enum: ['high', 'medium', 'low'],
      },
      reason: { type: 'STRING' },
    },
    required: [
      'author',
      'post_type',
      'evidence_voice',
      'pain_statement',
      'verbatim_quote',
      'who_has_it',
      'current_workaround',
      'tools_mentioned',
      'solution_status',
      'solved_by',
      'pay_signal',
      'pay_evidence',
      'frequency_signal',
      'pain_intensity',
      'confidence',
      'reason',
    ],
  },
};

function stripJsonFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function buildAnonymizedThread(params: {
  title: string;
  body: string;
  authorHandle?: string | null;
  topComments: TopComment[];
  maxInputChars: number;
}): {
  userPrompt: string;
  authorMap: Map<string, string | null>;
  decodedSource: { title: string; body: string; topComments: TopComment[] };
} {
  const cleanTitle = decodeHtmlEntities(params.title);
  const cleanBody = decodeHtmlEntities(params.body);
  const cleanComments: TopComment[] = params.topComments.map((c) => ({
    text: decodeHtmlEntities(c.text),
    score: c.score,
    authorHandle: c.authorHandle ?? null,
  }));

  const authorMap = new Map<string, string | null>();
  authorMap.set('post author', params.authorHandle ?? null);

  const lines: string[] = [
    `TITLE: ${cleanTitle}`,
    `POST AUTHOR (post author):`,
    cleanBody || '(no post body)',
  ];

  if (cleanComments.length > 0) {
    lines.push('', 'COMMENTS:');
    cleanComments.forEach((comment, idx) => {
      const label = `commenter_${idx + 1}`;
      authorMap.set(label, comment.authorHandle ?? null);
      lines.push(`[${label}] (score ${comment.score}): ${comment.text}`);
    });
  }

  let userPrompt = lines.join('\n');
  if (userPrompt.length > params.maxInputChars) {
    userPrompt = userPrompt.slice(0, params.maxInputChars);
  }

  return {
    userPrompt,
    authorMap,
    decodedSource: {
      title: cleanTitle,
      body: cleanBody,
      topComments: cleanComments,
    },
  };
}

function resolveAuthorInfo(
  rawAuthor: string,
  authorMap: Map<string, string | null>,
  source: string,
  itemId: string,
): { authorLabel: string; authorHandle: string | null; authorKey: string } {
  const normalized = rawAuthor.trim().toLowerCase();
  let authorHandle: string | null = null;
  if (authorMap.has(normalized)) {
    authorHandle = authorMap.get(normalized) ?? null;
  } else if (normalized.includes('post')) {
    authorHandle = authorMap.get('post author') ?? null;
  }

  const authorLabel = rawAuthor.trim() || 'post author';
  const authorKey = authorHandle ? `${source}:${authorHandle}` : `${itemId}:${authorLabel}`;
  return { authorLabel, authorHandle, authorKey };
}

async function detachOlderGenerations(itemId: unknown): Promise<number> {
  const existingRecords = await PainRecord.find({ itemId }).lean();
  if (existingRecords.length === 0) {
    return 1;
  }

  const maxGen = existingRecords.reduce((max, r) => Math.max(max, r.generation ?? 1), 1);
  const oldIds = existingRecords.map((r) => r._id);

  await PainRecord.updateMany(
    { itemId },
    { $set: { isLatest: false, clusterId: null } },
  );

  await Cluster.updateMany(
    { memberIds: { $in: oldIds } },
    { $pull: { memberIds: { $in: oldIds } } },
  );

  return maxGen + 1;
}

export async function processExtractJob(
  payload: ExtractJobPayload,
  deps: {
    gateway: GeminiGateway;
    extractQueue?: Queue;
    logger: Logger;
  },
): Promise<{ extractedCount: number; cached: boolean; generation: number }> {
  const item = await Item.findById(payload.itemId);
  if (!item) {
    deps.logger.warn({ itemId: payload.itemId }, 'Item not found for extraction');
    return { extractedCount: 0, cached: false, generation: 0 };
  }

  const decodedTitle = decodeHtmlEntities(item.title);
  const decodedBody = decodeHtmlEntities(item.body);
  const contentHash = computeContentHash(decodedTitle, decodedBody);
  if (item.contentHash !== contentHash) {
    item.contentHash = contentHash;
  }

  const nextGeneration = await detachOlderGenerations(item._id);

  // Content-hash dedupe across sibling items (unless force re-extract)
  if (!payload.force && item.contentHash) {
    const sibling = await Item.findOne({
      contentHash: item.contentHash,
      _id: { $ne: item._id },
      status: 'extracted',
    }).lean();

    if (sibling) {
      const siblingRecords = await PainRecord.find({
        itemId: sibling._id,
        isLatest: true,
        legacy: { $ne: true },
      }).lean();

      if (siblingRecords.length > 0) {
        const cloned = siblingRecords.map((r) => ({
          itemId: item._id,
          clusterId: null,
          authorLabel: r.authorLabel,
          authorHandle: r.authorHandle,
          authorKey: r.authorHandle ? `${item.source}:${r.authorHandle}` : `${String(item._id)}:${r.authorLabel}`,
          postType: r.postType,
          evidenceVoice: r.evidenceVoice,
          painStatement: r.painStatement,
          verbatimQuote: r.verbatimQuote,
          quoteVerified: r.quoteVerified,
          whoHasIt: r.whoHasIt,
          currentWorkaround: r.currentWorkaround,
          tools: r.tools,
          solutionStatus: r.solutionStatus,
          solvedBy: r.solvedBy,
          paySignal: r.paySignal,
          payEvidence: r.payEvidence,
          frequencySignal: r.frequencySignal,
          painIntensity: r.painIntensity,
          confidence: r.confidence,
          reason: r.reason,
          generation: nextGeneration,
          isLatest: true,
          legacy: false,
          promptVersion: r.promptVersion,
          model: r.model,
        }));
        await PainRecord.insertMany(cloned);
        item.status = 'extracted';
        item.extractionVersion = siblingRecords[0]!.promptVersion;
        item.extractionError = undefined;
        await item.save();

        deps.logger.info(
          { itemId: String(item._id), siblingId: String(sibling._id), count: cloned.length },
          'Cloned PainRecords from contentHash sibling',
        );
        return { extractedCount: cloned.length, cached: true, generation: nextGeneration };
      }
    }
  }

  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const maxInputChars = settings?.budgetCaps?.maxInputChars ?? 12000;
  const maxOutputTokens = Math.max(settings?.budgetCaps?.maxOutputTokens ?? 2048, 2048);
  const llmTier = settings?.llmTier ?? (process.env.LLM_TIER === 'paid' ? 'paid' : 'free');
  const configuredModel = settings?.llmModels?.extraction?.trim() || undefined;
  const prompt = loadPrompt('extraction', 'v2');

  const { userPrompt, authorMap, decodedSource } = buildAnonymizedThread({
    title: item.title,
    body: item.body,
    authorHandle: item.authorHandle,
    topComments: item.topComments ?? [],
    maxInputChars,
  });

  try {
    let result = await deps.gateway.generateJson({
      systemPrompt: prompt.content,
      userPrompt,
      promptVersion: prompt.version,
      promptContentHash: prompt.contentHash,
      responseSchemaVersion: RESPONSE_SCHEMA_VERSION,
      responseSchema: EXTRACTION_V2_RESPONSE_SCHEMA,
      temperature: 0.1,
      maxOutputTokens,
      isPrivate: Boolean(item.isPrivate),
      llmTier,
      model: configuredModel,
      limits: settings?.geminiLimits,
      bypassCache: Boolean(payload.force),
    });

    await LlmUsage.create({
      date: getPacificDateKey(),
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      estimatedCost: result.estimatedCost,
      itemId: item._id,
      promptVersion: prompt.version,
      stage: 'extract_v2',
      cached: result.cached,
    });

    let validatedRecords: ExtractionV2Record[] | null = null;
    let validationError = '';

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const parsedJson = JSON.parse(stripJsonFences(result.text));
        const parsed = ExtractionV2ArraySchema.safeParse(parsedJson);
        if (parsed.success) {
          validatedRecords = parsed.data;
          break;
        }
        validationError = parsed.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ');
      } catch (parseErr) {
        validationError = parseErr instanceof Error ? parseErr.message : 'Invalid JSON output';
      }

      if (attempt === 0) {
        // One repair retry sending the validation error back
        const repairPrompt = `${userPrompt}\n\nPREVIOUS OUTPUT FAILED VALIDATION:\n${validationError}\n\nFix the JSON array so it strictly matches the schema (including verbatim_quote <= 40 words).`;
        result = await deps.gateway.generateJson({
          systemPrompt: prompt.content,
          userPrompt: repairPrompt,
          promptVersion: prompt.version,
          promptContentHash: prompt.contentHash,
          responseSchemaVersion: RESPONSE_SCHEMA_VERSION,
          responseSchema: EXTRACTION_V2_RESPONSE_SCHEMA,
          temperature: 0.1,
          maxOutputTokens,
          isPrivate: Boolean(item.isPrivate),
          llmTier,
          model: configuredModel,
          limits: settings?.geminiLimits,
          bypassCache: true,
        });

        await LlmUsage.create({
          date: getPacificDateKey(),
          model: result.model,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          estimatedCost: result.estimatedCost,
          itemId: item._id,
          promptVersion: prompt.version,
          stage: 'extract_v2_retry',
          cached: result.cached,
        });
      }
    }

    if (!validatedRecords) {
      item.status = 'extraction_failed';
      item.extractionError = `Validation failed after retry: ${validationError}`;
      await item.save();
      return { extractedCount: 0, cached: result.cached, generation: nextGeneration };
    }

    if (validatedRecords.length > 0) {
      const docs = validatedRecords.map((rec) => {
        const { authorLabel, authorHandle, authorKey } = resolveAuthorInfo(
          rec.author,
          authorMap,
          item.source,
          String(item._id),
        );
        const quoteVerified = verifyV2Quote(rec.verbatim_quote, decodedSource);

        return {
          itemId: item._id,
          clusterId: null,
          authorLabel,
          authorHandle,
          authorKey,
          postType: rec.post_type,
          evidenceVoice: rec.evidence_voice,
          painStatement: rec.pain_statement,
          verbatimQuote: rec.verbatim_quote,
          quoteVerified,
          whoHasIt: rec.who_has_it,
          currentWorkaround: rec.current_workaround,
          tools: rec.tools_mentioned,
          solutionStatus: rec.solution_status,
          solvedBy: rec.solved_by,
          paySignal: rec.pay_signal,
          payEvidence: rec.pay_evidence,
          frequencySignal: rec.frequency_signal,
          painIntensity: rec.pain_intensity,
          confidence: rec.confidence,
          reason: rec.reason,
          generation: nextGeneration,
          isLatest: true,
          legacy: false,
          promptVersion: prompt.version,
          model: result.model,
        };
      });
      await PainRecord.insertMany(docs);
    }

    item.status = 'extracted';
    item.extractionVersion = prompt.version;
    item.extractionError = undefined;
    await item.save();

    deps.logger.info(
      {
        itemId: String(item._id),
        extractedCount: validatedRecords.length,
        generation: nextGeneration,
        cached: result.cached,
      },
      'Extraction v2 completed',
    );

    return {
      extractedCount: validatedRecords.length,
      cached: result.cached,
      generation: nextGeneration,
    };
  } catch (err) {
    if (err instanceof PrivateInputRefusedError) {
      item.status = 'extraction_failed';
      item.extractionError = err.message;
      await item.save();
      deps.logger.warn({ itemId: String(item._id) }, err.message);
      return { extractedCount: 0, cached: false, generation: nextGeneration };
    }
    if (err instanceof QuotaPausedError) {
      deps.logger.warn(
        { itemId: String(item._id), pausedUntil: err.pausedUntil },
        'Extraction paused due to Gemini quota',
      );
      throw err;
    }

    item.status = 'extraction_failed';
    item.extractionError = err instanceof Error ? err.message : 'Extraction v2 error';
    await item.save();
    throw err;
  }
}
