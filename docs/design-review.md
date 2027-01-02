# Design Review

## Review Summary

- **Story:** EPMCDMETST-52015 — Add filters to Non-Fiction book search results (parity with Fiction)
- **Artifact:** `docs/design-review.md`
- **Architecture reviewed:** `docs/architecture.md`
- **Requirements reviewed:** `docs/requirements.md`, including all 49 Jira acceptance-criteria entries and every separately labeled approved user clarification
- **Additional approved architecture clarification:** Filter/sort changes retain the current page when it remains valid; otherwise clamp to the last page, using page 1 for empty results. This clarification is tracked separately from Jira AC.
- **Product baseline validated:** `C:\AI_Learning_EPAM\Capstone-Projects\bookstore-app` at commit `d94751aa6cfe8248594780153e24d6c132c2b8fd`
- **Blocking findings:** 0
- **High findings:** 6 originally; all resolved in the verified implementation
- **Decisions needing human sign-off:** 0
- **Original outcome:** Eligible for the `DESIGN_APPROVAL` human gate; the review itself was not approval. DR-001 through DR-005 were baseline gaps, not design blockers; DR-006 was a risk.
- **Current disposition (2027-01-01):** The user approved the plan and implementation. DR-001–DR-006 are resolved in the product worktree; final independent re-review reported no remaining FAIL. The historical descriptions and recommendations below describe the baseline, not outstanding work.

## Findings

### DR-001
- **Type**: Gap
- **Severity**: High
- **Description**: The baseline filter-panel/API model is single-select, and the API accepts only scalar `format`, `language`, `publicationDate`, and `minRating` values. It cannot express multiple selected values within a category and therefore cannot implement OR within a category and AND across populated categories. This is a verified baseline implementation gap; the revised architecture addresses the approved behavior. Include and resolve this work in implementation planning before implementation/release.
- **Recommendation**: Change filter state and transport to list-valued selections, update allow-list validation for lists, and make the query builder apply OR within each populated category and AND across categories.
- **Requirement Reference**: EPMCDMETST-52015: Book Format works; Language works; approved clarification for OR within a category and AND across populated categories.
- **Disposition — Resolved:** Multi-value validation, query and panel coverage: [validation tests](../../bookstore-app/tests/search/validate-filters.test.ts), [query tests](../../bookstore-app/tests/search/query-builder.test.ts), [panel tests](../../bookstore-app/tests/web/search-filters-panel.test.ts), and [acceptance scenarios](../../bookstore-app/tests/acceptance/non-fiction-filters.test.ts). Browser smoke confirmed repeated URL parameters, OR and intersections.

### DR-002
- **Type**: Gap
- **Severity**: High
- **Description**: The baseline API defaults to 20 rather than the approved page size 5, the browser does not send `limit=5`, and no Previous/Next controls or page-navigation methods exist. The baseline therefore cannot satisfy bounded, non-wrapping pagination, preserve the selected sort across pagination, or retain/clamp the current page correctly when filters or sort change. This is a verified baseline implementation gap; the revised architecture addresses the approved behavior. Include and resolve this work in implementation planning before implementation/release.
- **Recommendation**: Set the API/browser page size to 5, add Previous/Next controls and navigation state, disable Previous on page 1 and Next on the last page, and keep sorting and filters in the paginated request. When filters or sort change on a later page, retain the current page if it exists in the updated result set; otherwise clamp to the last page, using page 1 for empty results. Prevent wrapped navigation.
- **Requirement Reference**: EPMCDMETST-52015 Maintain filters during pagination; approved clarifications for page size 5, selected sort during pagination, and boundary-disabled non-wrapping Previous/Next. Separately, approved architecture clarification (not Jira AC): retain the current page after filter/sort changes if valid; otherwise clamp to the last page, with empty results on page 1.
- **Disposition — Resolved:** [Results view tests](../../bookstore-app/tests/web/results-view.test.ts), [query tests](../../bookstore-app/tests/search/query-builder.test.ts) and [API tests](../../bookstore-app/tests/api/search-endpoint.test.ts) cover pagination. Browser smoke confirmed sort persistence, boundaries, retention and clamping.

### DR-003
- **Type**: Gap
- **Severity**: High
- **Description**: Refresh persistence is incomplete. Browser wiring attaches the local-storage adapter only during the initial category load, the code has no URL-state adapter or URL synchronization, and switching to or refreshing from a Non-Fiction selection cannot use the approved URL fallback. In addition, the browser starts on Fiction, so category and filter state are not reliably restored for the active Non-Fiction view. This is a verified baseline implementation gap; the revised architecture addresses the approved behavior. Include and resolve this work in implementation planning before implementation/release.
- **Recommendation**: Implement the category/filter/sort/page state port for both category tabs, save best-effort to local storage, and synchronize/restoring from URL query state whenever storage is unavailable. Ensure both Fiction and Non-Fiction refresh paths are covered.
- **Requirement Reference**: EPMCDMETST-52015 Filter state is preserved after page refresh; approved clarification for URL filter state as refresh fallback when storage is unavailable.
- **Disposition — Resolved:** [Persistence tests](../../bookstore-app/tests/web/filter-state-persistence.test.ts) and [browser wiring tests](../../bookstore-app/tests/web/browser-wiring.test.ts) cover local precedence and fallback; final re-review verified denied writes and the absent-adapter fix. Browser smoke confirmed refresh restoration of category, filters, sort and page.

### DR-004
- **Type**: Gap
- **Severity**: High
- **Description**: The baseline browser renders no exact no-results message. For an empty item list it only leaves the result list blank and shows a zero-result summary, so it does not satisfy the required text or a clear empty-state contract. This is a verified baseline implementation gap; the revised architecture addresses the approved behavior. Include and resolve this work in implementation planning before implementation/release.
- **Recommendation**: When a filtered query returns `items.length === 0`, render exactly `No results found` and render no unrelated catalog items.
- **Requirement Reference**: EPMCDMETST-52015 No matching books found.
- **Disposition — Resolved:** [Results view tests](../../bookstore-app/tests/web/results-view.test.ts) and [acceptance scenarios](../../bookstore-app/tests/acceptance/non-fiction-filters.test.ts) distinguish successful empty results from errors. Browser smoke confirmed exact `No results found` text and no results.

### DR-005
- **Type**: Gap
- **Severity**: High
- **Description**: The baseline date implementation uses fixed durations (30, 182, and 365 days), rather than UTC calendar-date windows. It does not implement the inclusive current UTC date as the end, the last-30-days 29-preceding-date rule, calendar subtraction with clamp to the target month's last day, or an explicit upper-bound check against future dates. This is a verified baseline implementation gap; the revised architecture addresses the approved behavior. Include and resolve this work in implementation planning before implementation/release.
- **Recommendation**: Implement UTC date-only calculation for all three windows: inclusive current UTC date as end; 30-day start = current UTC date minus 29 calendar dates; 6-month/year start = calendar subtraction from the current UTC date with invalid target days clamped to the target month's last day. Exclude future dates.
- **Requirement Reference**: EPMCDMETST-52015 Publication Date filter works; approved clarification for inclusive UTC calendar-date windows and calendar clamping.
- **Disposition — Resolved:** [Date tests](../../bookstore-app/tests/search/date-filter.test.ts) cover UTC boundaries, inclusive windows, month-end and leap-day clamping, and future dates; [query tests](../../bookstore-app/tests/search/query-builder.test.ts) exercise date filtering.

### DR-006
- **Type**: Risk
- **Severity**: High
- **Description**: The reviewed architecture's failure strategy retained previously displayed items and the baseline implementation did the same in `ResultsView.refresh()`. After a filter/sort/page change failed, stale results from an earlier query could remain visible beside an error, contrary to the requirement that active filters display only matching books and that no unrelated books be shown.
- **Recommendation**: On a filter/sort/page request failure, render an explicit error state and do not continue displaying stale catalog items from the previous filter state. On a successful zero-result response, use the exact no-results state instead.
- **Requirement Reference**: EPMCDMETST-52015 filtering, no matching books, and maintain filters during pagination.
- **Disposition — Resolved:** Architecture §7 now requires clearing stale results and showing an error. [Results view tests](../../bookstore-app/tests/web/results-view.test.ts) cover failure, recovery and stale responses; [browser wiring tests](../../bookstore-app/tests/web/browser-wiring.test.ts) cover cross-category stale responses and fallback errors. Final re-review found these prior findings resolved.

**Verification:** Independent checks reported `npx jest --runInBand` passing 11 suites / 185 tests, `npm run typecheck`, `npm run build`, `npm run build:browser`, and `git diff --check` passing. The [traceability matrix](./test-traceability.md) maps each of the 49 normalized Jira AC entries to its scenario-level acceptance test and maps approved clarifications separately; entries within a scenario share a test and are not 49 independent test cases. No external dependency audit was performed.

## Disposition of the Previous Review

- **Superseded:** DR-001 through DR-019 in the former `docs/design-review.md` were largely based on obsolete architecture sections and unsupported product-owner claims. They are removed rather than preserved as active findings.
- **Removed as already resolved:** Prior API-contract mismatch, absent response schema, data-model/persistence assumptions, test-plan gaps, and sort-definition findings are resolved or explicitly documented by the revised architecture and baseline model.
- **Removed as approved clarifications, not decisions:** Previous findings about list-valued OR/AND behavior, URL fallback, page size, pagination boundaries, exact no-results text, Clear All resetting sort, and UTC date semantics are treated as approved requirements. The separately approved architecture clarification on retaining/clamping the current page after filter/sort changes is also reflected in DR-002 and is not represented as a Jira AC. These are retained as findings only where the baseline currently violates them.
- **Removed as unsupported product-owner decisions:** The old review's claims that storage technology, sort/reset behavior, or unknown-sort handling required owner confirmation are not carried forward. Storage, in-memory catalog scope, and URL fallback are now architecture decisions/approved behavior, not unresolved ambiguities.
- **Still-valid but corrected:** Price/rating/publish-date sorting and filter execution order are implementation concerns, but the baseline has the supported sort definitions and filter→sort→paginate structure. This review does not re-create the old findings where they are now implemented or no longer require human approval.
