import crypto from 'node:crypto';
import { BrainRun, Cluster, KillLog, OpportunityBrief, Settings } from '@painradar/db';
import {
  ANALYSIS_SCHEMA_VERSION,
  AnalysisV2Schema,
  type AnalysisV2,
  type BrainVerdict,
  type BriefStatus,
  type HoldType,
} from '@painradar/shared';
import type { Queue } from 'bullmq';
import type { Logger } from 'pino';
import { buildClusterDossier, type ClusterDossier } from '../brain/dossier.js';
import { runPhase3ForBrief, runSpeculativeConceptsDryRun } from '../brain/phase3.js';
import {
  GatewayHttpError,
  PrivateInputRefusedError,
  QuotaPausedError,
  type GeminiGateway,
} from '../llm/gateway.js';
import { loadPrompt } from '../llm/promptRegistry.js';
import { defaultEmailCoordinator } from '../notify/emailService.js';

export interface BrainJobPayload {
  clusterId: string;
  briefId?: string;
  jobType?: 'analysis' | 'phase3' | 'speculative_concepts';
  stage?: 'all' | 'concepts' | 'evidence_plan';
  force?: boolean;
  dryRun?: boolean;
  pipelineRunId?: string;
}

export const ANALYSIS_V2_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    problem_as_job_to_be_done: { type: 'STRING' },
    segment: { type: 'STRING' },
    frequency_and_severity: { type: 'STRING' },
    alternatives_in_evidence: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          note: { type: 'STRING' },
          record_ids: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['name', 'note', 'record_ids'],
      },
    },
    disconfirming_evidence: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          point: { type: 'STRING' },
          record_ids: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['point', 'record_ids'],
      },
    },
    product_feedback: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          point: { type: 'STRING' },
          record_ids: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['point', 'record_ids'],
      },
    },
    gap_hypothesis: { type: 'STRING' },
    evidence_strength: { type: 'STRING', enum: ['strong', 'moderate', 'weak'] },
    claims: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          claim: { type: 'STRING' },
          record_ids: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['claim', 'record_ids'],
      },
    },
    missing_evidence: { type: 'ARRAY', items: { type: 'STRING' } },
    verdict: { type: 'STRING', enum: ['proceed', 'hold', 'drop'] },
    verdict_reason: { type: 'STRING' },
  },
  required: [
    'problem_as_job_to_be_done',
    'segment',
    'frequency_and_severity',
    'alternatives_in_evidence',
    'disconfirming_evidence',
    'product_feedback',
    'gap_hypothesis',
    'evidence_strength',
    'claims',
    'missing_evidence',
    'verdict',
    'verdict_reason',
  ],
};

export const ANALYSIS_V2_1_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    cluster_label: { type: 'STRING' },
    ...(ANALYSIS_V2_RESPONSE_SCHEMA.properties as Record<string, unknown>),
    sub_problems: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          label: { type: 'STRING' },
          record_ids: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['label', 'record_ids'],
      },
    },
    cluster_coherence: { type: 'STRING', enum: ['coherent', 'mixed', 'incoherent'] },
  },
  required: [
    'cluster_label',
    ...(ANALYSIS_V2_RESPONSE_SCHEMA.required as string[]),
    'sub_problems',
    'cluster_coherence',
  ],
};

export const ANALYSIS_V2_2_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    ...(ANALYSIS_V2_1_RESPONSE_SCHEMA.properties as Record<string, unknown>),
    hold_type: {
      type: 'STRING',
      enum: [
        'pain_evidence_missing',
        'payment_evidence_missing',
        'scope_mixed',
        'product_feedback_only',
        'other',
      ],
      nullable: true,
    },
  },
  required: [...(ANALYSIS_V2_1_RESPONSE_SCHEMA.required as string[]), 'hold_type'],
};

function stripJsonFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function stripRecordIdsFromText(text: string, idsToRemove: Set<string>): string {
  let out = text;
  for (const id of idsToRemove) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`\\b${escaped}\\b`, 'g'), '');
  }
  return out
    .replace(/\(\s*,*\s*\)/g, '')
    .replace(/,\s*,+/g, ',')
    .replace(/\[\s*,*\s*\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim();
}

export function validateAndFilterAnalysisClaims(
  rawText: string,
  validRecordIds: Set<string>,
): {
  valid: boolean;
  allProductFeedbackOnly?: boolean;
  analysis: AnalysisV2 | null;
  rejectedClaims: Array<{ claim: string; reason: string }>;
  errorSummary: string;
} {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonFences(rawText));
  } catch (err) {
    return {
      valid: false,
      analysis: null,
      rejectedClaims: [],
      errorSummary: err instanceof Error ? err.message : 'Invalid JSON output',
    };
  }

  const parsed = AnalysisV2Schema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      valid: false,
      analysis: null,
      rejectedClaims: [],
      errorSummary: parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; '),
    };
  }

  const filterIds = (ids: string[]) => ids.filter((id) => validRecordIds.has(id));
  const cleanedProductFeedback = parsed.data.product_feedback.map((p) => ({
    ...p,
    record_ids: filterIds(p.record_ids),
  }));
  const productFeedbackIds = new Set(
    cleanedProductFeedback.flatMap((p) => p.record_ids),
  );

  const rejectedClaims: Array<{ claim: string; reason: string }> = [];
  const keptClaims: AnalysisV2['claims'] = [];

  for (const c of parsed.data.claims) {
    const validNonPfIds = c.record_ids.filter(
      (id) => validRecordIds.has(id) && !productFeedbackIds.has(id),
    );
    const invalidIds = c.record_ids.filter((id) => !validRecordIds.has(id));
    const pfIds = c.record_ids.filter((id) => productFeedbackIds.has(id));

    if (validNonPfIds.length === 0) {
      const reasons: string[] = [];
      if (invalidIds.length > 0) reasons.push(`Unknown record_ids: ${invalidIds.join(', ')}`);
      if (pfIds.length > 0) reasons.push(`Product-feedback record_ids excluded: ${pfIds.join(', ')}`);
      rejectedClaims.push({
        claim: c.claim,
        reason: reasons.join('; ') || 'No valid non-product-feedback record_ids',
      });
    } else {
      keptClaims.push({ claim: c.claim, record_ids: validNonPfIds });
    }
  }

  const cleanedFreq = stripRecordIdsFromText(
    parsed.data.frequency_and_severity,
    productFeedbackIds,
  );

  const allRecordsAreProductFeedback =
    validRecordIds.size > 0 && productFeedbackIds.size === validRecordIds.size;

  if (keptClaims.length === 0) {
    if (allRecordsAreProductFeedback) {
      return {
        valid: true,
        allProductFeedbackOnly: true,
        analysis: {
          ...parsed.data,
          frequency_and_severity:
            cleanedFreq || 'Only product-feedback records are present in this cluster.',
          claims: [],
          alternatives_in_evidence: parsed.data.alternatives_in_evidence.map((a) => ({
            ...a,
            record_ids: filterIds(a.record_ids),
          })),
          disconfirming_evidence: parsed.data.disconfirming_evidence.map((d) => ({
            ...d,
            record_ids: filterIds(d.record_ids),
          })),
          product_feedback: cleanedProductFeedback,
          sub_problems: (parsed.data.sub_problems ?? []).map((sp) => ({
            ...sp,
            record_ids: filterIds(sp.record_ids),
          })),
          verdict: 'hold',
          hold_type: 'product_feedback_only',
          verdict_reason: 'only product-feedback evidence',
        },
        rejectedClaims,
        errorSummary: '',
      };
    }

    return {
      valid: false,
      analysis: null,
      rejectedClaims,
      errorSummary: 'No claims with valid non-product-feedback dossier record_ids remained after validation.',
    };
  }

  const cleaned: AnalysisV2 = {
    ...parsed.data,
    frequency_and_severity: cleanedFreq || parsed.data.frequency_and_severity,
    claims: keptClaims,
    alternatives_in_evidence: parsed.data.alternatives_in_evidence.map((a) => ({
      ...a,
      record_ids: filterIds(a.record_ids),
    })),
    disconfirming_evidence: parsed.data.disconfirming_evidence.map((d) => ({
      ...d,
      record_ids: filterIds(d.record_ids),
    })),
    product_feedback: cleanedProductFeedback,
    sub_problems: (parsed.data.sub_problems ?? []).map((sp) => ({
      ...sp,
      record_ids: filterIds(sp.record_ids),
    })),
    hold_type:
      parsed.data.verdict === 'hold'
        ? (parsed.data.hold_type ??
          (parsed.data.cluster_coherence === 'mixed' ||
          parsed.data.cluster_coherence === 'incoherent'
            ? 'scope_mixed'
            : 'other'))
        : null,
  };

  return {
    valid: true,
    allProductFeedbackOnly: false,
    analysis: cleaned,
    rejectedClaims,
    errorSummary: '',
  };
}

export function applyVerdictGuardrails(
  analysis: AnalysisV2,
  dossier: Pick<ClusterDossier, 'distinctNonBuilderAuthors' | 'allBuilderPitch'>,
): {
  verdict: BrainVerdict;
  holdType: HoldType | null;
  verdictReason: string;
  downgradedFromProceed: boolean;
} {
  if (analysis.verdict !== 'proceed') {
    return {
      verdict: analysis.verdict,
      holdType: analysis.verdict === 'hold' ? (analysis.hold_type ?? 'other') : null,
      verdictReason: analysis.verdict_reason,
      downgradedFromProceed: false,
    };
  }

  if (dossier.allBuilderPitch) {
    return {
      verdict: 'hold',
      holdType: 'pain_evidence_missing',
      verdictReason: `Downgraded from proceed to hold: all records are builder_pitch. (${analysis.verdict_reason})`,
      downgradedFromProceed: true,
    };
  }

  if (dossier.distinctNonBuilderAuthors < 3) {
    return {
      verdict: 'hold',
      holdType: 'pain_evidence_missing',
      verdictReason: `Downgraded from proceed to hold: distinct non-builder authors (${dossier.distinctNonBuilderAuthors}) < 3. (${analysis.verdict_reason})`,
      downgradedFromProceed: true,
    };
  }

  return {
    verdict: 'proceed',
    holdType: null,
    verdictReason: analysis.verdict_reason,
    downgradedFromProceed: false,
  };
}

export async function processBrainJob(
  payload: BrainJobPayload,
  deps: {
    gateway: GeminiGateway;
    extractQueue?: Queue;
    brainQueue?: Queue;
    logger: Logger;
  },
): Promise<{
  status:
    | 'completed'
    | 'insufficient_evidence'
    | 'unchanged_skipped'
    | 'deferred_for_extraction'
    | 'failed_retryable'
    | 'failed_permanent';
  briefId?: string;
  verdict?: BrainVerdict | null;
  errorCode?: string;
}> {
  const settings = await Settings.findOne({ singletonKey: 'global' }).lean();
  const configuredModel =
    settings?.llmModels?.analysis?.trim() ||
    settings?.llmModels?.extraction?.trim() ||
    undefined;

  // Extraction always has priority: defer if extractQueue has waiting/active jobs or RPD is near reserve
  if (deps.extractQueue) {
    const counts = await deps.extractQueue.getJobCounts('waiting', 'active');
    const busyCount = (counts.waiting ?? 0) + (counts.active ?? 0);
    if (busyCount > 0) {
      if (deps.brainQueue) {
        await deps.brainQueue.add('analyze-cluster', payload, {
          delay: 60_000,
          jobId: `brain-defer-${payload.clusterId}-${Date.now()}`,
        });
      }
      deps.logger.info(
        { clusterId: payload.clusterId, extractBusy: busyCount },
        'Deferring brain analysis because extraction queue is busy',
      );
      return { status: 'deferred_for_extraction' };
    }
  }

  if (payload.jobType === 'speculative_concepts' && payload.briefId) {
    const specRes = await runSpeculativeConceptsDryRun(payload.briefId, {
      gateway: deps.gateway,
      logger: deps.logger,
    });
    return {
      status: specRes.status === 'failed_retryable' ? 'failed_retryable' : 'completed',
      briefId: payload.briefId,
      errorCode: specRes.errorCode ?? undefined,
    };
  }

  if (payload.jobType === 'phase3' && payload.briefId) {
    const p3Res = await runPhase3ForBrief(payload.briefId, {
      gateway: deps.gateway,
      logger: deps.logger,
      stage: payload.stage ?? 'all',
      force: payload.force,
    });
    return {
      status: p3Res.status.includes('failed') ? 'failed_retryable' : 'completed',
      briefId: payload.briefId,
    };
  }

  const reserveRpd = settings?.brainReserveRpd ?? 5;
  if (reserveRpd > 0 && configuredModel) {
    const usage = await deps.gateway.getDailyUsage(configuredModel);
    const limit =
      settings?.geminiLimits?.[configuredModel]?.rpd ?? settings?.geminiLimits?.default?.rpd ?? 20;
    if (usage.requests + reserveRpd >= limit) {
      deps.logger.info(
        { clusterId: payload.clusterId, requests: usage.requests, limit, reserveRpd },
        'Deferring brain analysis to preserve daily extraction quota',
      );
      return { status: 'deferred_for_extraction' };
    }
  }

  const isDryRun = Boolean(payload.dryRun);
  const built = await buildClusterDossier(payload.clusterId, {
    skipClusterUpdate: isDryRun,
  });
  if (!isDryRun && !built.eligible) {
    deps.logger.info(
      { clusterId: payload.clusterId, reason: built.eligibilityReason },
      'Cluster ineligible for brain analysis',
    );
    return { status: 'insufficient_evidence' };
  }
  if (isDryRun && built.dossier.recordCount === 0) {
    deps.logger.info(
      { clusterId: payload.clusterId },
      'Cluster has 0 eligible records for dry run',
    );
    return { status: 'insufficient_evidence' };
  }

  const promptVersion = settings?.promptVersions?.analysis?.trim() || 'v2.2';
  const prompt = loadPrompt('analysis', promptVersion);
  const responseSchema =
    prompt.version === 'v2.2'
      ? ANALYSIS_V2_2_RESPONSE_SCHEMA
      : prompt.version === 'v2.1'
        ? ANALYSIS_V2_1_RESPONSE_SCHEMA
        : ANALYSIS_V2_RESPONSE_SCHEMA;

  const existingBrief = await OpportunityBrief.findOne({
    clusterId: payload.clusterId,
    isDryRun,
  }).lean();
  if (
    !isDryRun &&
    !payload.force &&
    existingBrief &&
    existingBrief.dossierHash === built.dossierHash &&
    existingBrief.promptVersions?.analysis === prompt.version &&
    (existingBrief.status === 'hold' ||
      existingBrief.status === 'awaiting_concepts' ||
      existingBrief.status === 'dropped')
  ) {
    return {
      status: 'unchanged_skipped',
      briefId: String(existingBrief._id),
      verdict: existingBrief.verdict,
    };
  }

  const llmTier = settings?.llmTier ?? (process.env.LLM_TIER === 'paid' ? 'paid' : 'free');
  const userPrompt = `CLUSTER DOSSIER:\n${JSON.stringify(built.dossier, null, 2)}`;
  const inputHash = crypto.createHash('sha256').update(userPrompt).digest('hex');
  const validIds = new Set(built.dossier.records.map((r) => r.id));

  let attemptsMade = 0;
  const now = new Date();
  const traceExpiresAt = built.dossier.hasPrivateSource
    ? null
    : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  try {
    let result = await deps.gateway.generateJson({
      systemPrompt: prompt.content,
      userPrompt,
      promptVersion: prompt.version,
      promptContentHash: prompt.contentHash,
      responseSchemaVersion: ANALYSIS_SCHEMA_VERSION,
      responseSchema,
      temperature: 0.2,
      maxOutputTokens: 2048,
      isPrivate: built.dossier.hasPrivateSource,
      llmTier,
      model: configuredModel,
      limits: settings?.geminiLimits,
      bypassCache: Boolean(payload.force),
    });
    attemptsMade = 1;

    let validation = validateAndFilterAnalysisClaims(result.text, validIds);
    if (!validation.valid) {
      const repairPrompt = `${userPrompt}\n\nPREVIOUS OUTPUT FAILED VALIDATION:\n${validation.errorSummary}\n${
        validation.rejectedClaims.length > 0
          ? `Rejected claims: ${JSON.stringify(validation.rejectedClaims)}\n`
          : ''
      }Return a corrected JSON object where every claim cites valid record_ids from the dossier.`;

      result = await deps.gateway.generateJson({
        systemPrompt: prompt.content,
        userPrompt: repairPrompt,
        promptVersion: prompt.version,
        promptContentHash: prompt.contentHash,
        responseSchemaVersion: ANALYSIS_SCHEMA_VERSION,
        responseSchema,
        temperature: 0.2,
        maxOutputTokens: 2048,
        isPrivate: built.dossier.hasPrivateSource,
        llmTier,
        model: configuredModel,
        limits: settings?.geminiLimits,
        bypassCache: true,
      });
      attemptsMade = 2;
      validation = validateAndFilterAnalysisClaims(result.text, validIds);
    }

    if (!validation.valid || !validation.analysis) {
      await BrainRun.create({
        type: 'analysis',
        clusterId: payload.clusterId,
        promptVersion: prompt.version,
        model: result.model,
        inputHash,
        dossierHash: built.dossierHash,
        status: 'failed_retryable',
        tokensIn: result.inputTokens,
        tokensOut: result.outputTokens,
        errorCode: 'VALIDATION_FAILED',
        error: validation.errorSummary,
        rawInput: built.dossier.hasPrivateSource ? null : userPrompt,
        rawOutput: built.dossier.hasPrivateSource ? null : result.text,
        rejectedClaims: validation.rejectedClaims,
        expiresAt: traceExpiresAt,
      });

      const brief = await OpportunityBrief.findOneAndUpdate(
        { clusterId: payload.clusterId, isDryRun },
        {
          $set: {
            dossierHash: built.dossierHash,
            isDryRun,
            ineligibilityReason: built.eligible ? null : built.eligibilityReason,
            status: 'failed_retryable',
            errorCode: 'VALIDATION_FAILED',
            errorMessage: validation.errorSummary.slice(0, 500),
            lastAttemptAt: now,
            promptVersions: { analysis: prompt.version },
            model: result.model,
            rawInput: built.dossier.hasPrivateSource ? null : userPrompt,
            rawOutput: built.dossier.hasPrivateSource ? null : result.text,
            traceExpiresAt,
          },
          $inc: { attempts: attemptsMade },
          $setOnInsert: { firstFailedAt: now },
        },
        { upsert: true, new: true },
      );

      return {
        status: 'failed_retryable',
        briefId: String(brief._id),
        errorCode: 'VALIDATION_FAILED',
      };
    }

    const { verdict, holdType, verdictReason, downgradedFromProceed } = applyVerdictGuardrails(
      validation.analysis,
      built.dossier,
    );
    const finalAnalysis: AnalysisV2 = {
      ...validation.analysis,
      verdict,
      hold_type: holdType,
      verdict_reason: verdictReason,
    };

    const briefStatus: BriefStatus = isDryRun
      ? 'dry_run'
      : verdict === 'proceed'
        ? 'awaiting_concepts'
        : verdict === 'hold'
          ? 'hold'
          : 'dropped';

    await BrainRun.create({
      type: 'analysis',
      clusterId: payload.clusterId,
      promptVersion: prompt.version,
      model: result.model,
      inputHash,
      dossierHash: built.dossierHash,
      status: 'completed',
      tokensIn: result.inputTokens,
      tokensOut: result.outputTokens,
      errorCode: null,
      error: null,
      rawInput: built.dossier.hasPrivateSource ? null : userPrompt,
      rawOutput: built.dossier.hasPrivateSource ? null : result.text,
      rejectedClaims: validation.rejectedClaims,
      expiresAt: traceExpiresAt,
    });

    const brief = await OpportunityBrief.findOneAndUpdate(
      { clusterId: payload.clusterId, isDryRun },
      {
        $set: {
          dossierHash: built.dossierHash,
          isDryRun,
          ineligibilityReason: built.eligible ? null : built.eligibilityReason,
          analysis: finalAnalysis,
          verdict,
          holdType,
          verdictReason,
          downgradedFromProceed,
          status: briefStatus,
          errorCode: null,
          errorMessage: null,
          lastAttemptAt: now,
          firstFailedAt: null,
          promptVersions: { analysis: prompt.version },
          model: result.model,
          rawInput: built.dossier.hasPrivateSource ? null : userPrompt,
          rawOutput: built.dossier.hasPrivateSource ? null : result.text,
          traceExpiresAt,
          ...(!isDryRun && verdict === 'drop' ? { killReason: verdictReason } : {}),
        },
        $inc: { attempts: attemptsMade },
      },
      { upsert: true, new: true },
    );

    if (!isDryRun) {
      await KillLog.updateMany?.(
        { clusterId: payload.clusterId, origin: 'auto_drop', superseded: { $ne: true } },
        { $set: { superseded: true, supersededAt: now } },
      );
    }

    if (!isDryRun && verdict === 'drop') {
      await KillLog.create({
        briefId: brief._id,
        clusterId: payload.clusterId,
        conceptOneLiner: finalAnalysis.problem_as_job_to_be_done,
        reason: verdictReason,
        tags: ['auto_drop', finalAnalysis.evidence_strength],
        origin: 'auto_drop',
        superseded: false,
      });
    }

    if (!isDryRun) {
      await Cluster.updateOne(
        { _id: payload.clusterId },
        { $set: { lastBrainRunAt: now } },
      );

      await defaultEmailCoordinator
        .enqueueEvent({
          eventKey: `brief-ready:analysis:${String(brief._id)}:${built.dossierHash}`,
          eventType: 'briefReady',
          title: `Brief analysis ready: ${built.dossier.clusterTitle}`,
          summaryLines: [
            `Verdict: ${verdict}${holdType ? ` (${holdType})` : ''}`,
            `Evidence strength: ${finalAnalysis.evidence_strength}`,
          ],
          linkPath: `/brain/${String(brief._id)}`,
        })
        .catch(() => undefined);

      if (deps.brainQueue && (verdict === 'proceed' || verdict === 'hold')) {
        await deps.brainQueue.add(
          verdict === 'proceed' ? 'phase3-concepts' : 'phase3-evidence-plan',
          {
            clusterId: payload.clusterId,
            briefId: String(brief._id),
            jobType: 'phase3',
            stage: verdict === 'proceed' ? 'concepts' : 'evidence_plan',
          },
          {
            jobId: `phase3-${String(brief._id)}-${built.dossierHash}`,
          },
        );
      }
    }

    return {
      status: 'completed',
      briefId: String(brief._id),
      verdict,
    };
  } catch (err) {
    if (err instanceof QuotaPausedError) {
      throw err;
    }

    const isPermanent =
      err instanceof PrivateInputRefusedError ||
      (err instanceof GatewayHttpError && !err.retryable);
    const errorCode =
      err instanceof PrivateInputRefusedError
        ? 'PRIVATE_REFUSED'
        : err instanceof GatewayHttpError
          ? err.errorCode
          : 'UNKNOWN_ERROR';
    const errorMessage = (err instanceof Error ? err.message : 'Brain analysis error').slice(0, 500);
    const failStatus = isPermanent ? 'failed_permanent' : 'failed_retryable';

    await BrainRun.create({
      type: 'analysis',
      clusterId: payload.clusterId,
      promptVersion: prompt.version,
      model: configuredModel || 'unconfigured',
      inputHash,
      dossierHash: built.dossierHash,
      status: failStatus,
      tokensIn: 0,
      tokensOut: 0,
      errorCode,
      error: errorMessage,
      rawInput: built.dossier.hasPrivateSource ? null : userPrompt,
      rawOutput: null,
      rejectedClaims: [],
      expiresAt: traceExpiresAt,
    });

    const brief = await OpportunityBrief.findOneAndUpdate(
      { clusterId: payload.clusterId, isDryRun },
      {
        $set: {
          dossierHash: built.dossierHash,
          isDryRun,
          ineligibilityReason: built.eligible ? null : built.eligibilityReason,
          status: failStatus,
          errorCode,
          errorMessage,
          lastAttemptAt: now,
          promptVersions: { analysis: prompt.version },
          model: configuredModel || null,
        },
        $inc: { attempts: 1 },
        $setOnInsert: { firstFailedAt: now },
      },
      { upsert: true, new: true },
    );

    return {
      status: failStatus,
      briefId: String(brief._id),
      errorCode,
    };
  }
}
