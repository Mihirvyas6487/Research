import { describe, expect, it } from 'vitest';
import { parseCsv } from '../utils/csv.js';

describe('parseCsv', () => {
  it('parses quoted fields, escaped quotes, and multiline values', () => {
    const csv = `title,text,url,source_label,date
"Manual ""billing"" issue","Line 1
Line 2, with comma",https://example.com/1,G2,2026-11-20
Simple title,Simple text,https://example.com/2,Upwork,2026-11-21`;

    const { headers, rows } = parseCsv(csv);
    expect(headers).toEqual(['title', 'text', 'url', 'source_label', 'date']);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.title).toBe('Manual "billing" issue');
    expect(rows[0]?.text).toBe('Line 1\nLine 2, with comma');
    expect(rows[0]?.source_label).toBe('G2');
    expect(rows[1]?.url).toBe('https://example.com/2');
  });
});
