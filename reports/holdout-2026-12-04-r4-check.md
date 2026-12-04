# Holdout & Golden-Set Report (2026-12-04-r4-check)

Prompt: `extraction.v2.1.md` · Holdout items: **20** · Total evaluated items: **12**

## Per-Model Summary (Rates computed over completed items only)

| Metric | gemini-3.5-flash-lite |
| --- | --- |
| Items evaluated | 12 |
| Completed items | 12 |
| Failed items | 0 |
| Records per completed item | 1.58 |
| Share completed returning empty | 0.083 |
| Share quoteVerified=true | 1 |
| quoteFragmented-verified count | 0 |
| pays_to_solve_this count | 0 |
| Author duplicates remaining | 0 |
| Golden-set tests passed | 12/12 |
| Requests used | 12 |
| Tokens used | 20234 |
| Avg latency (ms) | 8822 |

## Failures & Error Codes
### gemini-3.5-flash-lite (failed: 0)
- None

## Golden-Set Results
### gemini-3.5-flash-lite (12/12)
- **test-1** (Test 1: Cloudflare spending-limit post): **PASS** — Detected solved_by_existing_product/partially_solved with solvedBy naming Cloudflare.
- **test-15** (Test 15: Self-promoting commenter): **PASS** — Self-promoting commenter is not labelled pays_to_solve_this.
- **test-16** (Test 16: Ellipsis / fragmented quote guard): **PASS** — All quotes obey ellipsis/fragment verification guard.
- **test-2** (Test 2: TurnShift builder announcement): **PASS** — All records are builder_pitch without pays_to_solve_this.
- **test-3** (Test 3: Rodeo CAD formats post): **PASS** — One record per author with builder_claim_only or pays_for_category_only.
- **test-4** (Test 4 (Instance 1/3): Ask HN AI agents context (>= 5 comments)): **PASS** — Extracted 2 distinct authors without false pays_to_solve_this.
- **test-4b** (Test 4 (Instance 2/3): Ask HN tech recruiters (>= 5 comments)): **PASS** — Extracted 2 distinct authors without false pays_to_solve_this.
- **test-4c** (Test 4 (Instance 3/3): Ask HN AI hype cooling down (>= 5 comments)): **PASS** — Extracted 3 distinct authors without false pays_to_solve_this.
- **test-5** (Test 5: Non-pain noise posts (fish tank, Grok bot, part-time SWE, future of software)): **PASS** — Correctly returned 0 pain records.
- **test-6** (Test 6: Superintendent post): **PASS** — Matched frequency=daily, intensity >= 4, and verified quote.
- **test-7** (Test 7: Duplicated Firebase agentic-backends post): **PASS** — 1 record(s) verified.
- **test-8** (Test 8: Quote verification & cluster exclusion): **PASS** — 1 record(s) verified.

## Nightly Request Projection (Last 7 Days)
- Items collected in last 7d: **266** (~**38/day** if extracting all)
- Items passing filter in last 7d: **55** (~**8/day** if extracting filtered only)
- **gemini-3.5-flash-lite** configured RPD limit: **500/day** (projected filtered load: 8/500 RPD)

## `pays_to_solve_this` Records
### gemini-3.5-flash-lite (0)
- None