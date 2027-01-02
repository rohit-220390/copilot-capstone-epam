# Changelog

Human-readable change summary for the Agentic SDLC Documentation Sync project.

<!-- Entries added by the PR Agent -->

## [Unreleased] - 2027-01-02

### Added - Evals V1 deterministic evaluation (no Jira ID assigned)
- Added `npm run evals` (`run`, `report`, `verify`, `list`, `rules`) to evaluate the current repository state for one requirement with 30 deterministic rules across the nine functional agents, the orchestrator role and repository scope. No LLM judge, network access, database or new dependency.
- Results, standalone HTML reports and an append-only index are written create-only under git-ignored `evals/` paths, with SHA-256 integrity verification, deterministic reuse and an append-only ruleset lock. See [Evals V1](./evals.md).
- Reports a deterministic pass rate and evaluation coverage separately; neither is an overall AI quality score. Approval declarations are not treated as authenticated, and the IMPLEMENTATION event gate reports record counts only.
- No changes to Tokenomics V1, agent instructions, prompts, skills or hooks.

## [Unreleased] - 2027-01-01

### Changed - SDLC orchestrator optimization Phase 2 (no Jira ID assigned)
- **Requirement delta reuse:** `analyze-requirement` now persists the validated delta as a `requirement-delta` record beside each requirement in `docs/requirements.md` (`src/change-detection/delta-record.ts`). Re-ingesting unchanged content reuses the record instead of overwriting it with an empty delta. The Documentation agent reuses the record while its `toHash` matches the current `contentHash`, and recalculates only otherwise.
- **Context reuse:** the orchestrator now uses a handoff contract. Handoffs pass artifact paths, requirement/section IDs, the delta reference, unrecorded gate decisions and the evidence consumed, instead of pasted content.
- **Duplicate-work prevention:** completed states are not re-run unless their inputs change. CODE_REVIEW uses TEST evidence instead of re-running full suites. VERIFY reuses a passing TEST result only when `npm run worktree-fingerprint` is unchanged; the secret scan and documentation quality checks always run fresh.
- **Workflow state clarity:** the orchestrator now has a state ownership and outputs table, and VERIFY is assigned to `test-verification`. The PR gate now precedes PR_READY (human approves draft PR creation); HUMAN_PR_REVIEW remains human-only. Resumable state is recorded in the git-ignored `.github/workflow-state/<requirement-id>.md`.
- No agent models, gates, quality checks or Tokenomics logic were changed or removed.

## [Unreleased] - 2027-01-01

### Documentation - EPMCDMETST-52015 (Jira) / TASK-008
- Synchronized the approved user clarifications separately from the unchanged Jira snapshot; corrected architecture failure handling and recorded DR-001–DR-006 as resolved.
- Mapped the separate sibling product repository, its source, tests, README and changelog. Product implementation changes are confined to `src/` and `tests/`; no public or package/dependency changes were reported.
- Independent verification reported 11 Jest suites / 185 tests passing, typecheck, server and browser builds, and `git diff --check` passing. Manual browser smoke on isolated port 3001 confirmed multi-select/intersections, bounded pagination and sort persistence, page retention/clamping, refresh restoration, Clear All and exact empty text; the test server was stopped. Final re-review found no remaining FAIL.
- Jira snapshot: all 49 normalized AC entries are mapped individually to scenario-level acceptance tests in the [test traceability matrix](./test-traceability.md); approved clarifications are mapped separately. This mapping does not imply 49 independent tests. No external dependency audit was performed.

## [Unreleased] - 2026-12-29

### Fixed - Clean Baseline v2 review remediation
- Added explicit v2/legacy comparison modes, required complete v2 reproducibility metadata, and labelled historical report output as unverified.
- Expanded snapshot differences to include root metadata, enforced orchestrator-only intended changes, and revalidated v2 reports from retained source evidence.
- Enforced the D1 80% minimum coverage threshold across CLI, comparison APIs and saved-report validation.

## [Unreleased] - 2026-12-13

### Added - Tokenomics Phase 1 (no Jira ID assigned)
- `src/tokenomics/`: ingestion of GitHub Copilot OpenTelemetry spans (Copilot file-exporter JSONL and OTLP/JSON), metadata-only normalization, trace-based agent attribution, append-only JSONL persistence, immutable baselines, baseline reports and configurable pricing.
- `npm run tokenomics -- ingest | report | baseline` CLI.
- Missing telemetry is persisted and reported as unavailable — never estimated or counted as zero.
- Repository tests use synthetic fixtures only. See `docs/tokenomics.md`.

### Changed - Tokenomics Agent Host telemetry compatibility
- Parser supports the VS Code Agent Host file format:
  - typed `span`/`metric` records
  - flat `parentSpanId`, with `parentSpanContext` fallback
  - epoch-millisecond timestamps alongside HrTime
  - untyped `vscode.*` session/timing spans
- New measurements: `gen_ai.usage.cache_write.input_tokens` (kept separate from cache creation) and `gen_ai.usage.reasoning.output_tokens`. Both are reported as subsets and never added to the totals.
- Agent attribution exposes an explicit `<agent-name>:` description prefix as a display name, keeping the opaque runtime id. Agent rows reference their model-call records and reconcile against the `invoke_agent` runtime aggregate without double counting.
- Persisted `spanName` is rebuilt from allow-listed fields, so raw span names can no longer leak dropped attribute values.
- Record `schemaVersion` is now 2; older records are ignored on read and replaced by re-ingesting.

## [Unreleased] - 2026-08-25

### Added - EPMCDMETST-52015: Sorting Support for Non-Fiction Filters
**Scenario: "Filtering works with sorting"**

#### Core Data Model
- Extended `Book` interface with `price: number` field for sorting by price
- Updated seed data with realistic price values ($5-$50 range)
- Added books with identical prices for stable-sort testing (f1, nf4, nf11: $24.99; f4, nf2: $19.99)

#### Sorting Infrastructure
- New `SortOption` type: `'price-high-to-low' | 'price-low-to-high' | 'rating-high-to-low' | 'publication-date-newest' | 'publication-date-oldest' | 'relevance'`
- Added `getSortOptions(category)` function maintaining Fiction/Non-Fiction parity
- Implemented `sortBooks()` function with ES2019+ stable sort for consistent ordering

#### Query Execution
- Updated `searchBooks()` to enforce Filter → Sort → Paginate execution order (DR-013)
- Sorting applied after filtering, before pagination
- Applied filters remain active when sorting is selected (AC requirement)

#### API & Validation
- Extended API endpoint to accept `?sort=` query parameter
- Invalid sort values default to 'relevance' (graceful degradation, no errors per DR-014)
- Server-side sort validation against Sort Option Catalog

#### UI Components
- Added `selectSort(option: SortOption)` method to SearchFiltersPanel
- Sort state included in `SelectedFilters` interface
- Clear All Filters also resets sort to default (DR-017)

#### State Persistence
- Extended FilterStatePort to persist and restore sort selections
- Sort validation on restore: invalid persisted sort values are dropped (DR-010)
- Sort state preserved across page refresh alongside filters

#### Testing
- 80 tests passing with 92.5% code coverage
- New acceptance test: "Scenario: Filtering works with sorting"
- Tests verify: sort options parity, execution order, persistence, and integration with filters

### Technical Details
- Execution order: Filter → Sort → Paginate (per approved architecture DR-013)
- Stable sort using ES2019+ `Array.sort()` (Node 12+ compatible)
- Sort options identical for Fiction and Non-Fiction categories (parity requirement)
- Sorting operates on filtered result set, not full catalog
- Page resets to 1 when sort changes (same behavior as filter changes)


## [Unreleased] - 2026-12-29

### Documentation — Tokenomics Phase 2 (P2-TASK-008)
- Recorded the plan and comparison policy approved by the user in direct chat on 2026-12-29.
- Documented experiment, manifest, annotation and report storage; mapping and CLI usage; integrity
  states, missing-value rules, the provisional baseline, synthetic example and limitations.
- Preserved the Phase 1 and historical documentation. No actual optimization savings are claimed.
- The delivered behavior includes recording comparison results in experiments and
  retaining all text report sections without difference or savings figures for non-comparable runs.


## [Unreleased] - 2026-12-29

### Documentation - Clean Baseline v2 (V2-TASK-004)
- Documented snapshot capture and verification, full v2 manifest and experiment changes, integrity and eligibility rules, and the separately approved clean-worktree and isolated-telemetry procedure.
- Recorded the infrastructure-only dirty-tree smoke result and remaining reproducibility limitations; no v2 benchmark or savings is claimed.
