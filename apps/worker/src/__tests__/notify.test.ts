import { describe, expect, it, vi } from 'vitest';

const deletedIds: string[] = [];

vi.mock('@painradar/db', () => ({
  PushSubscription: {
    find: vi.fn(() => ({
      lean: async () => [
        { _id: 'sub-ok', endpoint: 'https://push.example/ok', keys: { p256dh: 'a', auth: 'b' } },
        { _id: 'sub-gone', endpoint: 'https://push.example/gone', keys: { p256dh: 'c', auth: 'd' } },
      ],
    })),
    updateOne: vi.fn(async () => undefined),
    deleteOne: vi.fn(async ({ _id }: { _id: string }) => {
      deletedIds.push(_id);
    }),
  },
}));

import { sendWebPushToUser } from '../notify/push.js';
import { isInQuietHours } from '../notify/rules.js';

describe('Quiet hours & Web Push cleanup', () => {
  it('handles quiet hours wrapping across midnight', () => {
    const qh = { enabled: true, startHour: 22, endHour: 8 };
    expect(isInQuietHours(new Date('2026-12-01T23:30:00.000Z'), qh, 'UTC')).toBe(true);
    expect(isInQuietHours(new Date('2026-12-01T05:00:00.000Z'), qh, 'UTC')).toBe(true);
    expect(isInQuietHours(new Date('2026-12-01T14:00:00.000Z'), qh, 'UTC')).toBe(false);
  });

  it('removes expired subscriptions on HTTP 410', async () => {
    deletedIds.length = 0;
    const sendMock = vi.fn(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith('/gone')) {
        const err = new Error('Gone') as Error & { statusCode?: number };
        err.statusCode = 410;
        throw err;
      }
      return { statusCode: 201, body: '', headers: {} };
    });

    const res = await sendWebPushToUser(
      'user-1',
      { title: 'Test', body: 'Hello', url: '/', tag: 'test' },
      { sendNotificationFn: sendMock as never },
    );

    expect(res).toEqual({ sent: 1, removed: 1 });
    expect(deletedIds).toEqual(['sub-gone']);
  });
});
