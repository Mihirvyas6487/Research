import { describe, expect, it, vi } from 'vitest';
import { CfpbConnector, parseCfpbTarget } from '../connectors/cfpb.js';

const cfpbFixture = {
  hits: {
    hits: [
      {
        _id: '8812345',
        _source: {
          complaint_id: '8812345',
          product: 'Debt collection',
          issue: 'Attempts to collect debt not owed',
          complaint_what_happened:
            'I paid this medical bill twice and the portal still sends automated collection notices.',
          date_received: '2026-12-06',
          state: 'TX',
        },
      },
      {
        _id: '8812346',
        _source: {
          complaint_id: '8812346',
          product: 'Debt collection',
          issue: 'Other',
          complaint_what_happened: '',
          date_received: '2026-12-06',
        },
      },
    ],
  },
};

describe('CfpbConnector', () => {
  it('parses product= and search= targets', () => {
    expect(parseCfpbTarget('product=Debt collection')).toEqual({ product: 'Debt collection' });
    expect(parseCfpbTarget('search=hidden fee')).toEqual({ searchTerm: 'hidden fee' });
    expect(parseCfpbTarget('overdraft fee')).toEqual({ searchTerm: 'overdraft fee' });
  });

  it('fetches CFPB complaint narratives and skips empty narratives', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      expect(url).toContain('has_narrative=true');
      expect(url).toContain('product=Debt+collection');
      return new Response(JSON.stringify(cfpbFixture), { status: 200 });
    });

    const connector = new CfpbConnector({
      fetchFn: fetchMock as unknown as typeof fetch,
      isEnabledFn: async () => true,
    });

    const items = await connector.fetch({
      id: 't1',
      sourceName: 'cfpb',
      type: 'filter',
      value: 'product=Debt collection',
    });

    expect(items).toHaveLength(1);
    expect(items[0]!.source).toBe('cfpb');
    expect(items[0]!.externalId).toBe('8812345');
    expect(items[0]!.title).toBe('Debt collection — Attempts to collect debt not owed');
    expect(items[0]!.communityLabel).toBe('cfpb:Debt collection');
  });
});
