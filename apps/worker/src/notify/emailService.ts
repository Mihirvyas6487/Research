import { Notification, NotificationLog, Settings, User } from '@painradar/db';
import type { Logger } from 'pino';
import { createEmailProvider, type EmailProvider } from './emailProvider.js';
import { isInQuietHours, type QuietHoursConfig } from './rules.js';

export type EmailEventType =
  | 'pipelineRunFinished'
  | 'clusterEligible'
  | 'briefReady'
  | 'longManualJobFinished'
  | 'problemAlerts'
  | 'weeklySummary';

export interface EmailEventInput {
  eventKey: string;
  eventType: EmailEventType;
  title: string;
  summaryLines: string[];
  linkPath: string;
  durationSeconds?: number;
}

export interface EmailSettingsSnapshot {
  recipientEmail: string;
  dailyCap: number;
  bundleWindowMinutes: number;
  longJobThresholdSeconds: number;
  events: Record<EmailEventType, boolean>;
  quietHours: QuietHoursConfig;
  timezone: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderEmailContent(
  events: EmailEventInput[],
  baseUrl: string,
): { subject: string; text: string; html: string } {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const subject =
    events.length === 1
      ? `[PainRadar] ${events[0]!.title}`
      : `[PainRadar] ${events.length} updates: ${events.map((e) => e.title).slice(0, 2).join(', ')}`;

  const textParts = events.map((ev) => {
    const url = `${cleanBase}${ev.linkPath}`;
    return [ev.title, ...ev.summaryLines, `Open: ${url}`].join('\n');
  });
  const text = textParts.join('\n\n---\n\n');

  const htmlSections = events.map((ev) => {
    const url = `${cleanBase}${ev.linkPath}`;
    const items = ev.summaryLines.map((l) => `<li>${escapeHtml(l)}</li>`).join('');
    return `<div style="margin-bottom:16px;padding:12px;border:1px solid #e2e8f0;border-radius:8px;">
      <h3 style="margin:0 0 8px 0;font-size:15px;">${escapeHtml(ev.title)}</h3>
      <ul style="margin:0 0 8px 18px;padding:0;font-size:13px;">${items}</ul>
      <a href="${escapeHtml(url)}" style="color:#4f46e5;font-size:13px;">Open in PainRadar</a>
    </div>`;
  });

  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;color:#0f172a;">
    ${htmlSections.join('')}
  </div>`;

  return { subject, text, html };
}

export async function loadEmailSettingsSnapshot(): Promise<EmailSettingsSnapshot> {
  const [settings, owner] = await Promise.all([
    Settings.findOne({ singletonKey: 'global' }).lean(),
    User.findOne().lean(),
  ]);

  const emailCfg = settings?.emailNotifications;
  return {
    recipientEmail: emailCfg?.recipientEmail?.trim() || owner?.email || '',
    dailyCap: emailCfg?.dailyCap ?? 10,
    bundleWindowMinutes: emailCfg?.bundleWindowMinutes ?? 15,
    longJobThresholdSeconds: emailCfg?.longJobThresholdSeconds ?? 120,
    events: {
      pipelineRunFinished: emailCfg?.events?.pipelineRunFinished ?? true,
      clusterEligible: emailCfg?.events?.clusterEligible ?? true,
      briefReady: emailCfg?.events?.briefReady ?? true,
      longManualJobFinished: emailCfg?.events?.longManualJobFinished ?? true,
      problemAlerts: emailCfg?.events?.problemAlerts ?? true,
      weeklySummary: emailCfg?.events?.weeklySummary ?? true,
    },
    quietHours: owner?.quietHours ?? { enabled: false, startHour: 22, endHour: 8 },
    timezone: owner?.timezone ?? 'UTC',
  };
}

export class EmailNotificationCoordinator {
  private pending: EmailEventInput[] = [];
  private firstQueuedAtMs: number | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly deps: {
      provider?: EmailProvider;
      logger?: Logger;
      baseUrl?: string;
      nowFn?: () => Date;
      loadSettings?: () => Promise<EmailSettingsSnapshot>;
    } = {},
  ) {}

  private now(): Date {
    return this.deps.nowFn ? this.deps.nowFn() : new Date();
  }

  private getBaseUrl(): string {
    return (
      this.deps.baseUrl ||
      process.env.APP_BASE_URL ||
      process.env.CLIENT_ORIGIN ||
      'http://localhost:5173'
    );
  }

  private getProvider(): EmailProvider {
    return this.deps.provider ?? createEmailProvider();
  }

  async enqueueEvent(
    event: EmailEventInput,
    options: { flushImmediately?: boolean; bypassRules?: boolean } = {},
  ): Promise<{ status: string }> {
    try {
      const cfg = this.deps.loadSettings
        ? await this.deps.loadSettings()
        : await loadEmailSettingsSnapshot();

      if (!options.bypassRules) {
        if (!cfg.events[event.eventType]) {
          return { status: 'disabled_event' };
        }
        if (
          event.eventType === 'longManualJobFinished' &&
          (event.durationSeconds ?? 0) < cfg.longJobThresholdSeconds
        ) {
          return { status: 'below_long_job_threshold' };
        }
      }

      const existing = await NotificationLog.findOne({ eventKey: event.eventKey }).lean();
      if (existing) {
        return { status: 'deduped' };
      }

      this.pending.push(event);
      if (this.firstQueuedAtMs === null) {
        this.firstQueuedAtMs = this.now().getTime();
      }

      if (options.flushImmediately) {
        return await this.flush({ bypassRules: options.bypassRules });
      }

      const windowMs = Math.max(1, cfg.bundleWindowMinutes) * 60 * 1000;
      const elapsed = this.now().getTime() - this.firstQueuedAtMs;
      if (elapsed >= windowMs) {
        return await this.flush({ bypassRules: options.bypassRules });
      }

      if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          void this.flush();
        }, Math.max(50, windowMs - elapsed));
      }

      return { status: 'bundled_pending' };
    } catch (err) {
      this.deps.logger?.error({ err }, 'Failed while queuing email notification');
      return { status: 'failed' };
    }
  }

  async flush(options: { bypassRules?: boolean } = {}): Promise<{ status: string }> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.pending.length === 0) {
      return { status: 'empty' };
    }

    const batch = [...this.pending];
    this.pending = [];
    this.firstQueuedAtMs = null;

    const now = this.now();
    let recipient = '';

    try {
      const cfg = this.deps.loadSettings
        ? await this.deps.loadSettings()
        : await loadEmailSettingsSnapshot();
      recipient = cfg.recipientEmail;

      if (!recipient) {
        return { status: 'no_recipient' };
      }

      // Dedupe again in case another worker sent any item in the meantime
      const freshBatch: EmailEventInput[] = [];
      for (const item of batch) {
        const seen = await NotificationLog.findOne({ eventKey: item.eventKey }).lean();
        if (!seen) freshBatch.push(item);
      }
      if (freshBatch.length === 0) {
        return { status: 'deduped' };
      }

      if (!options.bypassRules) {
        if (isInQuietHours(now, cfg.quietHours, cfg.timezone)) {
          await this.recordBatchLogs(freshBatch, 'suppressed_quiet_hours', recipient);
          return { status: 'suppressed_quiet_hours' };
        }

        const startOfDay = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
        );
        const sentToday = await NotificationLog.countDocuments({
          channel: 'email',
          status: 'sent',
          sentAt: { $gte: startOfDay },
        });
        if (sentToday >= cfg.dailyCap) {
          await this.recordBatchLogs(freshBatch, 'suppressed_cap', recipient);
          return { status: 'suppressed_cap' };
        }
      }

      const rendered = renderEmailContent(freshBatch, this.getBaseUrl());
      const provider = this.getProvider();
      await provider.send({
        to: recipient,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });

      const primary = freshBatch[0]!;
      await NotificationLog.create({
        eventKey: primary.eventKey,
        eventType: primary.eventType,
        channel: 'email',
        status: 'sent',
        recipient,
        subject: rendered.subject,
        sentAt: now,
      });
      if (freshBatch.length > 1) {
        await this.recordBatchLogs(freshBatch.slice(1), 'bundled', recipient, rendered.subject);
      }
      return { status: 'sent' };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.deps.logger?.error({ err: errMsg }, 'Email delivery failed (non-fatal)');
      await this.recordBatchLogs(batch, 'failed', recipient, undefined, errMsg).catch(() => undefined);
      await this.surfaceDeliveryFailure(errMsg).catch(() => undefined);
      return { status: 'failed' };
    }
  }

  private async recordBatchLogs(
    items: EmailEventInput[],
    status: 'suppressed_quiet_hours' | 'suppressed_cap' | 'bundled' | 'failed',
    recipient: string,
    subject?: string,
    error?: string,
  ): Promise<void> {
    const now = this.now();
    for (const item of items) {
      await NotificationLog.updateOne(
        { eventKey: item.eventKey },
        {
          $setOnInsert: {
            eventKey: item.eventKey,
            eventType: item.eventType,
            channel: 'email',
            status,
            recipient: recipient || undefined,
            subject,
            error,
            sentAt: now,
          },
        },
        { upsert: true },
      );
    }
  }

  private async surfaceDeliveryFailure(error: string): Promise<void> {
    const owner = await User.findOne().lean();
    if (!owner) return;
    await Notification.create({
      userId: owner._id,
      type: 'connector_failure',
      title: 'Email delivery failed',
      body: error,
      url: '/notifications',
    });
  }
}

export const defaultEmailCoordinator = new EmailNotificationCoordinator();
