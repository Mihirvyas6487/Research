import { describe, expect, it } from 'vitest';
import { ExtractionV2ArraySchema } from '@painradar/shared';
import {
  containsPurchaseLanguage,
  verifyV2Quote,
  verifyV2QuoteWithDetails,
} from '../llm/evidence.js';
import { loadPrompt } from '../llm/promptRegistry.js';
import { computeContentHash, decodeHtmlEntities, stripHtmlToText } from '../utils/hash.js';

describe('Extraction v2 text cleaning, quote verification & schema', () => {
  it('decodes &#x2F; and numeric HTML entities before hashing and quote matching (Section 10 Test 8)', () => {
    const rawHtml =
      '<p>Check docs&#x2F;VERSIONS.md — &ldquo;our CAD files&#x2F;exports are stuck&rdquo;\u00A0forever.</p>';
    const cleaned = stripHtmlToText(rawHtml);

    expect(cleaned).toContain('docs/VERSIONS.md');
    expect(cleaned).not.toContain('&#x2F;');

    const ok = verifyV2Quote('docs/VERSIONS.md - "our CAD files/exports are stuck" forever.', {
      title: 'Show HN: Rodeo',
      body: cleaned,
      topComments: [],
    });
    expect(ok).toBe(true);

    const h1 = computeContentHash('Title', 'docs&#x2F;VERSIONS.md');
    const h2 = computeContentHash('Title', 'docs/VERSIONS.md');
    expect(h1).toBe(h2);
    expect(decodeHtmlEntities('a&#x2F;b&#39;c')).toBe("a/b'c");
  });

  it('enforces 40-word maximum on verbatim_quote in ExtractionV2ArraySchema', () => {
    const longQuote = Array.from({ length: 41 }, (_, i) => `word${i}`).join(' ');
    const parsed = ExtractionV2ArraySchema.safeParse([
      {
        author: 'post author',
        post_type: 'complaint',
        evidence_voice: 'first_hand_experience',
        pain_statement: 'Too many manual steps in billing.',
        verbatim_quote: longQuote,
        who_has_it: 'Billing teams',
        current_workaround: null,
        tools_mentioned: [],
        solution_status: 'unsolved',
        solved_by: null,
        pay_signal: 'none',
        pay_evidence: null,
        frequency_signal: 'daily',
        pain_intensity: 4,
        confidence: 'high',
        reason: 'Direct complaint.',
      },
    ]);
    expect(parsed.success).toBe(false);
  });

  it('loads versioned extraction.v2.md and extraction.v2.1.md prompts with contentHash', () => {
    const prompt = loadPrompt('extraction', 'v2');
    expect(prompt.version).toBe('v2');
    expect(prompt.content).toContain('Return a JSON ARRAY with one record per distinct person');
    expect(prompt.contentHash).toMatch(/^[a-f0-9]{64}$/);

    const prompt21 = loadPrompt('extraction', 'v2.1');
    expect(prompt21.version).toBe('v2.1');
    expect(prompt21.content).toContain('ONE contiguous span copied exactly');
    expect(prompt21.contentHash).not.toBe(prompt.contentHash);
  });

  it('verifies ellipsis quotes only when 4+ word fragments appear in order (Test 16)', () => {
    const source = {
      title: 'Ask HN: Context management',
      body: 'I use a gitignored ADR directory in all of my repos right now. There is no tool needed. Also I tend to use a gitignored status doc for resuming where I left off.',
      topComments: [],
    };

    const validEllipsis = verifyV2QuoteWithDetails(
      'I use a gitignored ADR directory in all of my repos right now ... Also I tend to use a gitignored status doc for resuming',
      source,
    );
    expect(validEllipsis.quoteVerified).toBe(true);
    expect(validEllipsis.quoteFragmented).toBe(true);

    const outOfOrder = verifyV2QuoteWithDetails(
      'Also I tend to use a gitignored status doc ... I use a gitignored ADR directory in all',
      source,
    );
    expect(outOfOrder.quoteVerified).toBe(false);
    expect(outOfOrder.quoteFragmented).toBe(false);

    const missingFragment = verifyV2QuoteWithDetails(
      'I use a gitignored ADR directory ... this fragment does not exist anywhere',
      source,
    );
    expect(missingFragment.quoteVerified).toBe(false);
  });

  it('detects purchase language in pay_evidence', () => {
    expect(containsPurchaseLanguage('We pay $49/month for this tool.')).toBe(true);
    expect(containsPurchaseLanguage('We budgeted $2k for a license.')).toBe(true);
    expect(containsPurchaseLanguage('Use my Johnny.Decimal system.')).toBe(false);
  });
});
