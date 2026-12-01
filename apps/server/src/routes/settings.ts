import { AuditLog, LlmUsage, Settings } from '@painradar/db';
import { UpdateSettingsSchema, type UpdateSettingsInput } from '@painradar/shared';
import { Router, type Router as ExpressRouter } from 'express';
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
    const todayDate = new Date().toISOString().slice(0, 10);
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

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

    res.json({
      todayDate,
      todayCostUsd: Number((todayAgg[0]?.cost ?? 0).toFixed(4)),
      dailyBudgetUsd: settings?.budgetCaps?.dailyUsdCap ?? 2.0,
      todayInputTokens: todayAgg[0]?.inputTokens ?? 0,
      todayOutputTokens: todayAgg[0]?.outputTokens ?? 0,
      last7dCostUsd: Number((weekAgg[0]?.cost ?? 0).toFixed(4)),
    });
  } catch (err) {
    next(err);
  }
});
