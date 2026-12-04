import { describe, expect, it } from 'vitest';
import { ExtractionV2ArraySchema } from '@painradar/shared';
import { verifyV2Quote } from '../llm/evidence.js';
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

  it('loads versioned extraction.v2.md prompt with contentHash', () => {
    const prompt = loadPrompt('extraction', 'v2');
    expect(prompt.version).toBe('v2');
    expect(prompt.content).toContain('Return a JSON ARRAY with one record per distinct person');
    expect(prompt.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });
});
