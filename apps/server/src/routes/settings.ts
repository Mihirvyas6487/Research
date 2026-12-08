import { AuditLog, LlmUsage, Settings } from '@painradar/db';
import { UpdateSettingsSchema, type UpdateSettingsInput } from '@painradar/shared';
import { getPacificDateKey, PAUSE_REASON_KEY, PAUSE_UNTIL_KEY } from '@painradar/worker';
import { Router, type Router as ExpressRouter } from 'express';
import { getEnv } from '../config/env.js';
import { getRedis } from '../config/redis.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';

export const settingsRouter: ExpressRouter = Router();
settingsRouter.use(requireAuth);

export const llmRouter: ExpressRouter = Router();
llmRouter.use(requireAuth);

settingsRouter.get('/', async (_req, res, next) => {
  try {
    const doc = await Settings.findOneAndUpdate(
      { singletonKey: 'global' },
      { $setOnInsert: { singletonKey: 'global' } },
      { new: true, upsert: true },
    ).lean();
    res.json({ settings: doc });
  } catch (err) {
    next(err);
  }
});

settingsRouter.patch('/', validateBody(UpdateSettingsSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = req.body as UpdateSettingsInput;
    const setOps: Record<string, unknown> = {};

    if (body.thresholds) {
      for (const [k, v] of Object.entries(body.thresholds)) {
        if (v !== undefined) setOps[`thresholds.${k}`] = v;
      }
    }
    if (body.budgetCaps) {
      for (const [k, v] of Object.entries(body.budgetCaps)) {
        if (v !== undefined) setOps[`budgetCaps.${k}`] = v;
      }
    }
    if (body.signalPhrases !== undefined) setOps.signalPhrases = body.signalPhrases;
    if (body.blocklistedCommunities !== undefined) {
      setOps.blocklistedCommunities = body.blocklistedCommunities;
    }
    if (body.llmTier !== undefined) setOps.llmTier = body.llmTier;
    if (body.llmModels) {
      for (const [k, v] of Object.entries(body.llmModels)) {
        if (v !== undefined) setOps[`llmModels.${k}`] = v;
      }
    }
    if (body.promptVersions) {
      for (const [k, v] of Object.entries(body.promptVersions)) {
        if (v !== undefined) setOps[`promptVersions.${k}`] = v;
      }
    }
    if (body.scopeFiltering) {
      for (const [k, v] of Object.entries(body.scopeFiltering)) {
        if (v !== undefined) setOps[`scopeFiltering.${k}`] = v;
      }
    }
    if (body.brainEligibility) {
      for (const [k, v] of Object.entries(body.brainEligibility)) {
        if (v !== undefined) setOps[`brainEligibility.${k}`] = v;
      }
    }
    if (body.constraintProfile) {
      for (const [k, v] of Object.entries(body.constraintProfile)) {
        if (v !== undefined) setOps[`constraintProfile.${k}`] = v;
      }
    }
    if (body.brainTemperatures) {
      for (const [k, v] of Object.entries(body.brainTemperatures)) {
        if (v !== undefined) setOps[`brainTemperatures.${k}`] = v;
      }
    }
    if (body.brainNightlyTopK !== undefined) setOps.brainNightlyTopK = body.brainNightlyTopK;
    if (body.brainNightlyEnabled !== undefined) {
      setOps.brainNightlyEnabled = body.brainNightlyEnabled;
    }
    if (body.brainReserveRpd !== undefined) setOps.brainReserveRpd = body.brainReserveRpd;
    if (body.geminiLimits !== undefined) setOps.geminiLimits = body.geminiLimits;
    if (body.emailNotifications) {
      const { events, ...rest } = body.emailNotifications;
      for (const [k, v] of Object.entries(rest)) {
        if (v !== undefined) setOps[`emailNotifications.${k}`] = v;
      }
      if (events) {
        for (const [k, v] of Object.entries(events)) {
          if (v !== undefined) setOps[`emailNotifications.events.${k}`] = v;
        }
      }
    }
    if (body.retentionDays !== undefined) setOps.retentionDays = body.retentionDays;

    const updated = await Settings.findOneAndUpdate(
      { singletonKey: 'global' },
      { $set: setOps },
      { new: true, upsert: true },
    ).lean();

    await AuditLog.create({
      event: 'settings.updated',
      userId: req.user?.id,
      metadata: { updatedKeys: Object.keys(setOps) },
    });

    res.json({ settings: updated });
  } catch (err) {
    next(err);
  }
});

llmRouter.get('/usage', async (_req, res, next) => {
  try {
    const env = getEnv();
    const todayDate = getPacificDateKey();
    const sevenDaysAgo = getPacificDateKey(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000));
    const redis = getRedis(env.REDIS_URL);

    const [settings, todayAgg, weekAgg] = await Promise.all([
      Settings.findOne({ singletonKey: 'global' }).lean(),
      LlmUsage.aggregate<{
        cost: number;
        inputTokens: number;
        outputTokens: number;
      }>([
        { $match: { date: todayDate } },
        {
          $group: {
            _id: null,
            cost: { $sum: '$estimatedCost' },
            inputTokens: { $sum: '$inputTokens' },
            outputTokens: { $sum: '$outputTokens' },
          },
        },
      ]),
      LlmUsage.aggregate<{ cost: number }>([
        { $match: { date: { $gte: sevenDaysAgo } } },
        { $group: { _id: null, cost: { $sum: '$estimatedCost' } } },
      ]),
    ]);

    const activeModel =
      settings?.llmModels?.extraction?.trim() || env.LLM_MODEL?.trim() || 'unconfigured';
    const rpdKey = `llm:rpd:${activeModel}:${todayDate}`;
    const [rawRpd, pausedUntil, pausedReason] = await redis.mget(
      rpdKey,
      PAUSE_UNTIL_KEY,
      PAUSE_REASON_KEY,
    );
    const modelLimit =
      settings?.geminiLimits?.[activeModel] ?? settings?.geminiLimits?.default;

    res.json({
      todayDate,
      todayCostUsd: Number((todayAgg[0]?.cost ?? 0).toFixed(4)),
      dailyBudgetUsd: settings?.budgetCaps?.dailyUsdCap ?? 2.0,
      todayInputTokens: todayAgg[0]?.inputTokens ?? 0,
      todayOutputTokens: todayAgg[0]?.outputTokens ?? 0,
      last7dCostUsd: Number((weekAgg[0]?.cost ?? 0).toFixed(4)),
      todayRequests: rawRpd ? Number.parseInt(rawRpd, 10) || 0 : 0,
      dailyRequestLimit: modelLimit?.rpd ?? 20,
      model: activeModel,
      pausedUntil: pausedUntil || null,
      pausedReason: pausedReason || null,
    });
  } catch (err) {
    next(err);
  }
});
