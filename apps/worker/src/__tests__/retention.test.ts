import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';

const deleteManyCalls: Array<Record<string, unknown>> = [];

vi.mock('@painradar/db', () => ({
  Settings: {
    findOne: vi.fn(() => ({
      lean: async () => ({ retentionDays: 180 }),
    })),
  },
  Item: {
    deleteMany: vi.fn(async (filter: Record<string, unknown>) => {
      deleteManyCalls.push(filter);
      return { deletedCount: 12 };
    }),
  },
}));

import { processRetentionJob } from '../jobs/retentionJob.js';

describe('processRetentionJob', () => {
  it('deletes raw items older than retentionDays', async () => {
    deleteManyCalls.length = 0;
    const now = new Date('2026-12-01T00:00:00.000Z');
    const res = await processRetentionJob(pino({ level: 'silent' }), now);

    expect(res.retentionDays).toBe(180);
    expect(res.deletedCount).toBe(12);
    expect(deleteManyCalls).toHaveLength(1);
  });
});
