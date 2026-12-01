import { describe, expect, it, vi } from 'vitest';
import { GoogleSheetsConnector, parseGoogleSheetTarget } from '../connectors/googlesheets.js';

describe('GoogleSheetsConnector', () => {
  it('parses spreadsheet URLs with gid', () => {
    const parsed = parseGoogleSheetTarget(
      'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjK_12345/edit#gid=987654',
    );
    expect(parsed).toEqual({ spreadsheetId: '1AbCdEfGhIjK_12345', gid: '987654' });
  });

  it('fetches and normalizes CSV rows from Google Sheets', async () => {
    const csvFixture = `title,text,url,source_label,date
"Invoice reconciliation pain","We spend 4 hours manually matching CSVs.",https://g2.com/review/1,G2,2026-11-28`;

    const fetchMock = vi.fn(async () => new Response(csvFixture, { status: 200 }));
    const connector = new GoogleSheetsConnector({
      fetchFn: fetchMock as unknown as typeof fetch,
      isEnabledFn: async () => true,
    });

    const items = await connector.fetch({
      id: 'sheet-target-1',
      sourceName: 'googlesheets',
      type: 'sheet',
      value: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjK_12345/edit#gid=0',
    });

    expect(items).toHaveLength(1);
    expect(items[0]?.source).toBe('googlesheets');
    expect(items[0]?.communityLabel).toBe('G2');
    expect(items[0]?.url).toBe('https://g2.com/review/1');
    expect(items[0]?.body).toBe('We spend 4 hours manually matching CSVs.');
  });
});
