import type { TopComment } from '@painradar/shared';
import { decodeHtmlEntities } from '../utils/hash.js';

export function normalizeForQuoteMatch(input: string): string {
  return decodeHtmlEntities(input)
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, '-')
    .replace(/\u00A0/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function verifyEvidenceQuote(
  quote: string,
  source: {
    title: string;
    body: string;
    topComments: TopComment[];
  },
  options?: { minLength?: number },
): boolean {
  const minLength = options?.minLength ?? 40;
  const trimmed = quote.trim();
  if (trimmed.length < minLength) {
    return false;
  }

  const normalizedQuote = normalizeForQuoteMatch(trimmed);
  if (!normalizedQuote) {
    return false;
  }

  const candidates = [source.title, source.body, ...source.topComments.map((c) => c.text)];
  return candidates.some((part) => normalizeForQuoteMatch(part).includes(normalizedQuote));
}

export function verifyV2Quote(
  quote: string,
  source: {
    title: string;
    body: string;
    topComments: TopComment[];
  },
): boolean {
  return verifyEvidenceQuote(quote, source, { minLength: 1 });
}
