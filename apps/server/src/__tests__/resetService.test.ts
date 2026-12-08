import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  deletedModels,
  preservedDeletes,
  queueObliterateCalls,
  auditLogs,
  mockRedisKeys,
  mockRedisDel,
} = vi.hoisted(() => ({
  deletedModels: [] as string[],
  preservedDeletes: [] as string[],
  queueObliterateCalls: [] as string[],
  auditLogs: [] as Array<Record<string, unknown>>,
  mockRedisKeys: vi.fn(async () => ['pipeline:batch:remaining:r1']),
  mockRedisDel: vi.fn(async () => 1),
}));

vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation((name: string) => ({
    obliterate: vi.fn(async () => {
      queueObliterateCalls.push(name);
    }),
    close: vi.fn(async () => undefined),
  })),
}));

vi.mock('@painradar/db', () => {
  const makeDeleteMock = (name: string, count = 2) => ({
    deleteMany: vi.fn(async () => {
      deletedModels.push(name);
      return { deletedCount: count };
    }),
  });
  const makePreservedMock = (name: string) => ({
    deleteMany: vi.fn(async () => {
      preservedDeletes.push(name);
      return { deletedCount: 0 };
    }),
  });
  return {
    Item: makeDeleteMock('Item', 10),
    PainPoint: makeDeleteMock('PainPoint', 4),
    PainRecord: makeDeleteMock('PainRecord', 12),
    ExtractionTrace: makeDeleteMock('ExtractionTrace', 8),
    Cluster: makeDeleteMock('Cluster', 3),
    BrainRun: makeDeleteMock('BrainRun', 3),
    OpportunityBrief: makeDeleteMock('OpportunityBrief', 2),
    SpeculativeConceptRun: makeDeleteMock('SpeculativeConceptRun', 1),
    JobRun: makeDeleteMock('JobRun', 5),
    PipelineRun: makeDeleteMock('PipelineRun', 2),
    Notification: makeDeleteMock('Notification', 6),
    NotificationLog: makeDeleteMock('NotificationLog', 4),
    GoldenTestMapping: { updateMany: vi.fn(async () => ({ modifiedCount: 2 })) },
    Source: { updateMany: vi.fn(async () => ({ modifiedCount: 3 })) },
    WatchTarget: { updateMany: vi.fn(async () => ({ modifiedCount: 5 })) },
    AuditLog: {
      create: vi.fn(async (entry: Record<string, unknown>) => {
        auditLogs.push(entry);
        return entry;
      }),
    },
    KillLog: makePreservedMock('KillLog'),
    ProblemLogEntry: makePreservedMock('ProblemLogEntry'),
    Settings: makePreservedMock('Settings'),
    User: makePreservedMock('User'),
    LlmUsage: makePreservedMock('LlmUsage'),
  };
});

import { resetPipelineData } from '../services/resetService.js';

describe('resetPipelineData', () => {
  beforeEach(() => {
    deletedModels.length = 0;
    preservedDeletes.length = 0;
    queueObliterateCalls.length = 0;
    auditLogs.length = 0;
    mockRedisKeys.mockClear();
    mockRedisDel.mockClear();
  });

  it('erases all pipeline collections and BullMQ queues while preserving Kill Log, Problem Log, Settings, Users, and LlmUsage', async () => {
    const mockRedis = {
      keys: mockRedisKeys,
      del: mockRedisDel,
    } as never;

    const summary = await resetPipelineData({ redis: mockRedis, userId: 'user-1' });

    expect(summary.deleted).toEqual({
      items: 10,
      painPoints: 4,
      painRecords: 12,
      extractionTraces: 8,
      clusters: 3,
      brainRuns: 3,
      briefs: 2,
      speculativeRuns: 1,
      jobRuns: 5,
      pipelineRuns: 2,
      notifications: 6,
      notificationLogs: 4,
    });
    expect(summary.clearedQueues).toBe(5);
    expect(queueObliterateCalls).toEqual(['fetch', 'filter', 'extract', 'cluster', 'brain']);
    expect(preservedDeletes).toEqual([]);
    expect(mockRedisDel).toHaveBeenCalledWith('pipeline:batch:remaining:r1');
    expect(auditLogs[0]?.event).toBe('admin.pipeline_reset');
  });
});
