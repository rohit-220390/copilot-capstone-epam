# Design Review

## Current re-review — EPMCDMETST-52015

**Gate: ready to present for separate human DESIGN_APPROVAL. No concrete blocking design gap remains.**
DESIGN_APPROVAL is not itself a defect and remains pending. The revised architecture has
resolved the blocking stale-storage authority defect and now provides a reload-safe protocol
for the cases listed below. Remaining items are explicit target choices, verification work,
or unavoidable browser/ownership limitations to present at the gate.

The user has explicitly chosen page size **5** and approved the URL fallback for unavailable
storage. Those choices do not automatically approve other target-specific behavior.

Reviewed `requirements.md`, the revised `architecture.md`, and the standalone app at
`C:\AI_Learning_EPAM\Capstone-Projects\bookstore-app`, clean at
`d94751aa6cfe8248594780153e24d6c132c2b8fd`. Product source, fixture and UI were inspected
read-only. No tests, builds, browser sessions or product runtime commands were run.

### URL-versus-storage re-review

| Case | Revised architecture disposition |
|---|---|
| Stale storage and valid URL | **Resolved.** A valid complete `bs` snapshot is authoritative from startup and never replaced by `getItem` data. |
| Successful read followed by failed storage write | **Resolved.** URL authority is retained; the failed write cannot cause stale storage to replace an already valid URL. |
| Recovery after failed write | **Resolved.** Reconciliation retries from current in-memory/URL state rather than rereading stale storage. |
| Explicitly empty filters/Clear All | **Resolved.** Empty arrays and null values are complete meaningful state, and a valid URL containing them wins over stored selections. |
| Category switch | **Resolved.** The complete snapshot contains both category states; switching restores the other category only in memory and writes a complete snapshot. |
| Refresh and shared URL | **Resolved in protocol.** A valid shared URL carries active category, both categories, sort and page; storage is not consulted as an authority. An absent URL may use storage. A malformed URL uses defaults and no storage authority. |
| Malformed URL/storage | **Resolved as a design contract.** Strict URL and storage validation, corrupt-new-key defaults, independent legacy-category handling and no partial salvage are specified. |
| History write failure | **Addressed with an unavoidable limitation.** Guarded writes, read-back verification and an explicit warning are required. If a stale valid URL defeats storage, refresh cannot be guaranteed. |
| Unrelated URL state | **Addressed.** Raw unrelated query components, pathname, origin and fragment are to be preserved; unknown keys and raw fragment are not folded into the state snapshot. |
| Page size 5 | **Resolved at the choice level.** The UI sends/restores limit 5 and the existing 12-record fixture yields pages 1-3. API default/max and compatibility remain target decisions (DR-033). |

**Fixture and real-navigation evidence:** `seed-data.json` has 12 Non-Fiction records. At size
5 unfiltered pages contain 5/5/2; the **3★+ filter has 10** matches and **4★+ has 6**,
so both can exercise filtered Next/Previous without changing data. For example, with 4★+
and price-high-to-low, page 1 should contain `nf6, nf1, nf9, nf11, nf7`, page 2 `nf3`;
Previous returns to page 1 and controls disable at the ends. Each individual format or language
has at most four matches, so do not claim those individual filters demonstrate pagination.
These are fixture-derived expectations under the proposed matching and sort rules, not browser
test results. Current `browser-app.ts` starts Fiction, switches tabs without persistence,
does not pass a limit, and has no Next/Previous controls; it cannot yet perform that journey.

### Findings

#### DR-029
- **Type**: Gap
- **Severity**: Blocking
- **Description**: **Resolved in the revised architecture; retained for historical traceability.** The original precedence could restore stale storage over a newer URL after a successful read and failed storage write. Architecture §6 now makes a valid `bs` URL authoritative, does not merge or let stored active category override it, and retries reconciliation from memory/URL state rather than stale storage.
- **Recommendation**: Keep this protocol as an implementation constraint and verify actual reloads with stale storage, read-success/write-failure and recovery, including Clear All and category switches.
- **Requirement Reference**: EPMCDMETST-52015 — filter state preserved after page refresh; Clear All.

#### DR-030
- **Type**: Decision
- **Severity**: Medium
- **Description**: **The former storage-first, page-reset and history assumptions are historical/resolved, not current architecture.** The revised contract in `docs/architecture.md` §6 makes a valid complete `bs` snapshot authoritative over conflicting storage, carries the active category, both category states, explicit empty filters, sort and page in the link, restores the encoded page on refresh, and has no per-action history entry because it uses `replaceState`. An absent `bs` may fall back to storage and a malformed `bs` uses whole-snapshot defaults. Raw unrelated query components, pathname, origin and fragment are preserved. The remaining target-specific decision is whether to approve this sharing and precedence contract exactly as proposed, including valid-link versus absent-link behavior, recipient storage independence, and Back/Forward traversal through existing entries rather than individual filter actions.
- **Recommendation**: Obtain explicit target approval or revision of the proposed URL-sharing/precedence contract and history model in `docs/architecture.md` §6, especially absent/valid/malformed `bs`, Clear All, conflicting recipient storage, refresh of the encoded page, and `replaceState`/`popstate` behavior. Verify later-authorized browser journeys without changing the product or tests in this review.
- **Requirement Reference**: EPMCDMETST-52015 — refresh, Clear All, category parity and pagination; user-approved URL fallback.

#### DR-031
- **Type**: Risk
- **Severity**: High
- **Description**: **The former storage-only guard is historical; the revised architecture in `docs/architecture.md` §6 guards history access and writes as well as storage.** It proposes read-back verification, retry from current memory/URL state, a non-sensitive warning, and URL/persistence reconciliation on `popstate`. The unavoidable browser limitation remains: refresh durability is not guaranteed if history and storage are both unusable or the browser does not retain/reload the URL/storage; private browsing, storage retention, concurrent-tab or external history mutation can independently invalidate a durable sink. A guarded failed history or storage write must not crash or claim successful persistence, but even correctly implemented in-memory recovery cannot survive reload in a dual-failure case.
- **Recommendation**: For human target approval, accept or revise the warning/disclosure and supported-browser policy stated in `docs/architecture.md` §6. Require retry/retain-current-state behavior and explicit non-promise of refresh durability under dual failure; do not turn the limitation into an implementation claim. Include thrown history and storage writes, later recovery, `popstate` and reload in later verification. This is an unavoidable platform/ownership limitation rather than evidence that the revised guarded protocol is unimplemented.
- **Requirement Reference**: EPMCDMETST-52015 — refresh persistence, no matching books, category switching; user-approved URL fallback.

#### DR-032
- **Type**: Risk
- **Severity**: Medium
- **Description**: URL filters and category can expose browsing preferences through copied links, history, server/proxy logs, analytics and referrers. The architecture notes disclosure, but leaves deployment controls and ownership unspecified. Repeated untrusted URL/API values and structured error values also need bounded handling and safe rendering; allowing arbitrary raw values into logs or error output can amplify exposure.
- **Recommendation**: Obtain privacy/product review of URL sharing and disclosure; define data minimization, a suitable referrer policy and log/analytics redaction or retention controls for the actual deployment. Keep allow-list validation and text-only rendering; bound request/query sizes and repeated values, sanitize client-facing unexpected errors, and avoid logging raw untrusted state. Do not put credentials or personal data in URLs. Verify malformed and oversized inputs and safe error handling.
- **Requirement Reference**: EPMCDMETST-52015 — filter state preserved after refresh; user-approved URL fallback.

#### DR-033
- **Type**: Decision
- **Severity**: Medium
- **Description**: The revised architecture now distinguishes the UI page size from the direct API contract: the UI sends and restores limit 5, while an omitted direct API limit is proposed as 5, explicit API limits are proposed as 1–100, and a page URL with any limit other than 5 is malformed. This resolves the prior ambiguity but introduces a compatibility-breaking API change from the current default 20/clamped limits.
- **Recommendation**: Present the proposed omitted/default 5, allowed API 1–100, URL limit 5, rejection behavior and compatibility impact for explicit target approval; verify both server wrappers and browser reconstruction if approved.
- **Requirement Reference**: EPMCDMETST-52015 — pagination; user choice of page size 5.

#### DR-034
- **Type**: Gap
- **Severity**: Medium
- **Description**: The proposed verification lists real browser scenarios, but does not yet specify the decisive fixture-backed filtered, sorted navigation journey or the stale-storage/recovery and shared-link cases. Existing tests inspect presentation reconstruction, not an actual browser refresh; current UI has no navigation. Date-generated fixture values also require a controlled clock for deterministic date boundaries.
- **Recommendation**: After separate authorization, verify actual UI controls and real reloads using the existing fixture journey above, including both boundaries, active filters and sort across pages, no-results and Fiction regression. Add the DR-029–032 failure/sharing cases and both API wrappers; use a fixed clock or isolated test data for date edges. Update conflicting existing product tests only in the external app; no reseed.
- **Requirement Reference**: EPMCDMETST-52015 — all scenarios, especially refresh, sorting, no results and pagination; pagination clarifications.

#### DR-035
- **Type**: Decision
- **Severity**: High
- **Description**: Former defaults were approved for a superseded new-app proposal, not this external app. Still requiring target-specific review are multi-select formats/languages with OR within and AND across groups; Clear All preserving sort; strict rejection of invalid filters/sorts and repeated singleton parameters; API error shape/status, out-of-range behavior and limit maximum; deterministic tie order; category/sort persistence; and loading, retry and stale-result handling. These change current behavior or introduce choices beyond Jira. The six supported sort options and paging boundaries remain separately clarified; page size 5 and URL fallback are explicitly approved.
- **Recommendation**: Present each consequential target-specific behavior and compatibility effect for explicit human approval or revision; preserve the distinction between Jira criteria, user clarifications, historical defaults and the two current decisions. Do not treat the former 20/100 default or any other historical default as approved for this target.
- **Requirement Reference**: EPMCDMETST-52015 — filter, Clear All, sorting, refresh, no-results and pagination scenarios; separate user clarifications.

#### DR-036
- **Type**: Decision
- **Severity**: Medium
- **Description**: **The former page-reset-on-refresh concern is historical/resolved.** `docs/architecture.md` §6 now proposes restoring the encoded `page` and preserving the complete snapshot, including sort/category, while `docs/architecture.md` §4 still marks rolling 30-day, UTC 6-month/1-year arithmetic, inclusive boundaries, future exclusion and month-end/leap-day clamping as proposed target behavior. The date-window and restoration semantics are not Jira text and remain target-specific approval decisions: only the page restoration behavior has changed from the earlier review, not been reset.
- **Recommendation**: Obtain target-specific human approval or revision of the proposed date semantics and complete-snapshot restoration in `docs/architecture.md` §§4 and 6. For date approval, verify one request-time clock and deterministic month-end, leap-year, boundary and future-date cases. For restoration, approve or revise encoded-page and sort/category persistence rather than retaining the superseded page-1 assumption.
- **Requirement Reference**: EPMCDMETST-52015 — publication date, refresh and pagination scenarios.

#### DR-037
- **Type**: Gap
- **Severity**: Low
- **Description**: The previous review identified root documentation that can imply an in-repository product, while this design targets the standalone external app. The external README describes current limitations, not implemented proposed fixes.
- **Recommendation**: Reconcile documentation in a separately authorized documentation task; retain prior review and plan as history and update product documentation only after approved implementation and verification.
- **Requirement Reference**: EPMCDMETST-52015; user direction to reuse the existing external app.

### Gate outcome and human review

- **Blocking findings:** None. DR-029 is resolved by the revised URL-first complete-snapshot
  authority protocol. This does not constitute DESIGN_APPROVAL.
- **Approved choices:** UI page size 5 and use of URL fallback for unavailable storage.
- **Unavoidable limitations to present:** refresh is not guaranteed if neither URL nor storage
  is usable, private-browsing/retention/concurrent-tab/history mutation can invalidate durable
  state, and an intentionally valid URL remains authoritative over conflicting working storage
  under the stated precedence even after recipient navigation or reload.
- **Explicit target decisions to present:** URL sharing and precedence (DR-030),
  dual-failure support and privacy/disclosure/operational ownership (DR-031–032), API limit/
  compatibility behavior (DR-033), target-specific former defaults and compatibility (DR-035),
  and date/restoration semantics (DR-036).
- **Verification follow-ups, not blockers:** real browser and fixture journeys, stale-storage/
  recovery and shared-link reload coverage (DR-034), plus documentation reconciliation (DR-037).
- **DESIGN_APPROVAL is pending, not automatically a finding.** No planning or implementation
  is authorized by this review.

<details>
<summary>Previous external-app review (historical; superseded by the current re-review)</summary>

## Current review — EPMCDMETST-52015, external-app retarget

**DESIGN_APPROVAL: NOT READY TO PRESENT. Blocking findings remain. Stop before planning.**
This review checks the approved `docs/requirements.md`, the current proposal in
`docs/architecture.md`, its Jira acceptance criteria and separate user clarifications, the
historical human defaults, and the existing product/source/tests. The product target is confirmed
as the separate repository at `C:\AI_Learning_EPAM\Capstone-Projects\bookstore-app`, inspected
read-only at `d94751aa6cfe8248594780153e24d6c132c2b8fd`. The SDLC repository has no product
folder. No tests/build/runtime commands were run; cited tests are source inspection only.

The architecture correctly proposes reuse of the existing TypeScript/Node/vanilla-DOM application,
its catalog, API, query pipeline and test suite. It explicitly rules out an in-repository app,
recreation, reseeding, database/external services, and Tokenomics changes. Those boundaries are
confirmed and must remain unchanged. Its filter, sort, persistence, no-results, pagination and
failure-handling proposals are not yet implemented behavior.

### Evidence inspected

| Area | Observed product behavior | Evidence (relative to external product) |
|---|---|---|
| Filter options/parity | Shared Fiction/Non-Fiction option catalogs expose the required formats, languages, date windows, rating thresholds and six sort choices. Format/language selections are single-valued. | `src/catalog/filter-catalog.ts`; `src/web/search-filters-panel.ts` |
| Matching/validation | Filter-before-sort-before-page is implemented. Invalid optional filters are dropped, invalid sort defaults to relevance, and format/language use equality. | `src/search/validate-filters.ts`; `src/search/query-builder.ts` |
| Date behavior | Uses fixed 30/182/365-day lower cutoffs; no upper bound excludes future dates. | `src/search/date-filter.ts`; `tests/search/date-filter.test.ts` |
| API/pagination | Query parsing keeps only the first occurrence of a key; page defaults to 1, limit to 20 and clamps above 100; beyond-last pages return an empty slice. API errors are HTTP 400 `{error: string}`. | `src/api/search-endpoint.ts`; `src/api/app-server.ts`; `src/search/query-builder.ts` |
| Browser behavior | Clear All also clears sort. Browser has no page controls, explicit no-results UI, or retry/loading UI. Persistence is wired only on initial load; app always opens Fiction. A failed request retains old results; localStorage is accessed before adapter error handling. | `src/web/search-filters-panel.ts`; `src/web/browser-app.ts`; `src/web/results-view.ts`; `public/index.html`; `src/web/filter-state-persistence.ts` |
| Data volume | The existing seed has 12 Non-Fiction books, fewer than the proposed default page size 20. No product reseed is allowed. | `src/catalog/seed-data.json`; `docs/architecture.md` §3–4 |
| Existing test expectations | Tests assert single-select, ignored invalid values, invalid-sort fallback, limit clamping, beyond-page empty slices and Clear All resetting sort. The acceptance test explicitly calls its refresh test connected-port reconstruction, not browser-refresh certification. | `tests/search/validate-filters.test.ts`; `tests/search/query-builder.test.ts`; `tests/api/search-endpoint.test.ts`; `tests/web/search-filters-panel.test.ts`; `tests/acceptance/non-fiction-filters.test.ts` |

### Acceptance-criteria coverage

| Jira criterion / clarification | Review result |
|---|---|
| Filter availability and Fiction parity | Existing shared option catalogs/panel provide parity; browser controls exist. Preserve and test both categories. |
| Format and language filtering | Existing implementation supports one selection at a time. Architecture proposes multi-select language and format, with format semantics beyond Jira wording; resolve DR-025. |
| Publication-date filtering | Existing windows have no future-date cap and use fixed-day month/year approximations; proposed replacements need a target decision (DR-026). |
| Customer-review thresholds | Cumulative 3+ and 4+ are already implemented and tested in both categories; retain regression tests. |
| Clear All | Existing Clear All clears sort too; proposal keeps sort. Jira says all filters are removed but does not specify sort; resolve as in DR-025. |
| Refresh persistence | Presentation-level persistence exists, but actual browser wiring does not restore Non-Fiction after refresh or persist on category change; storage failure also conflicts with unconditional refresh persistence (DR-024, DR-027). |
| Filtered results with sorting | Server pipeline filters before sorting; all six clarified sort values exist. Test filters and sort retained across UI navigation after approval. |
| No matching results | API can return empty results; browser lacks an explicit no-results message. Architecture proposes the required distinct state; include browser acceptance coverage (DR-027). |
| Pagination, sort retention and boundaries | Server slices pages but browser has no navigation. Proposed page size prevents a second page for current seed data; resolve DR-023 and test disabled/non-wrapping controls. |

### Findings

#### DR-022
- **Type**: Decision
- **Severity**: Blocking
- **Description**: The retargeted architecture repeatedly and correctly marks itself as a proposal awaiting a distinct DESIGN_APPROVAL. The ten historical defaults approved for the superseded new-app design do not approve this external-app design. The target-specific behavior and compatibility changes therefore have no implementation authorization.
- **Recommendation**: Do not plan or implement. Resolve the findings below and obtain an explicit human DESIGN_APPROVAL for this architecture as revised for the external app. Keep the external-app/no-database/no-reseed/no-Tokenomics boundaries.
- **Requirement Reference**: EPMCDMETST-52015; user direction to retarget the existing product and not infer approval from the earlier new-app design.

#### DR-023
- **Type**: Gap
- **Severity**: High
- **Description**: The proposal adds Previous/Next controls but retains the historical default page size of 20 while the actual Non-Fiction catalog has only 12 records. With the current catalog and no limit control, a customer cannot reach another page, so the pagination retention and boundary behavior cannot be exercised in the running product. Reseeding is expressly out of scope.
- **Recommendation**: Resolve the user-visible pagination path without changing or reseeding product data—for example, explicitly decide on a page size below the existing Non-Fiction count—or explicitly revise the acceptance/test scope. Add a browser-level test that proves navigation, boundary disabling, retained filters and retained sort through actual UI controls.
- **Requirement Reference**: EPMCDMETST-52015 — “Maintain filters during pagination”; user clarification — Previous/Next boundaries, no wrap, sort retained while paging.

#### DR-024
- **Type**: Risk
- **Severity**: High
- **Description**: The requirement says selected filters remain after refresh, but the proposed fallback when localStorage is inaccessible only retains state in memory and explicitly cannot guarantee refresh persistence. The existing browser directly reads `window.localStorage` before the adapter can catch storage failures. Thus the stated fallback can both crash at startup and fail the unconditional refresh criterion.
- **Recommendation**: Specify supported storage assumptions and an explicit, user-visible failure policy; guard storage acquisition as well as operations. Decide whether refresh persistence is guaranteed in supported browsers or whether the acceptance criterion needs human clarification. Test denied-storage behavior and a real page reload; do not describe in-memory fallback as satisfying refresh persistence.
- **Requirement Reference**: EPMCDMETST-52015 — “Filter state is preserved after page refresh”.

#### DR-025
- **Type**: Decision
- **Severity**: High
- **Description**: Several consequential choices are proposed but not approved for this target: multi-select formats/languages and OR/AND semantics; strict rejection versus the current ignore/default behavior; Clear All preserving sort; the 20/100 page-size policy and out-of-range response; structured API error compatibility; and applying prior error/state defaults to the external product. Some were approved only for the former new-app design, and format multi-select is not expressly stated by Jira.
- **Recommendation**: Present these choices explicitly for target-specific human approval or revise the architecture to the approved Jira semantics and clarifications. Record decisions separately from Jira requirements. Do not silently treat historical defaults as requirements or approval.
- **Requirement Reference**: EPMCDMETST-52015 — format/language, Clear All, sorting, no-results and pagination scenarios; historical human defaults (not Jira text).

#### DR-026
- **Type**: Decision
- **Severity**: Medium
- **Description**: The proposed calendar-month/year date arithmetic, clamped month-end behavior, inclusive lower/upper boundaries and exclusion of future dates are more specific than Jira and current product behavior. Similarly, persisting sort/category and starting at page 1 after refresh go beyond the explicit requirement to retain selected filters. The architecture identifies these as proposals, not settled requirements.
- **Recommendation**: Obtain explicit target-specific approval for these semantics, especially month-end/leap-year behavior and sort/category persistence, or keep the scope no more specific than the approved requirements. Add deterministic boundary tests only after the policy is approved.
- **Requirement Reference**: EPMCDMETST-52015 — publication-date, refresh, sorting and pagination scenarios.

#### DR-027
- **Type**: Gap
- **Severity**: High
- **Description**: The existing acceptance tests exercise the API and reconstructed presentation objects; they do not verify the actual browser reload/category startup, localStorage acquisition failure, visible empty/error states, or real Previous/Next controls. Existing tests also encode behavior the proposal would change, including invalid-value handling, limit clamping and Clear All resetting sort. The architecture lists desired tests, but the external suite does not currently demonstrate full UI acceptance.
- **Recommendation**: Once separately authorized, revise the conflicting tests in the external product and add real browser/DOM integration coverage for every browser-facing criterion and failure path. Cover both server wrappers and Fiction regression. Do not alter tests in this SDLC repository or claim tests pass based on inspection.
- **Requirement Reference**: EPMCDMETST-52015 — all acceptance criteria, especially refresh, no-results and pagination; user clarification on pagination.

#### DR-028
- **Type**: Gap
- **Severity**: Medium
- **Description**: Repository documentation still has target-boundary drift: the root `README.md` describes an in-repository `bookstore-app/` and directs readers into it, although the product is external. The external product README also describes limitations that the proposal intends to repair, and the documentation map records product paths as external. These files were not changed under this docs/design-review-only authorization.
- **Recommendation**: In a separately authorized documentation update, reconcile the root README and documentation map with the external repository boundary; update the external product README/changelog only after approved implementation and verification. Preserve the historical plan/changelog as history rather than presenting them as current behavior. Do not edit product docs or other files in this review.
- **Requirement Reference**: EPMCDMETST-52015; user direction confirming reuse of the external app and prohibiting an in-repository app.

### Gate outcome

**Blocking findings: 1 (DR-022). High findings: DR-023, DR-024, DR-025, DR-027.**
DESIGN_APPROVAL cannot be presented as ready; the target-specific decisions and requirement gaps
need human resolution first. No planning or implementation is authorized. No changes were made to
the external product, tests, Tokenomics, or any repository file other than this review.

<details>
<summary>Prior inspection notes and superseded review outcome (historical; not current approval)</summary>

The standalone app's own README documents its refresh/category-switching, date-boundary and
browser-resilience limitations (`README.md:59-66`). Package scripts are `build`, `build:browser`,
`typecheck`, `test`, and `start` (`package.json:7-12`). No product test, build, or runtime command
was run as part of this documentation inspection.

The root `.env.example:15-16` points `APP_PROJECT_PATH` to `../bookstore-app`, which resolves to
the external sibling target. This file is outside the permitted `docs/` edit scope.

## Findings

### DR-018
- **Type**: Gap
- **Severity**: High
- **Description**: The architecture requires strict allow-list validation, array-valued format/language selections, repeated query parameters, limit rejection above 100, and HTTP 400 responses for invalid values. Several current tests explicitly preserve the superseded behavior: invalid sort values default to relevance, invalid filter values are silently dropped, limits above 100 are clamped, formats/languages are single-select, and Clear All resets sort. These stale expectations would make an implementation of the revised architecture fail or conflict with its own acceptance tests unless the tests are corrected in place.
- **Recommendation**: During implementation, update the cited unit/integration assertions in `tests/search/validate-filters.test.ts`, `tests/search/query-builder.test.ts`, `tests/api/search-endpoint.test.ts`, and `tests/web/search-filters-panel.test.ts`; add repeated-key and no-results cases. Do not retain assertions for ignored values, invalid-sort fallback, or limit clamping.
- **Requirement Reference**: EPMCDMETST-52015 — strict filtering/sorting behavior, Clear All, pagination, and API validation.

### DR-019
- **Type**: Gap
- **Severity**: Medium
- **Description**: The architecture is surgical and complete at the design level, but the current browser implementation has no pagination controls or explicit no-results/error rendering, and it retains stale items after a failed refresh while the architecture requires stale items to be cleared. It also persists/switches categories only on the initial load in the current wiring. The architecture identifies these changes, but a browser test harness is not currently visible outside the listed presentation-object tests.
- **Recommendation**: Implement the existing `public/index.html`, `browser-app.ts`, `results-view.ts`, and `search-filters-panel.ts` changes described in the architecture. Add real DOM/browser coverage for pagination boundaries, no-results, error/retry, stale-request protection, denied storage, refresh restoration, and category switching. Do not create a second app or test harness in a new repository location.
- **Requirement Reference**: EPMCDMETST-52015 — pagination, no matching books, refresh persistence, category consistency, and error handling.

### DR-020
- **Type**: Decision
- **Severity**: Low
- **Description**: The architecture explicitly chooses not to persist the transient page number across refresh and instead restores filters/sort and begins on page 1. This is a reasonable interpretation of the requirement, but page restoration is more specific behavior than the approved requirements specify.
- **Recommendation**: Accept the architecture's page-1-on-refresh default. If product owners want page restoration, return it as a separate post-approval requirement rather than changing this design silently.
- **Requirement Reference**: EPMCDMETST-52015 — filter state and sort after refresh; pagination clarification.

### DR-021
- **Type**: Risk
- **Severity**: High
- **Description**: The architecture does not introduce a database and preserves the existing JSON/TypeScript in-memory catalog, as required. The current README and external app are nevertheless written in terms of a complete feature and include known-limitations text that is now stale relative to the revised implementation contract. This can cause downstream work to treat known gaps as implemented or to confuse the external app with the SDLC repository.
- **Recommendation**: Keep the external app boundary and no-database constraint unchanged. Update product documentation only after implementation if approved; do not modify the README as part of this design-review step.
- **Requirement Reference**: EPMCDMETST-52015 — surgical enhancement, existing standalone target, no database/reseeding.

## Architecture Coverage Confirmation

The revised architecture covers the approved target and all highlighted semantics:

- Uses the existing standalone repository and its existing catalog/server/UI/test structure; no recreation or reseeding.
- Defines format/language as multi-select arrays with OR within a group and AND across groups.
- Defines strict format, language, date-window, rating, sort, category, page, and limit validation.
- Defines rolling UTC 30-day, calendar 6-month, and calendar 1-year date semantics with future-date exclusion.
- Defines exactly the six approved sort values, catalog-order relevance, and deterministic ties.
- Defines Clear All as removing filters, resetting page to 1, and preserving sort.
- Defines per-category refresh persistence, complete-state validation, and in-memory fallback if storage fails.
- Defines pagination with page/limit defaults and limits, no wrapping, and disabled boundaries.
- Defines HTTP 200 empty results for valid no-match requests and HTTP 400 for invalid/out-of-range requests.
- Defines distinct no-results, error/retry, loading, stale-response, and in-flight rendering states.
- Preserves the existing in-memory catalog and explicitly retains no database or external service integration.

## Remaining Blocking Findings

None at the architecture level.

## Outcome

- **Blocking findings**: 0
- **High findings**: DR-018, DR-021
- **Medium findings**: DR-019
- **Low findings**: DR-020

**Historical outcome superseded; not a DESIGN_APPROVAL for the existing-app retargeting.** The explicit approvals covered defaults for the earlier new-app proposal, before the external target was discovered. The revised architecture for the existing app still requires its own distinct explicit DESIGN_APPROVAL. DR-018, DR-019, and this historical review outcome are retained as historical text, not as current authorization to plan or implement.

</details>

</details>
