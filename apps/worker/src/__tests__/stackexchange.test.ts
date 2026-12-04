import { describe, expect, it, vi } from 'vitest';
import { StackExchangeConnector, parseSeTarget } from '../connectors/stackexchange.js';

const seFixture = {
  quota_remaining: 9500,
  items: [
    {
      question_id: 778899,
      title: 'How do you handle automated VAT receipts?',
      body: '<p>We do this manually in spreadsheets right now.</p>',
      link: 'https://workplace.stackexchange.com/questions/778899',
      score: 14,
      answer_count: 2,
      creation_date: 1730000000,
      owner: { display_name: 'se_author_should_not_appear', link: 'https://stackexchange.com/u/1' },
      answers: [
        {
          body: '<p>Most teams use a webhook + accounting connector.</p>',
          score: 7,
        },
      ],
    },
  ],
};

describe('StackExchangeConnector', () => {
  it('parses site and optional tags', () => {
    expect(parseSeTarget('stackoverflow:saas,billing')).toEqual({
      site: 'stackoverflow',
      tagged: 'saas;billing',
    });
  });

  it('normalizes questions with CC BY-SA 4.0 attribution and strips author', async () => {
    const updateQuotaFn = vi.fn(async () => undefined);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(seFixture), { status: 200 }));

    const connector = new StackExchangeConnector({
      apiKey: 'test-se-key',
      fetchFn: fetchMock as unknown as typeof fetch,
      isEnabledFn: async () => true,
      updateQuotaFn,
    });

    const items = await connector.fetch({
      id: 'se-1',
      sourceName: 'stackexchange',
      type: 'site',
      value: 'workplace',
    });

    expect(updateQuotaFn).toHaveBeenCalledWith(9500);
    expect(items).toHaveLength(1);
    expect(items[0]?.license).toBe('CC BY-SA 4.0');
    expect(items[0]?.communityLabel).toBe('workplace');
    expect(items[0]?.isPrivate).toBe(false);
    expect(items[0]?.authorHandle).toBe('se_author_should_not_appear');
  });

  it('stops when quota_remaining is nearly exhausted', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ quota_remaining: 10, items: [] }), { status: 200 }),
    );
    const connector = new StackExchangeConnector({
      fetchFn: fetchMock as unknown as typeof fetch,
      isEnabledFn: async () => true,
      updateQuotaFn: async () => undefined,
    });

    await expect(
      connector.fetch({ id: 'se-2', sourceName: 'stackexchange', type: 'site', value: 'workplace' }),
    ).rejects.toThrow(/quota nearly exhausted/i);
  });
});
