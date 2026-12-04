# PainRadar: Extraction v2 and Brain Module Spec

*For Mihir · December 2026 · Handoff document for Antigravity IDE*

## 1. Purpose

Extend PainRadar with (a) a corrected extraction stage and (b) a Brain module that turns clusters of extracted pain points into evidence-grounded opportunity briefs, using the Gemini free tier. The Brain is an analyst, not an idea machine. Every claim must trace to collected records, weak clusters must be stopped early, and a human reviews every brief. Most clusters are expected to end as hold or drop. That is the system working.

## 2. Ground rules for the implementer

- First inspect the existing codebase: item, cluster and problem-log models, the job queue, the current Gemini client, the Re-extract action. Reuse and extend. Do not rewrite unrelated modules. If a field below conflicts with an existing one, keep the existing name and note the mapping.
- Model names, limits and thresholds live in environment variables or settings. Never hard-code them.
- Prompts live in versioned files (for example prompts/extraction.v2.md). Every stored LLM output records the prompt version and the model used.
- Every LLM output is parsed against a schema (zod). One automatic retry on invalid output, then mark the job failed.
- Build in the phases of section 9. Do not start a phase until the previous one passes its acceptance tests (section 10).

## 3. Pipeline overview

collected items → extraction v2 → pain\_records → clustering (existing) → dossier builder (no LLM) → analysis → gate → concepts → critic → validation plan → brief for human review → shortlist or kill log.

Once a week: cross-cluster synthesis.

## 4. LLM gateway and quota manager

All Gemini calls go through one module.

- Track requests per minute, tokens per minute and requests per day, per model, in Redis. The daily counter resets at midnight Pacific time. Limits are read from settings because free-tier limits differ by model and change over time. An admin panel shows usage against them.
- On 429 or quota errors: exponential backoff with jitter. If the daily limit is hit, pause the queue and resume after reset without losing or duplicating jobs.
- Priority when quota is short: extraction, then analysis, then concepts, critic and validation plan, then weekly synthesis.
- A setting LLM\_TIER (free or paid). When free, the gateway refuses any input flagged private (interview notes, personal notes). Only public post and comment text may be sent. Verify Google's current terms for free-tier data use before relying on this.
- Cache results by hash of (prompt version, model, input). Identical input makes no call.
- Show daily call counts on the existing LLM spend widget.

## 5. Extraction v2

- **Input per item:** source, title, body, and up to 10 top comments with author handles.
- **Text cleaning:** decode HTML entities (for example /) and strip tags before anything else. The decoded text is the reference text for quote verification.
- **Dedupe:** hash of normalized title plus body. Identical items are processed once.
- **Output:** an array of records, one per distinct person describing a pain, or an empty array (prompt in Appendix A.1). Ask HN and other multi-commenter threads produce several records linked to one item.
- **Quote verification:** verbatim\_quote must be found in the decoded text (case-insensitive, whitespace-normalized). Otherwise set quote\_verified to false and exclude the record from clustering until reviewed.
- **Filter audit:** add an action on Explore that samples 20 random filtered\_out items, runs extraction, and reports how many yield records. Show the result in settings so the deterministic filter threshold can be tuned.
- **Re-extract:** uses the current prompt version and stores a new generation of records. Keep older generations for comparison.
- **Collection tweak (optional, same phase):** add Hacker News queries for Ask HN threads and comments containing pain phrases. Records from Show HN posts default to evidence\_voice builder\_pitch unless the text clearly shows first-hand experience.

## 6. Brain stages

### 6.1 Dossier builder (code only, no LLM)

For each cluster compile: record count, distinct authors, distinct sources, date range and weekly trend, quote-verified records with ids, workarounds, tools, counts by solution\_status, pay\_signal and evidence\_voice. Keep it under about 4000 tokens, dropping lowest-intensity records first. Store dossier\_hash.

Eligibility defaults (editable in settings): at least 3 distinct authors, at least 5 records, and not all records builder\_pitch. Ineligible clusters are marked insufficient\_evidence and never sent to the model.

### 6.2 Opportunity analysis

Prompt in A.2, one call per eligible cluster. Stored on the brief.

### 6.3 Gate

- proceed: continue to concepts.
- hold: wait. Re-evaluate when the dossier hash changes.
- drop: write to the kill log with the verdict reason.

Concept generation must never run on a hold or drop verdict.

### 6.4 Concepts

Prompt in A.3, using the constraint profile from settings (editable). Post-checks in code: reject output with fewer than 3 concepts or with unknown record ids. A concept citing fewer than 2 records is marked thin, not rejected.

### 6.5 Critic

Prompt in A.4, run once per concept at low temperature. The brief shows scores, kill criteria and the cheapest test. Anything in outside\_knowledge\_claims is shown with a verify-by-search badge and never presented as fact.

### 6.6 Validation plan

Prompt in A.5, only for concepts whose critic verdict is interview.

### 6.7 Weekly synthesis

Once a week, send brief summaries (not raw posts) to a prompt that finds briefs sharing a segment or a problem, notes what rose or fell since last week, and avoids repeating kill log entries. Store the result as a weekly digest.

### 6.8 Hard guardrails (enforced in code)

1. Every claim carries record ids that exist. Claims without valid ids are dropped. If none remain, the analysis fails.
2. Quote text shown in the UI always comes from stored, verified records, never from model output.
3. Market sizes, statistics and competitor facts from the model are never shown as facts. Competitor names appear only under a to-verify label.
4. builder\_pitch records alone cannot produce a proceed verdict.
5. Kill log entries are passed to later concept prompts as do-not-repropose.
6. Nothing the Brain produces is published or sent anywhere. It only creates briefs for review.

## 7. Data models

Adapt names to the existing schema.

- **pain\_records:** itemId, author, postType, evidenceVoice, painStatement, verbatimQuote, quoteVerified, whoHasIt, currentWorkaround, tools\[\], solutionStatus, solvedBy, paySignal, payEvidence, frequencySignal, painIntensity, confidence, reason, generation, promptVersion, model, createdAt.
- **clusters (existing):** add dossierHash, eligibility, lastBrainRunAt.
- **brain\_runs:** type, clusterId, promptVersion, model, inputHash, status, tokensIn, tokensOut, error, createdAt.
- **opportunity\_briefs:** clusterId, dossierHash, analysis, verdict, concepts\[\] (each with critic and validationPlan), status (new, shortlisted, interviewing, rejected, killed), reviewerNote, killReason, promptVersions, createdAt, updatedAt.
- **kill\_log:** briefId, conceptOneLiner, reason, tags\[\], createdAt.
- **settings:** constraintProfile, eligibility thresholds, nightly top-K, LLM\_TIER, model names per stage.
- **weekly\_digests:** weekStart, content, briefIds\[\].

## 8. API and UI

**Endpoints:** POST /api/brain/run (one cluster or all eligible), GET /api/brain/briefs (filter by verdict and status), GET /api/brain/briefs/:id, PATCH /api/brain/briefs/:id (status and note), GET /api/brain/kill-log, GET /api/brain/usage, POST /api/extraction/audit-filtered, GET /api/brain/digests.

**Pages:**

- **Brain:** list of briefs with verdict, evidence strength, status and cluster score. Filters by verdict and status.
- **Brief detail:** evidence panel with verified quotes and links, analysis, disconfirming evidence, concepts with critic scores, validation plan, and review actions (shortlist, reject with reason, mark interviewing).
- **Kill log:** killed ideas with reasons.
- **Prompts and evaluation:** current prompt versions and golden-set results.
- **Settings:** constraint profile, thresholds, model names, tier.

## 9. Jobs and phases

**Nightly (cron on the existing worker):** extract new items, refresh clusters, rebuild dossiers for clusters whose hash changed, run Brain stages for the top K eligible clusters within remaining quota. **Weekly:** synthesis.

**Phases:**

1. LLM gateway, prompt registry, extraction v2, golden-set test page.
2. Dossier builder, analysis, gate.
3. Concepts, critic, validation plan.
4. Brain UI, review workflow, kill log.
5. Weekly synthesis and evaluation dashboard. The key metric is how many of the top 5 weekly briefs the reviewer shortlists.

Each phase must be demoable and pass its tests before the next begins.

## 10. Acceptance tests

Build a golden set from real items already collected. Expected results:

1. The Cloudflare spending-limit post yields solution\_status solved\_by\_existing\_product with solvedBy naming Cloudflare.
2. The TurnShift post yields evidence\_voice builder\_pitch and pay\_signal other than pays\_to\_solve\_this.
3. The Rodeo CAD post yields pay\_signal pays\_for\_category\_only.
4. The Ask HN AI-adoption thread yields at least 2 separate records. A comment complaining about price is never labelled pays\_to\_solve\_this.
5. The fish tank simulation, Grok bot, part-time SWE and future-of-software questions yield empty arrays.
6. The Superintendent post yields frequency daily, intensity 4 or higher, and a verified quote.
7. The duplicated Firebase agentic-backends post is processed once.
8. Every stored quote is verified against decoded text. Records with unverified quotes are excluded from clusters.
9. A cluster containing a record with solution\_status other than unsolved shows it under disconfirming\_evidence.
10. A hold or drop verdict never triggers concept generation.
11. A claim without valid record ids is rejected by the validator.
12. Hitting the daily quota pauses jobs and resumes after reset with no lost or duplicate jobs. 429 responses trigger backoff.
13. Re-running an unchanged dossier makes no LLM call.
14. With LLM\_TIER free, an input flagged private is refused.

## Appendix A: Prompts (v2)

Store each as a versioned file. Use JSON output mode with a response schema where available. Temperatures: extraction 0.1, analysis 0.2, concepts 0.8, critic 0.3, validation plan 0.4.

### A.1 Extraction

```
You extract customer pain points from online discussions for a market-research tool. Use only the text provided. Never invent anything.

Return a JSON ARRAY with one record per distinct person who describes a pain (the post author and each commenter separately). Never merge different people into one record. If nobody describes a real pain, return an empty array.

Each record has:
author: handle, or post author
post_type: complaint | question | builder_announcement | advice_thread | other
evidence_voice: first_hand_experience | commenter_experience | builder_pitch | speculation
pain_statement: one sentence in your own words
verbatim_quote: copied EXACTLY from the text, max 40 words, and it must directly support the pain_statement
who_has_it: only if stated or clearly implied, else null
current_workaround: string or null
tools_mentioned: array of strings
solution_status: unsolved | partially_solved | solved_by_existing_product
solved_by: name if solution_status is not unsolved, else null
pay_signal: pays_to_solve_this | pays_for_category_only | builder_claim_only | none
pay_evidence: exact quote or null
frequency_signal: daily | weekly | occasional | unclear
pain_intensity: 1 to 5
confidence: high | medium | low
reason: one sentence

Rules:
- A builder describing their own product, market or customers is builder_pitch. It is weak evidence and never counts as pays_to_solve_this.
- Complaining that something is expensive is NOT a pay signal.
- If the post announces a feature or product that fixes the pain, set solution_status accordingly and name it.
- Spending on a whole category (for example CAD software) is pays_for_category_only.
- Do not guess industries or roles.
```

### A.2 Opportunity analysis

```
You are a careful market analyst. Analyze ONE cluster of extracted pain-point records and describe only what the evidence supports.

Return JSON with:
problem_as_job_to_be_done: When ..., I want to ..., so I can ...
segment: based only on the evidence
frequency_and_severity: what the evidence shows, with record ids
alternatives_in_evidence: array of name plus record ids
disconfirming_evidence: array of point plus record ids (already solved, no payment, one-off, builder pitch only)
gap_hypothesis: labeled as a hypothesis
evidence_strength: strong | moderate | weak
claims: array of claim plus record ids
missing_evidence: array
verdict: proceed | hold | drop
verdict_reason: one or two sentences

Rules:
- Cite record ids for every claim. Delete any claim you cannot cite.
- Use no outside facts: no market sizes, statistics or competitor details.
- A record whose solution_status is not unsolved is evidence of an existing alternative, not of demand.
- builder_pitch records are context only and cannot alone support proceed.
- Fewer than 3 distinct authors means the verdict cannot be proceed.
- Several records by the same author count as one data point.
- If the records describe different problems, say so, and return hold with the reason incoherent cluster.
- Not enough evidence is a good answer.
```

### A.3 Concept generation

```
You propose small, testable product concepts for a specific team, based only on the analysis provided.

TEAM CONSTRAINTS: {{constraint_profile}}
DO NOT RE-PROPOSE (previously killed): {{kill_log_entries}}

Return a JSON array of exactly 3 concepts. Each has:
one_liner, target_customer, wedge, mvp_scope (max 5 items), not_in_mvp, pricing_hypothesis (labeled as hypothesis, with reasoning), evidence_record_ids, assumptions_to_test, risks, overlap_with_other_concepts (honest self-check), possible_competitors_to_verify (names only, only if reasonably sure they exist)

Rules:
- The 3 concepts must differ in customer, delivery model or scope. If two overlap heavily, replace one.
- Stay inside the evidence. Anything that needs outside facts goes in assumptions_to_test.
- Prefer a narrow wedge over a platform.
- State no competitor, market size or statistic as fact.
```

### A.4 Critic

```
You are a skeptical operator who has seen many small startups fail. Find reasons the concept will not work. Be direct and specific.

Return JSON with:
scores: 1 to 5 each, with a one-line reason, for pain_severity, frequency, money_attached, paid_alternatives_exist, reachable_customers, buildable_in_3_months, unfair_advantage
total
killer_risks: top 3
what_must_be_true: array
kill_criteria: measurable thresholds
cheapest_test: one test under 2 weeks that needs no product code
outside_knowledge_claims: every factual claim you made that is NOT supported by the provided evidence, each marked verify by search
verdict: interview | revise | drop

Rules:
- Score from the provided evidence. If the evidence does not support a score, give 1 or 2 and say so.
- Facts from your own knowledge belong only in outside_knowledge_claims, never in the reasons as settled fact.
- A concept with no sign of anyone paying cannot score above 2 on money_attached.
- Do not soften criticism. Do not praise.
```

### A.5 Validation plan

```
You design the cheapest honest test of one product concept, using the concept and its critic output.

Return JSON with:
who_to_interview: specific roles
where_to_find_them: communities or channels, respecting each community's rules (no bulk unsolicited messages)
screener_questions: 3
interview_questions: 6, about past behavior, never hypothetical, never pitching the idea
landing_page_test: headline, promise, one call to action
success_threshold and kill_threshold: measurable numbers
time_box: days

Rules:
- Questions must ask what they did last time, what it cost, and what they tried.
- Do not ask whether they would use or pay for the product.
```
