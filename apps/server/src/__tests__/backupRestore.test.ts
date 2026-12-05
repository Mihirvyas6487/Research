import { describe, expect, it, vi, beforeEach } from 'vitest';

const {
  mockUpdateCalls,
  painRecordsMock,
  clustersMock,
  briefsMock,
  killLogMock,
  settingsMock,
  itemMock,
} = vi.hoisted(() => {
  const calls: Array<{ model: string; filter: unknown; update: unknown }> = [];
  const makeModelMock = (name: string, docs: unknown[]) => ({
    find: vi.fn(() => ({
      lean: async () => docs,
    })),
    updateOne: vi.fn(async (filter: unknown, update: unknown) => {
      calls.push({ model: name, filter, update });
      return { acknowledged: true };
    }),
  });
  return {
    mockUpdateCalls: calls,
    painRecordsMock: makeModelMock('PainRecord', [
      { _id: 'pr-1', painStatement: 'Manual reconciliation', verbatimQuote: 'Takes 3h/week' },
    ]),
    clustersMock: makeModelMock('Cluster', [
      {
        _id: 'cl-1',
        title: 'Reconciliation pain',
        manualOverrides: { titleLocked: true, membershipLocked: false },
      },
    ]),
    briefsMock: makeModelMock('OpportunityBrief', [
      {
        _id: 'br-1',
        clusterId: 'cl-1',
        fieldEvidenceNotes: [{ date: '2026-12-05', type: 'interview', summary: 'Spoke to 2 founders' }],
      },
    ]),
    killLogMock: makeModelMock('KillLog', [
      { _id: 'kl-1', oneLiner: 'Killed brief', origin: 'human_kill' },
    ]),
    settingsMock: makeModelMock('Settings', [{ _id: 'set-1', key: 'global', retentionDays: 180 }]),
    itemMock: makeModelMock('Item', [
      { _id: 'it-1', source: 'manual', title: 'Imported thread' },
    ]),
  };
});

vi.mock('@painradar/db', () => ({
  PainRecord: painRecordsMock,
  Cluster: clustersMock,
  OpportunityBrief: briefsMock,
  KillLog: killLogMock,
  Settings: settingsMock,
  Item: itemMock,
}));

import {
  buildFullBackupPayload,
  formatBackupFilename,
  restoreFullBackupPayload,
} from '../services/backupService.js';

describe('backupService', () => {
  beforeEach(() => {
    mockUpdateCalls.length = 0;
  });

  it('builds a versioned backup payload including all 6 collections and generates timestamped filename', async () => {
    const payload = await buildFullBackupPayload();
    expect(payload.schemaVersion).toBe(1);
    expect(payload.exportedAt).toBeTruthy();
    expect(payload.data.pain_records).toHaveLength(1);
    expect(payload.data.clusters[0]?.manualOverrides).toEqual({
      titleLocked: true,
      membershipLocked: false,
    });
    expect(payload.data.opportunity_briefs[0]?.fieldEvidenceNotes).toHaveLength(1);
    expect(payload.data.kill_log).toHaveLength(1);
    expect(payload.data.settings).toHaveLength(1);
    expect(payload.data.manual_items).toHaveLength(1);
    expect(itemMock.find).toHaveBeenCalledWith({ source: 'manual' });

    const filename = formatBackupFilename(new Date('2026-12-06T01:02:03.456Z'));
    expect(filename).toBe('painradar-backup-2026-12-06T01-02-03-456Z.json');
  });

  it('restores a valid backup payload idempotently across all 6 collections', async () => {
    const payload = await buildFullBackupPayload();
    const summary = await restoreFullBackupPayload(payload);
    expect(summary).toEqual({
      pain_records: 1,
      clusters: 1,
      opportunity_briefs: 1,
      kill_log: 1,
      settings: 1,
      manual_items: 1,
    });
    expect(mockUpdateCalls).toHaveLength(6);
    expect(mockUpdateCalls.find((c) => c.model === 'Settings')?.filter).toEqual({ key: 'global' });
  });

  it('rejects invalid backup payloads', async () => {
    await expect(restoreFullBackupPayload({ schemaVersion: 99 })).rejects.toThrow();
  });
});
