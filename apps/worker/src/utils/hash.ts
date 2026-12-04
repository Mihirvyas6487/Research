import crypto from 'node:crypto';

const NAMED_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&nbsp;': ' ',
  '&ndash;': '–',
  '&mdash;': '—',
  '&lsquo;': '‘',
  '&rsquo;': '’',
  '&ldquo;': '“',
  '&rdquo;': '”',
  '&hellip;': '…',
};

/**
 * Decode HTML entities (numeric hex/decimal such as &#x2F;, &#x27;, &#39;, and common named entities)
 * before stripping HTML or computing content hashes.
 */
export function decodeHtmlEntities(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _match;
    })
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _match;
    })
    .replace(
      /&(amp|lt|gt|quot|apos|nbsp|ndash|mdash|lsquo|rsquo|ldquo|rdquo|hellip);/gi,
      (match) => NAMED_ENTITIES[match.toLowerCase()] ?? match,
    );
}

export function stripHtmlToText(input: string | null | undefined): string {
  if (!input) return '';
  const withLineBreaks = input
    .replace(/<p>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  return decodeHtmlEntities(withLineBreaks)
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function computeContentHash(title: string, body: string): string {
  const normalized = `${decodeHtmlEntities(title).trim().toLowerCase()}\n${decodeHtmlEntities(body).trim().toLowerCase()}`;
  return crypto.createHash('sha256').update(normalized).digest('hex');
}
