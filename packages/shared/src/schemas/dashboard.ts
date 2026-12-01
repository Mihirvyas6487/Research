import type { SourceDto } from './source.js';

export interface DashboardSummaryDto {
  itemsLast7d: number;
  newPainPoints7d: number;
  activeClusters: number;
  queuedForExtraction: number;
  filteredOut: number;
  activeTargets: number;
  llmSpendTodayUsd: number;
  llmDailyBudgetUsd: number;
  connectors: SourceDto[];
  lastUpdated: string;
}

export interface TimeseriesPointDto {
  date: string;
  hn: number;
  stackexchange: number;
  reddit: number;
  manual: number;
  googlesheets: number;
}
