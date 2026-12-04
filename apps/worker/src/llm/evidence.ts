import { countWords, type TopComment } from '@painradar/shared';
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
  return candidates.some((part) => normalizeWhitespaceMatch(part, normalizedQuote));
}

function normalizeWhitespaceMatch(candidate: string, normalizedQuote: string): boolean {
  return normalizeForQuoteMatch(candidate).includes(normalizedQuote);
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

export function verifyV2QuoteWithDetails(
  quote: string,
  source: {
    title: string;
    body: string;
    topComments: TopComment[];
  },
): { quoteVerified: boolean; quoteFragmented: boolean } {
  const trimmed = quote.trim();
  if (!trimmed) {
    return { quoteVerified: false, quoteFragmented: false };
  }

  const hasEllipsis = /\.{3,}|…/.test(trimmed);
  if (!hasEllipsis) {
    return {
      quoteVerified: verifyV2Quote(trimmed, source),
      quoteFragmented: false,
    };
  }

  const fragments = trimmed
    .split(/\.{3,}|…/)
    .map((part) => normalizeForQuoteMatch(part))
    .filter((part) => countWords(part) >= 4);

  if (fragments.length === 0) {
    return { quoteVerified: false, quoteFragmented: false };
  }

  const candidates = [source.title, source.body, ...source.topComments.map((c) => c.text)].map(
    normalizeForQuoteMatch,
  );

  const allFragmentsInOrder = candidates.some((candidate) => {
    let cursor = 0;
    for (const frag of fragments) {
      const idx = candidate.indexOf(frag, cursor);
      if (idx === -1) return false;
      cursor = idx + frag.length;
    }
    return true;
  });

  if (allFragmentsInOrder) {
    return { quoteVerified: true, quoteFragmented: true };
  }
  return { quoteVerified: false, quoteFragmented: false };
}

export function containsPurchaseLanguage(text: string): boolean {
  if (!text) return false;
  if (
    /\b(let\b.*\bsubscription\s+lapse|cancel(?:ed|led)?\b.*\bsubscription|stopped\s+paying|unsubscribed)\b/i.test(
      text,
    )
  ) {
    return false;
  }
  return /\b(pay|paid|paying|subscribe|subscribed|subscription|buy|bought|price|pricing|budget|budgeted|license|licensed|cost|costs|costing)\b|\$/i.test(
    text,
  );
}

export function isFirstPersonStatement(text: string): boolean {
  if (!text) return false;
  return /\b(i|we|my|our|i'm|i've|we're|we've)\b/i.test(text);
}

/**
 * If a quote exceeds 40 words, trim it to the last sentence or clause boundary
 * at or before 40 words (falling back to the exact first 40 words).
 * Preserves an exact substring of the original quote.
 */
export function trimQuoteTo40Words(quote: string): {
  trimmed: string;
  wasTrimmed: boolean;
  full: string;
} {
  const full = quote.trim();
  if (!full || countWords(full) <= 40) {
    return { trimmed: full, wasTrimmed: false, full };
  }

  // Find end index of the 40th whitespace-delimited token
  const wordMatches = Array.from(full.matchAll(/\S+/g));
  const fortieth = wordMatches[39];
  if (!fortieth || fortieth.index === undefined) {
    return { trimmed: full, wasTrimmed: false, full };
  }

  const endOf40 = fortieth.index + fortieth[0].length;
  const prefix40 = full.slice(0, endOf40);

  // Prefer last sentence boundary (. ! ?) with at least 6 words
  const sentenceMatches = Array.from(prefix40.matchAll(/[.!?](?=\s|$)/g));
  for (let i = sentenceMatches.length - 1; i >= 0; i--) {
    const m = sentenceMatches[i]!;
    if (m.index !== undefined) {
      const candidate = prefix40.slice(0, m.index + 1).trim();
      if (countWords(candidate) >= 6) {
        return { trimmed: candidate, wasTrimmed: true, full };
      }
    }
  }

  // Next prefer last clause boundary (; , : or em/en-dash) with at least 8 words
  const clauseMatches = Array.from(prefix40.matchAll(/[;,:](?=\s|$)|[\u2013\u2014]/g));
  for (let i = clauseMatches.length - 1; i >= 0; i--) {
    const m = clauseMatches[i]!;
    if (m.index !== undefined) {
      const candidate = prefix40.slice(0, m.index).trim();
      if (countWords(candidate) >= 8) {
        return { trimmed: candidate, wasTrimmed: true, full };
      }
    }
  }

  return { trimmed: prefix40.trim(), wasTrimmed: true, full };
}
