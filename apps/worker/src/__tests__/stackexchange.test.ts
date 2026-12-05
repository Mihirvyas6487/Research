import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_STACKEXCHANGE_TARGETS,
  StackExchangeConnector,
  parseSeTarget,
} from '../connectors/stackexchange.js';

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
    expect(items[0]?.externalId).toBe('workplace:778899');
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

  it('caps 30-day backfill at maxItems across sites and defines default 12h targets', async () => {
    const enabledSites = DEFAULT_STACKEXCHANGE_TARGETS.filter((t) => t.enabled).map((t) => t.value);
    const disabledSites = DEFAULT_STACKEXCHANGE_TARGETS.filter((t) => !t.enabled).map((t) => t.value);
    expect(enabledSites).toEqual(['softwarerecs', 'pm', 'webapps']);
    expect(disabledSites).toEqual(['workplace', 'law', 'money', 'superuser']);
    expect(DEFAULT_STACKEXCHANGE_TARGETS.every((t) => t.frequencyMinutes === 720)).toBe(true);

    let seq = 1;
    const fetchMock = vi.fn(async (url: string) => {
      const siteMatch = String(url).match(/site=([^&]+)/);
      const site = siteMatch?.[1] ?? 'pm';
      const batch = Array.from({ length: 5 }, () => {
        const id = seq++;
        return {
          question_id: id,
          title: `Question ${id} on ${site}`,
          body: 'Pain point body',
          link: `https://${site}.stackexchange.com/questions/${id}`,
          score: 3,
          answer_count: 1,
          creation_date: Math.floor(Date.now() / 1000) - 3600,
          owner: { display_name: `user_${id}` },
        };
      });
      return new Response(
        JSON.stringify({ quota_remaining: 9000, has_more: true, items: batch }),
        { status: 200 },
      );
    });

    const connector = new StackExchangeConnector({
      fetchFn: fetchMock as unknown as typeof fetch,
      updateQuotaFn: async () => undefined,
    });

    const backfilled = await connector.fetchBackfill(['softwarerecs', 'pm', 'webapps'], {
      days: 30,
      maxItems: 6,
    });
    expect(backfilled).toHaveLength(6);
    expect(backfilled.every((i) => i.license === 'CC BY-SA 4.0')).toBe(true);
  });
});
