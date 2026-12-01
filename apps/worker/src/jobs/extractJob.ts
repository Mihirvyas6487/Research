import { Item, LlmUsage, PainPoint, Settings } from '@painradar/db';
import { ExtractionOutputSchema, type ExtractionOutput } from '@painradar/shared';
import type { Queue } from 'bullmq';
import type { Logger } from 'pino';
import type { AnthropicClient } from '../llm/client.js';
import { verifyEvidenceQuote } from '../llm/evidence.js';
import {
  PROMPT_VERSION,
  buildRepairPrompt,
  buildSystemPrompt,
  buildUserPrompt,
} from '../llm/prompt.js';

export interface ExtractJobPayload {
  itemId: string;
}

function todayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function parseJsonResponse(raw: string): ExtractionOutput {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const parsed: unknown = JSON.parse(cleaned);
  return ExtractionOutputSchema.parse(parsed);
}

export async function processExtractJob(
  payload: ExtractJobPayload,
  deps: {
    llmClient: AnthropicClient;
    extractQueue?: Queue;
    logger: Logger;
  },
): Promise<{ status: string; savedCount: number }> {
  const item = await Item.findById(payload.itemId);
  if (!item) {
    deps.logger.warn({ itemId: payload.itemId }, 'Item not found for extraction');
    return { status: 'not_found', savedCount: 0 };
  }

  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const dailyUsdCap = settings?.budgetCaps?.dailyUsdCap ?? 2.0;
  const maxInputChars = settings?.budgetCaps?.maxInputChars ?? 12000;
  const maxOutputTokens = settings?.budgetCaps?.maxOutputTokens ?? 1200;

  // 1. Check contentHash cache (reuse if identical item already extracted with same promptVersion)
  const cachedSibling = await Item.findOne({
    _id: { $ne: item._id },
    contentHash: item.contentHash,
    status: 'extracted',
    extractionVersion: PROMPT_VERSION,
  }).lean();

  if (cachedSibling) {
    const cachedPains = await PainPoint.find({ itemId: cachedSibling._id }).lean();
    await PainPoint.deleteMany({ itemId: item._id });
    for (const p of cachedPains) {
      await PainPoint.create({
        itemId: item._id,
        who: p.who,
        problem: p.problem,
        workaround: p.workaround,
        toolsMentioned: p.toolsMentioned,
        painLevel: p.painLevel,
        payingSignal: p.payingSignal,
        evidenceQuote: p.evidenceQuote,
        model: p.model,
        promptVersion: p.promptVersion,
        confidence: p.confidence,
      });
    }
    item.status = 'extracted';
    item.extractionVersion = PROMPT_VERSION;
    item.extractionError = undefined;
    await item.save();
    deps.logger.info({ itemId: String(item._id) }, 'Reused cached extraction by contentHash');
    return { status: 'extracted_cached', savedCount: cachedPains.length };
  }

  // 2. Enforce daily USD cap before calling LLM
  const dateKey = todayDateKey();
  const todayAgg = await LlmUsage.aggregate<{ totalCost: number }>([
    { $match: { date: dateKey } },
    { $group: { _id: null, totalCost: { $sum: '$estimatedCost' } } },
  ]);
  const spentToday = todayAgg[0]?.totalCost ?? 0;

  if (spentToday >= dailyUsdCap) {
    deps.logger.warn({ spentToday, dailyUsdCap }, 'Daily LLM budget cap reached, pausing queue');
    if (deps.extractQueue) {
      await deps.extractQueue.pause();
    }
    return { status: 'budget_cap_reached', savedCount: 0 };
  }

  // 3. Call LLM + validate with single repair retry
  const systemPrompt = buildSystemPrompt();
  const userPrompt = buildUserPrompt(
    { title: item.title, body: item.body, topComments: item.topComments },
    maxInputChars,
  );

  let output: ExtractionOutput;
  let lastRawText = '';

  const firstCall = await deps.llmClient.complete({
    system: systemPrompt,
    user: userPrompt,
    maxTokens: maxOutputTokens,
  });
  await LlmUsage.create({
    date: dateKey,
    model: firstCall.model,
    inputTokens: firstCall.inputTokens,
    outputTokens: firstCall.outputTokens,
    estimatedCost: firstCall.estimatedCost,
    itemId: item._id,
  });
  lastRawText = firstCall.text;

  try {
    output = parseJsonResponse(lastRawText);
  } catch (firstErr) {
    const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
    deps.logger.warn({ itemId: String(item._id), errMsg }, 'Retrying extraction with repair prompt');

    const repairCall = await deps.llmClient.complete({
      system: systemPrompt,
      user: buildRepairPrompt(lastRawText, errMsg),
      maxTokens: maxOutputTokens,
    });
    await LlmUsage.create({
      date: dateKey,
      model: repairCall.model,
      inputTokens: repairCall.inputTokens,
      outputTokens: repairCall.outputTokens,
      estimatedCost: repairCall.estimatedCost,
      itemId: item._id,
    });

    try {
      output = parseJsonResponse(repairCall.text);
    } catch (secondErr) {
      const secondMsg = secondErr instanceof Error ? secondErr.message : String(secondErr);
      item.status = 'extraction_failed';
      item.extractionError = secondMsg;
      await item.save();
      deps.logger.error({ itemId: String(item._id), secondMsg }, 'Extraction failed after repair');
      return { status: 'extraction_failed', savedCount: 0 };
    }
  }

  // 4. Evidence check & save
  await PainPoint.deleteMany({ itemId: item._id });
  let savedCount = 0;

  if (output.hasPainPoint) {
    for (const p of output.painPoints) {
      const validEvidence = verifyEvidenceQuote(p.evidenceQuote, {
        title: item.title,
        body: item.body,
        topComments: item.topComments,
      });
      if (!validEvidence) {
        deps.logger.warn(
          { itemId: String(item._id), quoteLen: p.evidenceQuote.length },
          'Discarded pain point failing verbatim evidence check',
        );
        continue;
      }

      await PainPoint.create({
        itemId: item._id,
        who: p.who,
        problem: p.problem,
        workaround: p.workaround,
        toolsMentioned: p.toolsMentioned,
        painLevel: p.painLevel,
        payingSignal: p.payingSignal,
        evidenceQuote: p.evidenceQuote,
        model: firstCall.model,
        promptVersion: PROMPT_VERSION,
        confidence: p.confidence,
      });
      savedCount += 1;
    }
  }

  item.status = 'extracted';
  item.extractionVersion = PROMPT_VERSION;
  item.extractionError = undefined;
  await item.save();

  deps.logger.info({ itemId: String(item._id), savedCount }, 'Extraction completed');
  return { status: 'extracted', savedCount };
}
