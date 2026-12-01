import type { TopComment } from '@painradar/shared';

function normalizeWhitespace(input: string): string {
  return input.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function verifyEvidenceQuote(
  quote: string,
  source: {
    title: string;
    body: string;
    topComments: TopComment[];
  },
): boolean {
  const trimmed = quote.trim();
  if (trimmed.length < 40) {
    return false;
  }

  const normalizedQuote = normalizeWhitespace(trimmed);
  const candidates = [source.title, source.body, ...source.topComments.map((c) => c.text)];

  return candidates.some((part) => normalizeWhitespace(part).includes(normalizedQuote));
}
