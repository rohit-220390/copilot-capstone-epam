# Documentation Map

Mapping between source requirements and repository artifacts.

For EPMCDMETST-52015, the Jira snapshot and separately approved user clarifications are recorded in [requirements](./requirements.md). Product artifacts are in the **separate sibling repository** [`../../bookstore-app/`](../../bookstore-app/) relative to this `docs/` directory (`../bookstore-app/` relative to the SDLC repository root), not in a nested SDLC checkout.

| Requirement | Source | Repository Artifact | Impact Type |
|-------------|--------|-------------------|-------------|
| EPMCDMETST-52015 | Jira | [docs/requirements.md](./requirements.md) | test-impacting |
| EPMCDMETST-52015 | Jira | [docs/architecture.md](./architecture.md) | architecture-impacting |
| EPMCDMETST-52015 | Jira | [docs/design-review.md](./design-review.md) | architecture-impacting |
| EPMCDMETST-52015 | Jira | [docs/impl-plan.md](./impl-plan.md) | code-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [documentation map](./documentation-map.md) | documentation-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [SDLC changelog](./changelog.md) | documentation-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [test traceability](./test-traceability.md) | test-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [product README](../../bookstore-app/README.md) | documentation-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [product changelog](../../bookstore-app/docs/changelog.md) | documentation-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [catalog model](../../bookstore-app/src/catalog/book.ts), [options](../../bookstore-app/src/catalog/filter-catalog.ts), [seed loader](../../bookstore-app/src/catalog/seed-data.ts), [seed data](../../bookstore-app/src/catalog/seed-data.json) | code-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [validation](../../bookstore-app/src/search/validate-filters.ts), [dates](../../bookstore-app/src/search/date-filter.ts), [query builder](../../bookstore-app/src/search/query-builder.ts) | code-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [search endpoint](../../bookstore-app/src/api/search-endpoint.ts), [app server](../../bookstore-app/src/api/app-server.ts), [server start](../../bookstore-app/src/api/start.ts) | code-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [filter panel](../../bookstore-app/src/web/search-filters-panel.ts), [results view](../../bookstore-app/src/web/results-view.ts), [persistence](../../bookstore-app/src/web/filter-state-persistence.ts), [browser wiring](../../bookstore-app/src/web/browser-app.ts) | code-impacting |
| EPMCDMETST-52015 | Jira | [public HTML](../../bookstore-app/public/index.html), [styles](../../bookstore-app/public/styles.css) | code-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [catalog tests](../../bookstore-app/tests/catalog/filter-catalog.test.ts), [validation tests](../../bookstore-app/tests/search/validate-filters.test.ts), [date tests](../../bookstore-app/tests/search/date-filter.test.ts), [query tests](../../bookstore-app/tests/search/query-builder.test.ts) | test-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [endpoint tests](../../bookstore-app/tests/api/search-endpoint.test.ts), [server tests](../../bookstore-app/tests/api/app-server.test.ts) | test-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [panel tests](../../bookstore-app/tests/web/search-filters-panel.test.ts), [results tests](../../bookstore-app/tests/web/results-view.test.ts), [persistence tests](../../bookstore-app/tests/web/filter-state-persistence.test.ts), [browser wiring tests](../../bookstore-app/tests/web/browser-wiring.test.ts) | test-impacting |
| EPMCDMETST-52015 | Jira + user clarifications | [scenario-level acceptance tests](../../bookstore-app/tests/acceptance/non-fiction-filters.test.ts) | test-impacting |
<!-- Maintained by the Documentation Agent -->
<!-- Last synchronized: 2026-08-25 - Added sorting support (price field, sort options catalog, sort query builder logic) per "Scenario: Filtering works with sorting" -->
<!-- Synchronized: 2027-01-01 - TASK-008 external repository paths and verified implementation -->

## Change Summary for EPMCDMETST-52015

### Initial Implementation (Filtering + Clear All + Persistence)
- Non-Fiction search filters with Fiction parity (6 scenarios)
- Clear All Filters functionality
- Filter state persistence across page refresh

### Historical Delta: Sorting Integration
- **New Scenario**: "Filtering works with sorting"
- **Modified**: `Book` model extended with `price` field
- **Modified**: `filter-catalog.ts` - added `SortOption` type and `getSortOptions()`
- **Modified**: `query-builder.ts` - added sorting logic (Filter → Sort → Paginate)
- **Modified**: `validate-filters.ts` - added sort parameter validation
- **Modified**: `seed-data.json` - added price values ($5-$50 range, includes duplicates for stable-sort testing)
- **Modified**: All affected components to support sort state in `SelectedFilters`

### Execution Order
Historical reference DR-013; the current [architecture](./architecture.md) specifies **Filter → Sort → Paginate**.

### Verified implementation synchronization (2027-01-01)
- The separate product worktree implements the approved multi-select, date, state, pagination and error-handling behavior; see the [design review](./design-review.md) for DR-001–DR-006 dispositions.
- The test traceability artifact maps each of the 49 normalized Jira AC entries to scenario-level acceptance tests and maps approved clarifications separately; entries in a scenario share tests.

