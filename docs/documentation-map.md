# Documentation Map

Mapping between source requirements and documentation/product artifacts.

**Repository boundary and status:** `C:\AI_Learning_EPAM\Capstone-Projects\bookstore-app` is the
separate standalone product repository. All `bookstore-app/...` paths in the artifact table below
are relative to that external repository; no product folder exists in this SDLC repository.
`docs/requirements.md` remains authoritative for Jira text and user clarifications. The human has
approved the retargeted architecture, design review, implementation plan (including TASK-012),
implementation gate, and this documentation reconciliation. Those approvals are distinct from
Jira requirements. Older pending-approval labels and superseded-plan text in
`docs/architecture.md`, `docs/design-review.md`, and historical portions of `docs/impl-plan.md`
are retained unchanged under TASK-012; they are historical records, not current gate status.
Product behavior below is grounded in the verified current worktree and the reported test/browser
evidence; it is not a claim of whole-story acceptance or release readiness.

**Traceability vs. provenance:** `Jira` in the parseable artifact table identifies artifacts
traceable to the story outcomes; it does not mean Jira specified every implementation detail.
The seven `search-state` implementation and test files below support Jira's filter-state
refresh outcome. The URL snapshot, browser-storage fallback, and reconciliation mechanics are
human-approved architecture choices, not additional Jira acceptance criteria.

## Current requirement-to-artifact status

| Requirement / source | Artifact | Current status / role |
|---|---|---|
| EPMCDMETST-52015 — Jira and user clarifications | [docs/requirements.md](./requirements.md) | Authoritative source text and clarifications; not changed by this inspection. |
| Human approvals (separate from Jira) | [docs/architecture.md](./architecture.md), [docs/design-review.md](./design-review.md), [docs/impl-plan.md](./impl-plan.md) | Retargeted architecture, review, implementation plan, implementation gate, and TASK-012 documentation update approved. Earlier new-app defaults remain historical and are not Jira text. |
| User clarifications (separate from Jira) | [docs/requirements.md](./requirements.md), [docs/architecture.md](./architecture.md), [docs/design-review.md](./design-review.md) | Six sort choices, sort retention while paging, and non-wrapping Previous/Next boundaries were clarified by the user. |
| EPMCDMETST-52015 | [docs/architecture.md](./architecture.md) | Approved retargeted design. Existing document status text is retained as historical under TASK-012; it was not edited in this documentation pass. |
| EPMCDMETST-52015 | [docs/design-review.md](./design-review.md) | Approved review; earlier pending-gate wording is retained as historical and not edited in this documentation pass. |
| EPMCDMETST-52015 | [docs/impl-plan.md](./impl-plan.md) | Approved implementation plan, including TASK-011 browser evidence and TASK-012 documentation reconciliation. Older superseded plan material remains historical. |
| EPMCDMETST-52015 | [docs/changelog.md](./changelog.md) | Preserved history plus this documentation reconciliation and reported verification evidence. |
| EPMCDMETST-52015 | External `bookstore-app/README.md`, `package.json`, `docs/changelog.md` | Product documentation and package evidence. README/changelog were updated after verification; package metadata was not changed. |
| EPMCDMETST-52015 | External `bookstore-app/src/**`, `public/**` | Existing product implementation; inspected to describe current filter, API, URL-state and catalog behavior. No source files changed in this documentation pass. |
| EPMCDMETST-52015 | External `bookstore-app/tests/**` | Latest targeted product rerun: 14 suites / 156 tests passed. Earlier 13 suites / 142 tests included a force-exited-worker report. Automated tests are not equivalent to real-browser acceptance. |
| EPMCDMETST-52015 | Root `README.md` | Corrected the stale in-tree product paths and refreshed root SDLC verification counts. |
| EPMCDMETST-52015 | `.env.example:15-16` | Existing environment example points to the external sibling; unchanged because no correction was needed for TASK-012. |
| EPMCDMETST-52015 | Chrome 159.0.8154.113 benchmark evidence | Browser verified 5/5/2 pagination, filters, sorting, reload with stale storage, Clear All, no results, and simulated dual-failure retry. A targeted rerun exercised three review fixes: empty-result page-range recovery, disabled pagination during loading/errors with Retry available, and per-category rejection of malformed legacy storage, including a simulated 503 and retry. Earlier follow-up reported a stale-response race check. Chrome is benchmark scope only, not a supported-browser policy. |

| Requirement | Source | Repository Artifact | Impact Type |
|-------------|--------|-------------------|-------------|
| EPMCDMETST-52015 | Jira | [docs/requirements.md](./requirements.md) | test-impacting |
| EPMCDMETST-52015 | Jira | [docs/architecture.md](./architecture.md) | architecture-impacting |
| EPMCDMETST-52015 | Jira | [docs/design-review.md](./design-review.md) | architecture-impacting |
| EPMCDMETST-52015 | Jira | [docs/impl-plan.md](./impl-plan.md) | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/catalog/book.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/catalog/filter-catalog.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/catalog/seed-data.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/catalog/seed-data.json` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/search/validate-filters.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/search/date-filter.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/search/query-builder.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/api/search-endpoint.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/api/start.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/api/app-server.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/web/search-filters-panel.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/web/results-view.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/web/filter-state-persistence.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/web/search-state.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/web/search-state-url.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/web/search-state-storage.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/web/search-state-reconciliation.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/src/web/browser-app.ts` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/public/index.html` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/public/styles.css` | code-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/catalog/filter-catalog.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/search/validate-filters.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/search/date-filter.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/search/query-builder.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/api/search-endpoint.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/web/search-filters-panel.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/web/results-view.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/web/filter-state-persistence.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/web/search-state-url.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/web/search-state-storage.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/web/search-state-reconciliation.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/acceptance/non-fiction-filters.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/tests/api/app-server.test.ts` | test-impacting |
| EPMCDMETST-52015 | Jira | `bookstore-app/README.md`, `bookstore-app/package.json`, `bookstore-app/docs/changelog.md` | product-documentation / package evidence |
| EPMCDMETST-52015 | Jira | `bookstore-app/public/index.html`, `bookstore-app/public/styles.css`, `bookstore-app/src/api/start.ts` | UI/server evidence |
<!-- Maintained by the Documentation Agent -->
<!-- Last synchronized: 2026-12-29 - TASK-012 documentation reconciliation after approved implementation and reported browser verification -->

## Historical Change Summary for EPMCDMETST-52015

The following earlier planning/implementation summary is retained as history. It is not a verified
statement that every described behavior is currently implemented, tested, or approved. For current
product behavior use the external product README and source; for the prior design-review record,
see [design-review.md](./design-review.md).

### Initial Implementation (Filtering + Clear All + Persistence)
- Non-Fiction search filters with Fiction parity (6 scenarios)
- Clear All Filters functionality
- Filter state persistence across page refresh

### Delta: Sorting Integration (historical summary)
- **New Scenario**: "Filtering works with sorting"
- **Modified**: `Book` model extended with `price` field
- **Modified**: `filter-catalog.ts` - added `SortOption` type and `getSortOptions()`
- **Modified**: `query-builder.ts` - added sorting logic (Filter → Sort → Paginate)
- **Modified**: `validate-filters.ts` - added sort parameter validation
- **Modified**: `seed-data.json` - added price values ($5-$50 range, includes duplicates for stable-sort testing)
- **Modified**: All affected components to support sort state in `SelectedFilters`

### Execution Order
Per approved architecture (DR-013): **Filter → Sort → Paginate**

