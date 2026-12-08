import type { SourceDto } from './source.js';

export interface DashboardSummaryDto {
  itemsLast7d: number;
  newPainPoints7d: number;
  activeClusters: number;
  queuedForExtraction: number;
  filteredOut: number;
  failedExtractions: number;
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
  manual: number;
  googlesheets: number;
  appstore?: number;
  discourse?: number;
  cfpb?: number;
  youtube?: number;
  bluesky?: number;
  [source: string]: string | number | undefined;
}
