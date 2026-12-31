# Changelog

Human-readable change summary for the Agentic SDLC Documentation Sync project.

<!-- Entries added by the PR Agent -->

## [Unreleased] - 2026-12-29

### Fixed - Clean Baseline v2 review remediation
- Added explicit v2/legacy comparison modes, required complete v2 reproducibility metadata, and labelled historical report output as unverified.
- Expanded snapshot differences to include root metadata, enforced orchestrator-only intended changes, and revalidated v2 reports from retained source evidence.
- Enforced the D1 80% minimum coverage threshold across CLI, comparison APIs and saved-report validation.

### Documentation sync — EPMCDMETST-52015 (TASK-012, post-verification)
- Updated the external product README and changelog with current filters, sort/pagination and API
  behavior; URL-first `bs` snapshot precedence; visible-URL privacy risks; guarded persistence
  limits; and the existing in-memory/no-database catalog boundary.
- Corrected product README guidance: Clear All clears filters and preserves sorting; replaced the
  incorrect “persistence only on initial category load” statement with actual complete-snapshot
  URL/local-storage behavior and residual limitations.
- Corrected root README references that implied the standalone product lives in this repository;
  it is at the separate `C:\AI_Learning_EPAM\Capstone-Projects\bookstore-app` path. Updated its
  root-suite count as well.
- Recorded earlier reported verification without extending its scope: product 13 suites / 142
  tests passed (Jest reported a force-exited worker), with typecheck/server build/browser build exit 0;
  SDLC 20 suites / 209 tests passed, with typecheck/build/secret-scan exit 0. Chrome
  159.0.8154.113 was tested for this benchmark only. The product changelog and README list
  observed scenarios and unverified browser cases; they make no whole-story acceptance,
  release-readiness, privacy-signoff, or general browser-support claim.
- Later targeted product verification passed 14 suites / 156 tests; typecheck and both builds
  exited 0. The three review fixes cover empty-result page-range recovery, disabled pagination
  during loading/errors with Retry available, and per-category rejection of malformed legacy
  storage. A targeted Chrome 159 browser rerun exercised these fixes, including a simulated 503
  and retry; unchanged journeys rely on earlier evidence. Chrome is benchmark scope only.
- Historical product changelog entries were retained. The misleading README claims were
  reworded (not silently erased); no requirement, architecture, design-review, Tokenomics,
  source, test, or configuration files were changed.

### Documentation sync — EPMCDMETST-52015 (read-only product inspection)
- Inspected the existing standalone bookstore product at `C:\AI_Learning_EPAM\Capstone-Projects\bookstore-app`, clean commit `d94751aa6cfe8248594780153e24d6c132c2b8fd`; clarified that it is external to this SDLC repository.
- Updated the architecture/review and documentation map to distinguish observed implementation from proposed, unapproved changes. Marked the prior new-in-repository implementation plan superseded and not executable.
- No product source, tests, configuration, or README were changed. No product tests/builds were run. DESIGN_APPROVAL remains pending.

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

> Historical changelog entry. Its test and coverage figures are retained as originally recorded;
> they were not rerun or independently verified during the 2026-12-29 documentation inspection.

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
