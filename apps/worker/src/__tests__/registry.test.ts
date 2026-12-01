import { describe, expect, it } from 'vitest';
import { QUEUE_NAMES, getWorkerSummary } from '../queues/registry.js';

describe('Worker queue registry', () => {
  it('registers all core PainRadar queues', () => {
    expect(QUEUE_NAMES).toEqual(['fetch', 'filter', 'extract', 'cluster', 'notify', 'digest']);
    const summary = getWorkerSummary(new Date('2026-01-01T00:00:00.000Z'));
    expect(summary.startedAt).toBe('2026-01-01T00:00:00.000Z');
  });
});
