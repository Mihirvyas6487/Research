import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  sentLogs,
  inAppNotifications,
  mockNotificationLogModel,
  mockNotificationModel,
  mockUserModel,
} = vi.hoisted(() => {
  const logs: Array<Record<string, unknown>> = [];
  const notifs: Array<Record<string, unknown>> = [];

  return {
    sentLogs: logs,
    inAppNotifications: notifs,
    mockNotificationLogModel: {
      findOne: vi.fn(({ eventKey }: { eventKey: string }) => ({
        lean: async () => logs.find((l) => l.eventKey === eventKey) ?? null,
      })),
      countDocuments: vi.fn(
        async ({ channel, status }: { channel: string; status: string }) =>
          logs.filter((l) => l.channel === channel && l.status === status).length,
      ),
      create: vi.fn(async (doc: Record<string, unknown>) => {
        logs.push(doc);
        return doc;
      }),
      updateOne: vi.fn(
        async (
          filter: { eventKey: string },
          update: { $setOnInsert: Record<string, unknown> },
        ) => {
          if (!logs.some((l) => l.eventKey === filter.eventKey)) {
            logs.push(update.$setOnInsert);
          }
          return { acknowledged: true };
        },
      ),
    },
    mockNotificationModel: {
      create: vi.fn(async (doc: Record<string, unknown>) => {
        notifs.push(doc);
        return doc;
      }),
    },
    mockUserModel: {
      findOne: vi.fn(() => ({
        lean: async () => ({ _id: 'user-1', email: 'founder@example.com' }),
      })),
    },
  };
});

vi.mock('@painradar/db', () => ({
  NotificationLog: mockNotificationLogModel,
  Notification: mockNotificationModel,
  User: mockUserModel,
  Settings: {
    findOne: vi.fn(() => ({ lean: async () => null })),
  },
}));

import {
  EmailNotificationCoordinator,
  renderEmailContent,
  type EmailSettingsSnapshot,
} from '../notify/emailService.js';
import {
  createEmailProvider,
  getEmailConfigStatus,
  type EmailMessage,
  type EmailProvider,
} from '../notify/emailProvider.js';

function baseSettings(overrides: Partial<EmailSettingsSnapshot> = {}): EmailSettingsSnapshot {
  return {
    recipientEmail: 'founder@example.com',
    dailyCap: 10,
    bundleWindowMinutes: 15,
    longJobThresholdSeconds: 120,
    events: {
      pipelineRunFinished: true,
      clusterEligible: true,
      briefReady: true,
      longManualJobFinished: true,
      problemAlerts: true,
      weeklySummary: true,
    },
    quietHours: { enabled: false, startHour: 22, endHour: 8 },
    timezone: 'UTC',
    ...overrides,
  };
}

describe('EmailNotificationCoordinator', () => {
  beforeEach(() => {
    sentLogs.length = 0;
    inAppNotifications.length = 0;
  });

  it('dedupes events with the same eventKey', async () => {
    const sent: EmailMessage[] = [];
    const provider: EmailProvider = {
      name: 'smtp',
      send: async (msg) => {
        sent.push(msg);
      },
    };
    const coord = new EmailNotificationCoordinator({
      provider,
      loadSettings: async () => baseSettings(),
    });

    const first = await coord.enqueueEvent(
      {
        eventKey: 'run-1',
        eventType: 'pipelineRunFinished',
        title: 'Run finished',
        summaryLines: ['Fetched 10 items'],
        linkPath: '/',
      },
      { flushImmediately: true },
    );
    const second = await coord.enqueueEvent(
      {
        eventKey: 'run-1',
        eventType: 'pipelineRunFinished',
        title: 'Run finished',
        summaryLines: ['Fetched 10 items'],
        linkPath: '/',
      },
      { flushImmediately: true },
    );

    expect(first.status).toBe('sent');
    expect(second.status).toBe('deduped');
    expect(sent).toHaveLength(1);
  });

  it('bundles multiple events within bundleWindowMinutes into one email', async () => {
    const sent: EmailMessage[] = [];
    const provider: EmailProvider = {
      name: 'smtp',
      send: async (msg) => {
        sent.push(msg);
      },
    };
    const coord = new EmailNotificationCoordinator({
      provider,
      loadSettings: async () => baseSettings({ bundleWindowMinutes: 15 }),
    });

    const r1 = await coord.enqueueEvent({
      eventKey: 'ev-1',
      eventType: 'clusterEligible',
      title: 'Cluster eligible',
      summaryLines: ['Cluster A is eligible'],
      linkPath: '/brain',
    });
    const r2 = await coord.enqueueEvent({
      eventKey: 'ev-2',
      eventType: 'briefReady',
      title: 'Brief ready',
      summaryLines: ['Verdict: hold'],
      linkPath: '/brain/b1',
    });

    expect(r1.status).toBe('bundled_pending');
    expect(r2.status).toBe('bundled_pending');
    expect(sent).toHaveLength(0);

    const flushed = await coord.flush();
    expect(flushed.status).toBe('sent');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toContain('2 updates');
    expect(sent[0]!.text).toContain('Cluster A is eligible');
    expect(sent[0]!.text).toContain('Verdict: hold');
  });

  it('suppresses emails during quiet hours', async () => {
    const sent: EmailMessage[] = [];
    const coord = new EmailNotificationCoordinator({
      provider: {
        name: 'smtp',
        send: async (msg) => {
          sent.push(msg);
        },
      },
      nowFn: () => new Date('2026-12-06T23:30:00.000Z'),
      loadSettings: async () =>
        baseSettings({ quietHours: { enabled: true, startHour: 22, endHour: 8 } }),
    });

    const res = await coord.enqueueEvent(
      {
        eventKey: 'qh-1',
        eventType: 'clusterEligible',
        title: 'Cluster eligible',
        summaryLines: ['Details'],
        linkPath: '/brain',
      },
      { flushImmediately: true },
    );

    expect(res.status).toBe('suppressed_quiet_hours');
    expect(sent).toHaveLength(0);
    expect(sentLogs[0]?.status).toBe('suppressed_quiet_hours');
  });

  it('enforces the daily email cap', async () => {
    const sent: EmailMessage[] = [];
    sentLogs.push({ eventKey: 'old-1', channel: 'email', status: 'sent' });
    sentLogs.push({ eventKey: 'old-2', channel: 'email', status: 'sent' });

    const coord = new EmailNotificationCoordinator({
      provider: {
        name: 'smtp',
        send: async (msg) => {
          sent.push(msg);
        },
      },
      loadSettings: async () => baseSettings({ dailyCap: 2 }),
    });

    const res = await coord.enqueueEvent(
      {
        eventKey: 'cap-1',
        eventType: 'briefReady',
        title: 'Brief ready',
        summaryLines: ['Verdict: proceed'],
        linkPath: '/brain/b2',
      },
      { flushImmediately: true },
    );

    expect(res.status).toBe('suppressed_cap');
    expect(sent).toHaveLength(0);
    expect(sentLogs.some((l) => l.eventKey === 'cap-1' && l.status === 'suppressed_cap')).toBe(true);
  });

  it('only sends longManualJobFinished when duration meets threshold', async () => {
    const sent: EmailMessage[] = [];
    const coord = new EmailNotificationCoordinator({
      provider: {
        name: 'smtp',
        send: async (msg) => {
          sent.push(msg);
        },
      },
      loadSettings: async () => baseSettings({ longJobThresholdSeconds: 120 }),
    });

    const shortRes = await coord.enqueueEvent(
      {
        eventKey: 'job-short',
        eventType: 'longManualJobFinished',
        title: 'Manual clustering',
        summaryLines: ['Took 45s'],
        linkPath: '/clusters',
        durationSeconds: 45,
      },
      { flushImmediately: true },
    );
    expect(shortRes.status).toBe('below_long_job_threshold');
    expect(sent).toHaveLength(0);

    const longRes = await coord.enqueueEvent(
      {
        eventKey: 'job-long',
        eventType: 'longManualJobFinished',
        title: 'Manual backfill',
        summaryLines: ['Took 180s'],
        linkPath: '/sources',
        durationSeconds: 180,
      },
      { flushImmediately: true },
    );
    expect(longRes.status).toBe('sent');
    expect(sent).toHaveLength(1);
  });

  it('never throws when email delivery fails and surfaces failure on Notifications', async () => {
    const coord = new EmailNotificationCoordinator({
      provider: {
        name: 'smtp',
        send: async () => {
          throw new Error('SMTP auth failed');
        },
      },
      loadSettings: async () => baseSettings(),
    });

    const res = await coord.enqueueEvent(
      {
        eventKey: 'fail-1',
        eventType: 'pipelineRunFinished',
        title: 'Pipeline finished',
        summaryLines: ['Summary'],
        linkPath: '/',
      },
      { flushImmediately: true },
    );

    expect(res.status).toBe('failed');
    expect(sentLogs.some((l) => l.eventKey === 'fail-1' && l.status === 'failed')).toBe(true);
    expect(inAppNotifications).toHaveLength(1);
    expect(inAppNotifications[0]?.title).toBe('Email delivery failed');
  });

  it('supports apps_script HTTPS webhook provider', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    const status = getEmailConfigStatus({
      EMAIL_PROVIDER: 'apps_script',
      EMAIL_WEBHOOK_URL: 'https://script.google.com/macros/s/test/exec',
    });
    expect(status).toEqual({
      configured: true,
      provider: 'apps_script',
      missingEnvVars: [],
    });

    const provider = createEmailProvider({
      EMAIL_PROVIDER: 'apps_script',
      EMAIL_WEBHOOK_URL: 'https://script.google.com/macros/s/test/exec',
      EMAIL_WEBHOOK_SECRET: 'my-secret',
    });
    expect(provider.name).toBe('apps_script');

    await provider.send({
      to: 'a@example.com, b@example.com',
      subject: 'Test',
      text: 'Hello',
      html: '<p>Hello</p>',
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      secret: 'my-secret',
      to: 'a@example.com, b@example.com',
      subject: 'Test',
      text: 'Hello',
      html: '<p>Hello</p>',
    });
    fetchSpy.mockRestore();
  });

  it('renders PainRadar-themed HTML and text templates for bundled events and escapes HTML', () => {
    const rendered = renderEmailContent(
      [
        {
          eventKey: 't1',
          eventType: 'briefReady',
          title: 'Brief <script>alert(1)</script>',
          summaryLines: ['Verdict: hold (payment_evidence_missing)', 'Evidence plan: done'],
          linkPath: '/brain/b1',
        },
        {
          eventKey: 't2',
          eventType: 'problemAlerts',
          title: 'Connector failed twice',
          summaryLines: ['Status: HTTP 502'],
          linkPath: '/notifications',
        },
      ],
      'https://app.example.com/',
    );

    expect(rendered.subject).toContain('2 updates');
    expect(rendered.html).toContain('PainRadar');
    expect(rendered.html).toContain('READY FOR INTERVIEWS');
    expect(rendered.html).toContain('PROBLEM ALERT');
    expect(rendered.html).toContain('https://app.example.com/brain/b1');
    expect(rendered.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.text).toContain('https://app.example.com/notifications');
  });
});
