import type { SourceDto } from './source.js';

export interface DashboardSummaryDto {
  itemsLast7d: number;
  queuedForExtraction: number;
  filteredOut: number;
  activeTargets: number;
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
