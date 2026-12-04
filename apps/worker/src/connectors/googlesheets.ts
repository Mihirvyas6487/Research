import { Source } from '@painradar/db';
import { parseCsv, type NormalizedItem } from '@painradar/shared';
import { computeContentHash, stripHtmlToText } from '../utils/hash.js';
import type { Connector, WatchTargetInput } from './types.js';

export interface ParsedSheetTarget {
  spreadsheetId: string;
  gid: string;
}

export function parseGoogleSheetTarget(input: string): ParsedSheetTarget {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) {
    const gidMatch = trimmed.match(/[?#&]gid=(\d+)/);
    return {
      spreadsheetId: urlMatch[1],
      gid: gidMatch?.[1] ?? '0',
    };
  }

  const parts = trimmed.split(':');
  return {
    spreadsheetId: parts[0]!.trim(),
    gid: parts[1]?.trim() || '0',
  };
}

export interface GoogleSheetsConnectorDeps {
  fetchFn?: typeof fetch;
  isEnabledFn?: () => Promise<boolean>;
}

export class GoogleSheetsConnector implements Connector {
  public readonly name = 'googlesheets' as const;
  public readonly rateLimit = {
    maxPerWindow: 120,
    windowMs: 60 * 60 * 1000,
  };

  private readonly fetchFn: typeof fetch;
  private readonly isEnabledFn?: () => Promise<boolean>;

  constructor(deps: GoogleSheetsConnectorDeps = {}) {
    this.fetchFn = deps.fetchFn ?? fetch;
    this.isEnabledFn = deps.isEnabledFn;
  }

  public async isEnabled(): Promise<boolean> {
    if (this.isEnabledFn) return this.isEnabledFn();
    const src = await Source.findOne({ name: 'googlesheets' }).lean();
    return Boolean(src?.enabled);
  }

  public async fetch(target: WatchTargetInput): Promise<NormalizedItem[]> {
    const { spreadsheetId, gid } = parseGoogleSheetTarget(target.value);
    if (!spreadsheetId) {
      throw new Error('Invalid Google Sheet ID or URL');
    }

    const csvUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
      spreadsheetId,
    )}/export?format=csv&gid=${encodeURIComponent(gid)}`;

    const res = await this.fetchFn(csvUrl, {
      headers: { Accept: 'text/csv,text/plain' },
    });
    if (!res.ok) {
      throw new Error(
        `Google Sheets fetch failed (${res.status}). Ensure the sheet is shared as 'Anyone with the link can view' or published to web.`,
      );
    }

    const csvText = await res.text();
    const { rows } = parseCsv(csvText);
    const now = new Date();
    const items: NormalizedItem[] = [];

    for (const row of rows) {
      const title = stripHtmlToText(row.title || '');
      const body = stripHtmlToText(row.text || row.body || row.problem || '');
      if (!title && !body) continue;

      const rowUrl =
        row.url && /^https?:\/\//i.test(row.url)
          ? row.url
          : `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${gid}`;
      const contentHash = computeContentHash(title, body);
      const externalId = `${spreadsheetId}:${gid}:${contentHash.slice(0, 16)}`;

      const parsedDate = row.date ? new Date(row.date) : now;
      const createdAtSource = Number.isNaN(parsedDate.getTime()) ? now : parsedDate;

      items.push({
        source: 'googlesheets',
        externalId,
        url: rowUrl,
        title: title || body.slice(0, 80),
        body,
        isPrivate: true,
        topComments: [],
        score: 0,
        commentCount: 0,
        createdAtSource,
        fetchedAt: now,
        communityLabel: row.source_label || 'google_sheet',
        contentHash,
      });
    }

    return items;
  }
}
