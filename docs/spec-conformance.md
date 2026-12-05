# PainRadar Spec Conformance Report

Source spec: [`docs/PainRadar Extraction v2 and Brain Module Spec.md`](./PainRadar%20Extraction%20v2%20and%20Brain%20Module%20Spec.md) (no `docs/brain-spec.md` file exists; this document is the canonical spec).

## Section-by-Section Conformance

| Section | Requirement | Status | File References & Notes |
|---|---|---|---|
| **1. Purpose** | Evidence-grounded opportunity briefs on Gemini free tier; human reviews every brief | **done** | `apps/worker/src/jobs/brainJob.ts`, `apps/worker/src/brain/dossier.ts` |
| **2. Ground rules** | Inspect & reuse existing models/queues; model names/limits/thresholds in settings/env; versioned prompts; Zod parse + 1 repair retry; phased rollout | **done** | `packages/db/src/models/Settings.ts`, `apps/worker/src/llm/promptRegistry.ts`, `prompts/*.md` |
| **3. Pipeline overview** | `collected items -> extraction v2 -> pain_records -> clustering -> dossier -> analysis -> gate -> concepts -> critic -> validation plan -> brief -> shortlist/kill log -> weekly synthesis` | **partial** | Phases 1–3 complete; Phase 4 (review workflow, kill-log page) and Phase 5 (weekly synthesis, evaluation dashboard) not yet built |
| **4. LLM gateway & quota** | Single gateway; Redis RPM/TPM/RPD counters resetting midnight PT; 429/quota pause & resume; priority `extraction > analysis > concepts/critic/plans > synthesis`; `LLM_TIER=free` refuses private inputs; cache by `(promptVersion, contentHash, schemaVersion, model, input)`; daily usage widget | **done** | `apps/worker/src/llm/gateway.ts`, `apps/server/src/routes/settings.ts`, `apps/web/src/pages/SettingsPage.tsx`, `apps/web/src/pages/DashboardPage.tsx` |
| **5. Extraction v2** | Source/title/body + up to 10 comments; HTML entity decode & strip tags; dedupe hash; multi-record array output; quote verification against decoded text; Filter Audit on Explore; Re-extract with generations; HN Ask HN queries & Show HN `builder_pitch` default | **done** | `apps/worker/src/jobs/extractJob.ts`, `apps/worker/src/llm/evidence.ts`, `apps/worker/src/jobs/filterAuditJob.ts`, `apps/worker/src/utils/hash.ts` |
| **6.1 Dossier builder** | Code-only dossier: record count, distinct authors, distinct sources, date range, weekly trend, quote-verified records, workarounds, tools, counts, `<4000` tokens, `dossierHash`, editable eligibility (`>=3` non-builder authors, `>=5` records, `>=2` items, not all `builder_pitch`) | **done** | `apps/worker/src/brain/dossier.ts` (adds `minDistinctItems` and `notRelevant` exclusion) |
| **6.2 Opportunity analysis** | Prompt A.2 (`v2.2`), 1 call per eligible cluster, stored on brief | **done** | `prompts/analysis.v2.2.md`, `apps/worker/src/jobs/brainJob.ts` (plus `hold_type`, `sub_problems`, `cluster_coherence`) |
| **6.3 Gate** | `proceed` -> concepts; `hold` -> wait (re-eval on hash change; plus `evidence-plan.v2` in Phase 3.1); `drop` -> write `kill_log` | **done** | `apps/worker/src/jobs/brainJob.ts`, `apps/worker/src/brain/phase3.ts` |
| **6.4 Concepts** | Prompt A.3 (`concepts.v2.md`) + `constraintProfile`; reject `<3` concepts or unknown/PF IDs; `<2` distinct authors marked `thin`; overlap check (`>= 0.4` Jaccard) | **done** | `prompts/concepts.v2.md`, `apps/worker/src/brain/phase3.ts` |
| **6.5 Critic** | Prompt A.4 (`critic.v2.1.md`), low temp per concept; scores, kill criteria, cheapest test; `outside_knowledge_claims` badged `verify by search` | **done** | `prompts/critic.v2.1.md`, `apps/worker/src/brain/phase3.ts`, `apps/web/src/pages/BriefDetailPage.tsx` |
| **6.6 Validation plan** | Prompt A.5 (`validation.v2.md`), only when critic `verdict === 'interview'` | **done** | `prompts/validation.v2.md`, `apps/worker/src/brain/phase3.ts` |
| **6.7 Weekly synthesis** | Cross-cluster weekly digest avoiding kill log entries | **not built** | Deferred to Phase 5 per instructions |
| **6.8 Hard guardrails** | (1) Valid record IDs on every claim; (2) UI quotes from stored records only; (3) Outside facts/competitors labelled to-verify; (4) `builder_pitch` alone cannot `proceed`; (5) `kill_log` passed as do-not-repropose; (6) Nothing auto-published | **done** | `apps/worker/src/jobs/brainJob.ts`, `apps/worker/src/brain/phase3.ts`, `apps/web/src/pages/BriefDetailPage.tsx` |
| **7. Data models** | `pain_records`, `clusters`, `brain_runs`, `opportunity_briefs`, `kill_log`, `settings`, `weekly_digests` | **partial** | All Phase 1–3 models implemented (`packages/db/src/models/*`, plus `SpeculativeConceptRun`); `weekly_digests` deferred to Phase 5 |
| **8. API & UI** | `POST /brain/run`, `GET /brain/briefs`, `GET /brain/briefs/:id`, `PATCH /brain/briefs/:id` (review actions), `GET /brain/kill-log`, `GET /brain/usage`, `POST /extraction/audit-filtered`, `GET /brain/digests`, Brain/BriefDetail/KillLog/GoldenSet/Settings pages | **partial** | `apps/server/src/routes/brain.ts`; `PATCH /brain/briefs/:id` review workflow & Kill Log UI page deferred to Milestone 3 (Phase 4); `GET /brain/digests` deferred to Phase 5 |
| **9. Jobs & phases** | Nightly cron + weekly synthesis; Phases 1–5 | **partial** | `apps/worker/src/index.ts` (`nightly-brain` wired, disabled by default in Settings); Phases 1–3 done; Phase 4–5 pending |

## Acceptance Tests (Section 10)

| # | Acceptance Test | Status | Notes / Evidence |
|---|---|---|---|
| **1** | Cloudflare spending-limit post -> `solved_by_existing_product`, `solvedBy` = Cloudflare | **done** | Covered by Phase 1 golden set (`apps/server/src/routes/goldenSet.ts`) |
| **2** | TurnShift post -> `evidence_voice = builder_pitch`, `pay_signal != pays_to_solve_this` | **done** | Covered by Phase 1 golden set & pay guard (`apps/worker/src/llm/evidence.ts`) |
| **3** | Rodeo CAD post -> `pay_signal = pays_for_category_only` & duplicate merge | **done** | Covered by Phase 1 golden set & `extractJob.test.ts` |
| **4** | Ask HN AI-adoption / context threads -> `>= 2` separate authors; price complaint != `pays_to_solve_this` | **done** | Covered by Phase 1 golden set (`goldenSet.ts` Test 4) |
| **5** | Fish tank, Grok bot, part-time SWE, future-of-software -> empty arrays | **done** | Covered by Phase 1 golden set Test 5 |
| **6** | Superintendent post -> `frequency = daily`, `intensity >= 4`, verified quote | **done** | Covered by Phase 1 golden set Test 6 |
| **7** | Duplicated Firebase agentic-backends post processed once | **done** | Dedupe hash in `extractJob.ts` / `fetchJob.ts` |
| **8** | Every stored quote verified against decoded text; unverified excluded from clusters | **done** | `verifyV2QuoteWithDetails` in `evidence.ts`; `clusterJob.ts` filters `quoteVerified: true` |
| **9** | Cluster with `solution_status != unsolved` shown under `disconfirming_evidence` | **done** | `prompts/analysis.v2.2.md` & `apps/worker/src/__tests__/brain.test.ts` |
| **10** | `hold` or `drop` verdict never triggers concept generation | **done** | `apps/worker/src/__tests__/brainPhase3.test.ts` (except explicit `hold` speculative dry-run) |
| **11** | Claim without valid record IDs rejected by validator | **done** | `validateAndFilterAnalysisClaims` in `brainJob.ts` & `brain.test.ts` |
| **12** | Daily quota hit pauses queue & resumes after reset; 429 triggers backoff | **done** | `apps/worker/src/llm/gateway.ts` & `gateway.test.ts` |
| **13** | Re-running unchanged dossier makes no LLM call | **done** | `brainJob.ts` & `phase3.ts` idempotency tests in `brain.test.ts` & `brainPhase3.test.ts` |
| **14** | With `LLM_TIER=free`, private input is refused | **done** | `PrivateInputRefusedError` in `gateway.ts` & `gateway.test.ts` |
| **15–16** | Not defined in `docs/PainRadar Extraction v2 and Brain Module Spec.md` (spec lists 1–14) | **deviates** | Spec ends at Acceptance Test 14 |
