import { describe, expect, it } from 'vitest';
import {
  buildProblemScopeMongoFilter,
  ExtractionV2ArraySchema,
  isAllowedByProblemScope,
} from '@painradar/shared';
import {
  containsPurchaseLanguage,
  trimQuoteTo40Words,
  verifyV2Quote,
  verifyV2QuoteWithDetails,
} from '../llm/evidence.js';
import { loadPrompt } from '../llm/promptRegistry.js';
import { validateRecordsIndividually } from '../jobs/extractJob.js';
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

  it('enforces 80-word maximum on verbatim_quote and trims >40-word Scolast & recruiters quotes to <=40 words verbatim', () => {
    const over80Words = Array.from({ length: 81 }, (_, i) => `word${i}`).join(' ');
    const parsed = ExtractionV2ArraySchema.safeParse([
      {
        author: 'post author',
        post_type: 'complaint',
        evidence_voice: 'first_hand_experience',
        pain_statement: 'Too many manual steps in billing.',
        verbatim_quote: over80Words,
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

    // Exact 43-word Scolast quote
    const scolastQuote =
      'I was using Claude to learn physics and I was getting a bit frustrated with the interface (I kept interrupting the conversation to get a quick explainer on something, and there was no good interface for Claude to ask me questions) so I built Scolast!';
    const scolastTrim = trimQuoteTo40Words(scolastQuote);
    expect(scolastTrim.wasTrimmed).toBe(true);
    expect(scolastTrim.trimmed.split(/\s+/).length).toBeLessThanOrEqual(40);
    expect(scolastQuote).toContain(scolastTrim.trimmed);
    expect(
      verifyV2Quote(scolastTrim.trimmed, {
        title: 'Show HN: Scolast',
        body: scolastQuote,
        topComments: [],
      }),
    ).toBe(true);

    // Exact 41-word tech recruiters quote
    const recruitersQuote =
      "It's incredibly frustrating to send tens to hundreds of CVs for applications you would be an excellent fit for and seeing the roles go to less qualified candidates, or candidates who just end up leaving after a few months or a year.";
    const recruitersTrim = trimQuoteTo40Words(recruitersQuote);
    expect(recruitersTrim.wasTrimmed).toBe(true);
    expect(recruitersTrim.trimmed.split(/\s+/).length).toBeLessThanOrEqual(40);
    expect(recruitersQuote).toContain(recruitersTrim.trimmed);
    expect(
      verifyV2Quote(recruitersTrim.trimmed, {
        title: 'Ask HN: Tech recruiters',
        body: recruitersQuote,
        topComments: [],
      }),
    ).toBe(true);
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

  it('loads extraction.v2.2.md, requires problem_scope in v2.2 validation, and filters scopes correctly', () => {
    const prompt21 = loadPrompt('extraction', 'v2.1');
    const prompt22 = loadPrompt('extraction', 'v2.2');
    expect(prompt22.version).toBe('v2.2');
    expect(prompt22.content).toContain('problem_scope');
    expect(prompt22.content).toContain('mass_human');
    expect(prompt22.content).toContain('smb_or_professional');
    expect(prompt22.content).toContain('niche_tech_dev');
    expect(prompt22.contentHash).not.toBe(prompt21.contentHash);

    const recordWithoutScope = JSON.stringify([
      {
        author: 'post author',
        post_type: 'complaint',
        evidence_voice: 'first_hand_experience',
        pain_statement: 'Reconciling payouts manually takes 3 hours.',
        verbatim_quote: 'matching fees manually',
        who_has_it: 'small store owners',
        current_workaround: 'CSV',
        tools_mentioned: [],
        solution_status: 'unsolved',
        solved_by: null,
        pay_signal: 'none',
        pay_evidence: null,
        frequency_signal: 'weekly',
        pain_intensity: 4,
        confidence: 'high',
        reason: 'Clear pain',
      },
    ]);
    // v2.1 allows omitted problem_scope
    expect(validateRecordsIndividually(recordWithoutScope, false).valid).toHaveLength(1);
    // v2.2 requires valid problem_scope
    expect(validateRecordsIndividually(recordWithoutScope, true).valid).toHaveLength(0);
    expect(validateRecordsIndividually(recordWithoutScope, true).rejected).toHaveLength(1);

    // Scope filtering defaults to mass_human + smb_or_professional
    expect(isAllowedByProblemScope('mass_human')).toBe(true);
    expect(isAllowedByProblemScope('smb_or_professional')).toBe(true);
    expect(isAllowedByProblemScope('niche_tech_dev')).toBe(false);
    expect(isAllowedByProblemScope('product_feedback')).toBe(false);
    expect(isAllowedByProblemScope(null)).toBe(true);
    expect(isAllowedByProblemScope(null, { includeUntagged: false })).toBe(false);
    expect(isAllowedByProblemScope('niche_tech_dev', { enabled: false })).toBe(true);

    expect(
      buildProblemScopeMongoFilter({
        enabled: true,
        allowedScopes: ['mass_human'],
        includeUntagged: false,
      }),
    ).toEqual({ problemScope: { $in: ['mass_human'] } });
  });
});
