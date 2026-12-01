import type { NormalizedItem, SourceName, WatchTargetType } from '@painradar/shared';

export interface WatchTargetInput {
  id: string;
  sourceName: SourceName;
  type: WatchTargetType;
  value: string;
}

export interface Connector {
  readonly name: SourceName;
  readonly rateLimit: {
    maxPerWindow: number;
    windowMs: number;
  };
  isEnabled(): Promise<boolean>;
  fetch(target: WatchTargetInput, since?: Date): Promise<NormalizedItem[]>;
}
