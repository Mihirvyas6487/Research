import mongoose from 'mongoose';
import { Cluster, ExtractionTrace, Item, LlmUsage, PainRecord, Settings } from '@painradar/db';
import {
  ExtractionV2RecordSchema,
  ProblemScopeSchema,
  RESPONSE_SCHEMA_VERSION,
  RESPONSE_SCHEMA_VERSION_V2_2,
  type EvidenceVoice,
  type ExtractionV2Record,
  type PaySignalV2,
  type PostType,
  type TopComment,
} from '@painradar/shared';
import type { Queue } from 'bullmq';
import type { Logger } from 'pino';
import {
  containsPurchaseLanguage,
  isFirstPersonStatement,
  normalizeForQuoteMatch,
  trimQuoteTo40Words,
  verifyV2QuoteWithDetails,
} from '../llm/evidence.js';
import {
  GatewayHttpError,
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
  modelOverride?: string;
  promptVersionOverride?: string;
  pipelineRunId?: string;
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

export const EXTRACTION_V2_2_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      ...(EXTRACTION_V2_RESPONSE_SCHEMA.items as { properties: Record<string, unknown> }).properties,
      affected_population: { type: 'STRING', nullable: true },
      problem_scope: {
        type: 'STRING',
        enum: ['mass_human', 'smb_or_professional', 'niche_tech_dev', 'product_feedback'],
      },
    },
    required: [
      ...(EXTRACTION_V2_RESPONSE_SCHEMA.items as { required: string[] }).required,
      'affected_population',
      'problem_scope',
    ],
  },
};

function normalizeProductName(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeSolvedByIsAnnouncedProduct(
  postType: PostType | string | null | undefined,
  solvedBy: string | null | undefined,
  title: string,
): boolean {
  if (postType !== 'builder_announcement' || !solvedBy) return false;
  const normSolvedBy = normalizeProductName(solvedBy);
  if (!normSolvedBy) return false;

  // Strip common HN prefixes like "Show HN:" / "Launch HN:" / "Tell HN:" and check both full title and product segment
  const strippedTitle = title.replace(/^(show|launch|tell|ask)\s+hn:\s*/i, '');
  const productPart = strippedTitle.split(/[\u2013\u2014\-:]/)[0] ?? strippedTitle;

  const normTitle = normalizeProductName(strippedTitle);
  const normProduct = normalizeProductName(productPart);

  if (normTitle.includes(normSolvedBy) || (normProduct.length >= 2 && normSolvedBy.includes(normProduct))) {
    return true;
  }
  return false;
}

export interface RejectedRecordDetail {
  index: number;
  rawRecord: unknown;
  issues: Array<{ path: string; code: string; message: string }>;
}

export function validateRecordsIndividually(
  rawText: string,
  requireScope = false,
): {
  isArray: boolean;
  parseError?: string;
  totalCount: number;
  valid: ExtractionV2Record[];
  rejected: RejectedRecordDetail[];
} {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonFences(rawText));
  } catch (err) {
    return {
      isArray: false,
      parseError: err instanceof Error ? err.message : 'Invalid JSON output',
      totalCount: 0,
      valid: [],
      rejected: [],
    };
  }

  if (!Array.isArray(parsedJson)) {
    return {
      isArray: false,
      parseError: 'Expected JSON array at root',
      totalCount: 0,
      valid: [],
      rejected: [],
    };
  }

  const valid: ExtractionV2Record[] = [];
  const rejected: RejectedRecordDetail[] = [];

  const recordSchema = requireScope
    ? ExtractionV2RecordSchema.extend({
        problem_scope: ProblemScopeSchema,
      })
    : ExtractionV2RecordSchema;

  parsedJson.forEach((entry, idx) => {
    const res = recordSchema.safeParse(entry);
    if (res.success) {
      valid.push(res.data);
    } else {
      rejected.push({
        index: idx,
        rawRecord: entry,
        issues: res.error.issues.map((i) => ({
          path: i.path.join('.'),
          code: i.code,
          message: i.message,
        })),
      });
    }
  });

  return {
    isArray: true,
    totalCount: parsedJson.length,
    valid,
    rejected,
  };
}
function stripJsonFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function tokenizeWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 0),
  );
}

export function tokenJaccard(a: string, b: string): number {
  const setA = tokenizeWords(a);
  const setB = tokenizeWords(b);
  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const w of setA) {
    if (setB.has(w)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function quoteTokenOverlap(a: string, b: string): number {
  const setA = tokenizeWords(normalizeForQuoteMatch(a));
  const setB = tokenizeWords(normalizeForQuoteMatch(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const w of setA) {
    if (setB.has(w)) intersection += 1;
  }
  return intersection / Math.min(setA.size, setB.size);
}

const CONFIDENCE_RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };

function scoreCandidateRecord(r: {
  quoteVerified: boolean;
  painIntensity: number;
  confidence: string;
  paySignal: PaySignalV2 | null;
}): number {
  return (
    (CONFIDENCE_RANK[r.confidence] ?? 0) * 10000 +
    r.painIntensity * 100 +
    (r.quoteVerified ? 10 : 0) +
    (r.paySignal && r.paySignal !== 'none' ? 1 : 0)
  );
}

export function dedupePainRecords<
  T extends {
    _id: mongoose.Types.ObjectId;
    authorKey: string;
    evidenceVoice: EvidenceVoice | null;
    painStatement: string;
    verbatimQuote: string;
    quoteVerified: boolean;
    painIntensity: number;
    confidence: string;
    paySignal: PaySignalV2 | null;
    mergedFrom: mongoose.Types.ObjectId[];
  },
>(records: T[]): T[] {
  const kept: T[] = [];
  for (const candidate of records) {
    const matchIdx = kept.findIndex((existing) => {
      if (existing.authorKey !== candidate.authorKey) return false;
      if (
        existing.evidenceVoice === 'builder_pitch' &&
        candidate.evidenceVoice === 'builder_pitch'
      ) {
        return true;
      }
      if (quoteTokenOverlap(existing.verbatimQuote, candidate.verbatimQuote) >= 0.5) {
        return true;
      }
      return tokenJaccard(existing.painStatement, candidate.painStatement) >= 0.6;
    });

    if (matchIdx === -1) {
      kept.push({ ...candidate, mergedFrom: [...candidate.mergedFrom] });
    } else {
      const existing = kept[matchIdx]!;
      if (scoreCandidateRecord(candidate) > scoreCandidateRecord(existing)) {
        kept[matchIdx] = {
          ...candidate,
          mergedFrom: [...existing.mergedFrom, existing._id, ...candidate.mergedFrom],
        };
      } else {
        existing.mergedFrom.push(candidate._id, ...candidate.mergedFrom);
      }
    }
  }
  return kept;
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

async function getNextGeneration(itemId: unknown): Promise<number> {
  const existingRecords = await PainRecord.find({ itemId }).lean();
  if (existingRecords.length === 0) {
    return 1;
  }
  return existingRecords.reduce((max, r) => Math.max(max, r.generation ?? 1), 1) + 1;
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
): Promise<{
  extractedCount: number;
  cached: boolean;
  generation: number;
  stages?: {
    modelReturnedCount: number;
    afterValidationCount: number;
    afterMergeCount: number;
    afterQuoteVerificationCount: number;
  };
}> {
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

  const nextGeneration = await getNextGeneration(item._id);

  // Content-hash dedupe across sibling items (unless force re-extract)
  if (!payload.force && item.contentHash) {
    const sibling = await Item.findOne({
      contentHash: item.contentHash,
      _id: { $ne: item._id },
      status: 'extracted',
      extractionStatus: { $in: ['done_with_records', null] },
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
          authorKey: r.authorHandle
            ? `${item.source}:${r.authorHandle}`
            : `${String(item._id)}:${r.authorLabel}`,
          postType: r.postType,
          evidenceVoice: r.evidenceVoice,
          painStatement: r.painStatement,
          verbatimQuote: r.verbatimQuote,
          quoteVerified: r.quoteVerified,
          quoteFragmented: Boolean(r.quoteFragmented),
          payDowngraded: Boolean(r.payDowngraded),
          whoHasIt: r.whoHasIt,
          affectedPopulation: r.affectedPopulation ?? null,
          problemScope: r.problemScope ?? null,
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
        await detachOlderGenerations(item._id);
        await PainRecord.insertMany(cloned);
        item.status = 'extracted';
        item.extractionStatus = 'done_with_records';
        item.errorCode = null;
        item.errorMessage = null;
        item.firstFailedAt = null;
        item.attempts = (item.attempts ?? 0) + 1;
        item.lastAttemptAt = new Date();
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
  const configuredModel =
    payload.modelOverride?.trim() || settings?.llmModels?.extraction?.trim() || undefined;
  const promptVersion =
    payload.promptVersionOverride?.trim() || settings?.promptVersions?.extraction?.trim() || 'v2.1';
  const prompt = loadPrompt('extraction', promptVersion);

  const { userPrompt, authorMap, decodedSource } = buildAnonymizedThread({
    title: item.title,
    body: item.body,
    authorHandle: item.authorHandle,
    topComments: item.topComments ?? [],
    maxInputChars,
  });

  const isV22 = prompt.version === 'v2.2';
  const activeSchemaVersion = isV22 ? RESPONSE_SCHEMA_VERSION_V2_2 : RESPONSE_SCHEMA_VERSION;
  const activeResponseSchema = isV22 ? EXTRACTION_V2_2_RESPONSE_SCHEMA : EXTRACTION_V2_RESPONSE_SCHEMA;

  try {
    let result = await deps.gateway.generateJson({
      systemPrompt: prompt.content,
      userPrompt,
      promptVersion: prompt.version,
      promptContentHash: prompt.contentHash,
      responseSchemaVersion: activeSchemaVersion,
      responseSchema: activeResponseSchema,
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

    let validationResult = validateRecordsIndividually(result.text, isV22);
    let attemptsMade = 1;

    if (!validationResult.isArray || validationResult.rejected.length > 0) {
      const issueLines = !validationResult.isArray
        ? validationResult.parseError || 'Output was not a JSON array'
        : validationResult.rejected
            .map(
              (r) =>
                `Record [${r.index}]: ${r.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`,
            )
            .join('\n');

      const repairPrompt = `${userPrompt}\n\nPREVIOUS OUTPUT HAD INVALID RECORDS:\n${issueLines}\n\nReturn a corrected JSON array where every record strictly matches the schema (for example, shorten any verbatim_quote over 80 words to <= 40 contiguous words copied verbatim from the text).`;

      result = await deps.gateway.generateJson({
        systemPrompt: prompt.content,
        userPrompt: repairPrompt,
        promptVersion: prompt.version,
        promptContentHash: prompt.contentHash,
        responseSchemaVersion: activeSchemaVersion,
        responseSchema: activeResponseSchema,
        temperature: 0.1,
        maxOutputTokens,
        isPrivate: Boolean(item.isPrivate),
        llmTier,
        model: configuredModel,
        limits: settings?.geminiLimits,
        bypassCache: true,
      });
      attemptsMade = 2;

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

      validationResult = validateRecordsIndividually(result.text, isV22);
    }

    if (!item.isPrivate && ExtractionTrace?.create) {
      await ExtractionTrace.create({
        itemId: item._id,
        generation: nextGeneration,
        model: result.model,
        promptVersion: prompt.version,
        rawInput: userPrompt,
        rawOutput: result.text,
        rejectedRecords: validationResult.rejected,
        cached: result.cached,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      });
    }

    const failedValidation =
      !validationResult.isArray ||
      (validationResult.totalCount > 0 && validationResult.valid.length === 0);

    if (failedValidation) {
      const errSummary = !validationResult.isArray
        ? validationResult.parseError || 'Invalid JSON array'
        : validationResult.rejected
            .map((r) => `[${r.index}] ${r.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`)
            .join(' | ');
      const now = new Date();
      item.status = 'extraction_failed';
      item.extractionStatus = 'failed_retryable';
      item.errorCode = 'VALIDATION_FAILED';
      item.errorMessage = `Validation failed after repair retry: ${errSummary}`.slice(0, 500);
      item.extractionError = item.errorMessage;
      item.attempts = (item.attempts ?? 0) + attemptsMade;
      item.lastAttemptAt = now;
      if (!item.firstFailedAt) {
        item.firstFailedAt = now;
      }
      await item.save();
      return { extractedCount: 0, cached: result.cached, generation: nextGeneration };
    }

    const validatedRecords = validationResult.valid;

    const mappedDocs = validatedRecords.map((rec) => {
      const { authorLabel, authorHandle, authorKey } = resolveAuthorInfo(
        rec.author,
        authorMap,
        item.source,
        String(item._id),
      );
      const { trimmed, wasTrimmed, full } = trimQuoteTo40Words(rec.verbatim_quote);
      const quoteCheck = verifyV2QuoteWithDetails(trimmed, decodedSource);

      let paySignal: PaySignalV2 = rec.pay_signal;
      let payDowngraded = false;
      if (paySignal === 'pays_to_solve_this') {
        const payQuoteOk = Boolean(
          rec.pay_evidence && verifyV2QuoteWithDetails(rec.pay_evidence, decodedSource).quoteVerified,
        );
        const hasBuyLang = Boolean(rec.pay_evidence && containsPurchaseLanguage(rec.pay_evidence));
        const hasFirstPerson = Boolean(
          rec.pay_evidence && isFirstPersonStatement(rec.pay_evidence),
        );
        if (!payQuoteOk || !hasBuyLang || !hasFirstPerson) {
          paySignal = 'none';
          payDowngraded = true;
        }
      }

      return {
        _id: new mongoose.Types.ObjectId(),
        itemId: item._id,
        clusterId: null,
        authorLabel,
        authorHandle,
        authorKey,
        postType: rec.post_type,
        evidenceVoice: rec.evidence_voice,
        painStatement: rec.pain_statement,
        verbatimQuote: trimmed,
        verbatimQuoteFull: wasTrimmed ? full : null,
        quoteVerified: quoteCheck.quoteVerified,
        quoteTrimmed: wasTrimmed,
        quoteFragmented: quoteCheck.quoteFragmented,
        payDowngraded,
        whoHasIt: rec.who_has_it,
        affectedPopulation: rec.affected_population ?? null,
        problemScope: rec.problem_scope ?? null,
        currentWorkaround: rec.current_workaround,
        tools: rec.tools_mentioned,
        solutionStatus: rec.solution_status,
        solvedBy: rec.solved_by,
        solvedByIsAnnouncedProduct: computeSolvedByIsAnnouncedProduct(
          rec.post_type,
          rec.solved_by,
          decodedTitle,
        ),
        paySignal,
        payEvidence: rec.pay_evidence,
        frequencySignal: rec.frequency_signal,
        painIntensity: rec.pain_intensity,
        confidence: rec.confidence,
        reason: rec.reason,
        generation: nextGeneration,
        isLatest: true,
        legacy: false,
        mergedFrom: [] as mongoose.Types.ObjectId[],
        promptVersion: prompt.version,
        model: result.model,
      };
    });

    const dedupedDocs = dedupePainRecords(mappedDocs);

    await detachOlderGenerations(item._id);
    if (dedupedDocs.length > 0) {
      await PainRecord.insertMany(dedupedDocs);
    }

    item.status = 'extracted';
    item.extractionStatus = dedupedDocs.length > 0 ? 'done_with_records' : 'done_empty';
    item.errorCode = null;
    item.errorMessage = null;
    item.firstFailedAt = null;
    item.attempts = (item.attempts ?? 0) + attemptsMade;
    item.lastAttemptAt = new Date();
    item.extractionVersion = prompt.version;
    item.extractionError = undefined;
    await item.save();

    const stages = {
      modelReturnedCount: validationResult.totalCount,
      afterValidationCount: validatedRecords.length,
      afterMergeCount: dedupedDocs.length,
      afterQuoteVerificationCount: dedupedDocs.filter((d) => d.quoteVerified).length,
    };

    deps.logger.info(
      {
        itemId: String(item._id),
        title: decodedTitle,
        ...stages,
        rejectedCount: validationResult.rejected.length,
        generation: nextGeneration,
        cached: result.cached,
      },
      'Extraction v2 completed',
    );

    return {
      extractedCount: dedupedDocs.length,
      cached: result.cached,
      generation: nextGeneration,
      stages,
    };
  } catch (err) {
    if (err instanceof PrivateInputRefusedError) {
      item.status = 'extraction_failed';
      item.extractionStatus = 'failed_permanent';
      item.errorCode = 'PRIVATE_REFUSED';
      item.errorMessage = err.message.slice(0, 500);
      item.extractionError = item.errorMessage;
      item.attempts = (item.attempts ?? 0) + 1;
      item.lastAttemptAt = new Date();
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
    if (err instanceof GatewayHttpError) {
      const now = new Date();
      item.status = 'extraction_failed';
      item.extractionStatus = err.retryable ? 'failed_retryable' : 'failed_permanent';
      item.errorCode = err.errorCode;
      item.errorMessage = err.message.slice(0, 500);
      item.extractionError = item.errorMessage;
      item.attempts = (item.attempts ?? 0) + 1;
      item.lastAttemptAt = now;
      if (err.retryable && !item.firstFailedAt) {
        item.firstFailedAt = now;
      }
      await item.save();
      deps.logger.error(
        { itemId: String(item._id), errorCode: err.errorCode, retryable: err.retryable },
        err.message,
      );
      return { extractedCount: 0, cached: false, generation: 0 };
    }

    item.status = 'extraction_failed';
    item.extractionStatus = 'failed_retryable';
    item.errorCode = 'UNKNOWN_ERROR';
    item.errorMessage = (err instanceof Error ? err.message : 'Extraction v2 error').slice(0, 500);
    item.extractionError = item.errorMessage;
    item.attempts = (item.attempts ?? 0) + 1;
    item.lastAttemptAt = new Date();
    if (!item.firstFailedAt) {
      item.firstFailedAt = item.lastAttemptAt;
    }
    await item.save();
    throw err;
  }
}
