export const QUEUE_NAMES = ['fetch', 'filter', 'extract', 'cluster', 'notify', 'digest'] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

export interface WorkerHealthSummary {
  queues: readonly QueueName[];
  startedAt: string;
}

export function getWorkerSummary(startedAt: Date): WorkerHealthSummary {
  return {
    queues: QUEUE_NAMES,
    startedAt: startedAt.toISOString(),
  };
}
