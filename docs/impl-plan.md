# Implementation Plan — EPMCDMETST-52015 (Existing-App Retarget)

> **CURRENT STATUS — APPROVED AND AUTHORIZED FOR PRODUCTION IMPLEMENTATION.** For Jira
> `EPMCDMETST-52015`, the human explicitly approved the retargeted design, then approved this
> plan at the **PLAN_APPROVAL** gate, and separately approved production implementation at the
> **IMPLEMENTATION** gate. The human has also explicitly approved recording these decisions.
> **TASK-008 and all remaining tasks in this approved current plan are authorized for
> implementation**, subject only to their dependency order and unresolved release dependencies
> where stated. This is a status correction only; this plan does not itself grant permission to
> alter task scope or the clearly superseded historical plan.

## Purpose, Boundary, and Approved Baseline

Implement Jira `EPMCDMETST-52015` by reusing the external product's TypeScript/Node HTTP server,
vanilla-DOM UI, catalog, search pipeline, and tests. Product code/tests and product
documentation changes described below belong **only** to
`C:\AI_Learning_EPAM\Capstone-Projects\bookstore-app`. This repository is the SDLC documentation
home; do not create an in-repository app or modify any app source/tests here.

Preserve the existing seed catalog and its order, 12 Non-Fiction/11 Fiction records, numeric
decimal USD `price` values, default server port/`PORT` support, package scripts/dependencies,
static-path protections, and UI conventions. Do not reseed, replace the app, add a database or
external service, or alter Tokenomics, telemetry, models/orchestration, or customization.
Changes to pre-existing product tests are expected only where they encode behavior superseded
by the approved design; preserve unrelated tests and user changes.

The approved target contract is architecture §§3–9 and the latest design-review re-review:

- identical filter options on Fiction and Non-Fiction; multi-select format/language (OR within
  each; AND across filter groups); date and rating single-select; cumulative rating thresholds;
- exactly `price-high-to-low`, `price-low-to-high`, `rating-high-to-low`,
  `publication-date-newest`, `publication-date-oldest`, `relevance`; stable catalog order for
  ties and relevance; filter, sort, then paginate;
- UI/API omitted page limit defaults to 5; UI always uses 5; direct API accepts 1–100;
  page URLs require limit 5; nonempty out-of-range pages are a structured 400; empty page 1 is
  a valid 200; controls do not wrap and disable at boundaries;
- strict validation, repeated query keys for multi-select, bounded input and structured errors;
- complete version-1 `bs` URL snapshots first, localStorage as fallback/reconciliation according
  to the URL-absent/valid/malformed authority rules, guarded writes/read-back, legacy migration,
  warnings, retry, safe `popstate` restoration, and no claim of durability under dual failure;
- distinct loading, no-results, request-error/retry states and stale-request suppression.

These details are approved **architecture choices**, not verbatim Jira requirements unless
explicitly identified below. Preserve decimal USD prices; the superseded plan's integer cents,
24 synthetic books/category, and new-app assumptions are not requirements and must not return.

## Requirement Traceability and Source Distinction

The Jira identifiers below are concise labels for Jira acceptance criteria in
`docs/requirements.md`; Jira itself supplies only `EPMCDMETST-52015`, not these shorthand IDs.
“Human clarification” and “approved architecture choice” entries are separate from Jira text.

| Reference used below | Source and scope |
|---|---|
| `JIRA-AVAIL` | EPMCDMETST-52015: filter availability on Non-Fiction results. |
| `JIRA-FORMAT`, `JIRA-LANGUAGE`, `JIRA-DATE`, `JIRA-RATING` | EPMCDMETST-52015: each filter group narrows Non-Fiction results as specified. |
| `JIRA-PARITY` | EPMCDMETST-52015: category filter categories/options consistent across Fiction and Non-Fiction. |
| `JIRA-CLEAR` | EPMCDMETST-52015: Clear All removes filters and shows the unfiltered category results. |
| `JIRA-REFRESH` | EPMCDMETST-52015: selected filters remain applied after refresh. |
| `JIRA-SORT` | EPMCDMETST-52015: sorting applies to filtered results without removing filters. |
| `JIRA-EMPTY` | EPMCDMETST-52015: appropriate no-results message, no unrelated books. |
| `JIRA-PAGE` | EPMCDMETST-52015: filters remain active when navigating result pages. |
| `HUMAN-SORT` | Separate user clarification: exactly six sort values listed above. |
| `HUMAN-PAGE` | Separate user clarification: selected sort survives paging; Previous disabled on page 1, Next on last page; no wrap. |
| `ARCH-FILTER`, `ARCH-DATE`, `ARCH-API`, `ARCH-STATE`, `ARCH-FAILURE`, `ARCH-PRIVACY` | Human-approved retargeted architecture choices, §§4–6 and 8–9. These refine Jira and must not be relabeled as Jira requirements. |
| `REVIEW-DR-029–037` | Verification, privacy/operational, browser evidence, and documentation follow-ups in the approved design review; not additional Jira criteria. |

## Ordered Tasks

All paths under “Expected files” are relative to the external standalone repository unless
explicitly marked **SDLC repository**. The human/operational dependencies are listed separately
from task-ID dependencies. Every task requires preserving unrelated working-tree/user changes.

### TASK-001 — Extend shared selection model and controls for filter semantics

- **Dependencies**: None
- **Requirement Reference**: `EPMCDMETST-52015`; `JIRA-AVAIL`; `JIRA-FORMAT`;
  `JIRA-LANGUAGE`; `JIRA-RATING`; `JIRA-PARITY`; `JIRA-CLEAR`; `JIRA-SORT`;
  `HUMAN-SORT`; `ARCH-FILTER`
- **Expected files**:
  - External: `src/web/search-filters-panel.ts`
  - External tests: `tests/web/search-filters-panel.test.ts`,
    `tests/catalog/filter-catalog.test.ts`
- **Work**: Evolve `SelectedFilters` to arrays for format/language and retain the existing
  shared option catalog and six sort values. Implement toggle/multi-selection, single selection
  for date/rating, sort selection, and Clear All that removes only filter selections while
  preserving sort. Keep shared category-independent UI conventions and existing option values.
- **Focused happy/edge tests**: select multiple formats/languages and toggle one off; verify
  independent groups, date/rating replacement, Clear All on empty and populated state preserving
  sort; Fiction/Non-Fiction option parity and exact six sort options.
- **Acceptance Criteria**:
  1. Format and language selections are arrays and support multiple simultaneously.
  2. Date and rating each remain single selections; rating thresholds are cumulative in search
     behavior (tested in TASK-004).
  3. Clear All empties only format/language/date/rating, keeps sort, and emits one coherent state
     change; category options and sort options remain identical.
  4. Existing panel API consumers/tests are migrated without changing the vanilla-DOM approach.
- **Complexity**: Medium
- **External or Human Decisions**: None beyond approved `ARCH-FILTER`; do not re-open the
  superseded integer-cents/new-app assumptions.

### TASK-002 — Apply approved date-window boundaries

- **Dependencies**: None
- **Requirement Reference**: `EPMCDMETST-52015`; `JIRA-DATE`; `ARCH-DATE`
- **Expected files**:
  - External: `src/search/date-filter.ts`
  - External tests: `tests/search/date-filter.test.ts`
- **Work**: Replace fixed 182/365-day cutoffs with one request-time UTC instant, rolling 30
  days and UTC calendar subtraction for 6 months/1 year, inclusive lower/upper boundaries, and
  future-date exclusion. Clamp month/year subtraction to the final day of the target UTC month.
- **Focused happy/edge tests**: fixed-clock dates exactly at and just outside both boundaries;
  leap-day/year, month-end clamp, UTC time preservation, future date, and all three windows.
- **Acceptance Criteria**:
  1. One supplied/request-time `now` is used consistently per search.
  2. Last 30 days is a rolling 30×24-hour interval; 6 months and 1 year use UTC calendar
     subtraction with the approved clamp rule.
  3. Both endpoints are inclusive and future-dated records never match.
  4. Tests are deterministic and do not alter relative-date seed data.
- **Complexity**: Medium
- **External or Human Decisions**: None; date semantics are approved in `ARCH-DATE`.

### TASK-003 — Enforce strict search and pagination validation

- **Dependencies**: TASK-001
- **Requirement Reference**: `EPMCDMETST-52015`; `JIRA-FORMAT`; `JIRA-LANGUAGE`;
  `HUMAN-SORT`; `ARCH-API`
- **Expected files**:
  - External: `src/search/validate-filters.ts`, `src/search/query-builder.ts` (pagination
    parsing/types only)
  - External tests: `tests/search/validate-filters.test.ts`,
    `tests/search/query-builder.test.ts`
- **Work**: Validate every supplied category/filter/sort/page/limit against shared allow-lists;
  represent repeated format/language values; reject malformed/unsupported values instead of
  silently dropping them or falling back to relevance. Page defaults to 1; limit defaults to 5
  and direct API limits must be integer 1–100. Reject invalid values rather than clamping.
- **Focused happy/edge tests**: every allowed value and omitted defaults; repeated valid values;
  invalid category, format, language, date, rating, sort, zero/negative/fractional/unsafe page,
  zero/fractional/over-100 limit; duplicate/excess values and malformed number forms.
- **Acceptance Criteria**:
  1. All six exact sorts validate; unknown sort does not become relevance.
  2. Multi-select values are allow-listed, distinct, and capped at four per group; singleton
     fields reject repeated values at the HTTP boundary (TASK-005).
  3. Invalid inputs fail with typed/field-specific validation outcomes and never silently
     broaden the result set.
  4. API limit defaults to 5 and only explicit integer 1–100 is accepted.
- **Complexity**: High
- **External or Human Decisions**: None; strictness and ranges are approved `ARCH-API`.

### TASK-004 — Implement matching, stable sorting, and five-item pagination

- **Dependencies**: TASK-001, TASK-002, TASK-003
- **Requirement Reference**: `EPMCDMETST-52015`; `JIRA-FORMAT`; `JIRA-LANGUAGE`;
  `JIRA-DATE`; `JIRA-RATING`; `JIRA-SORT`; `JIRA-EMPTY`; `JIRA-PAGE`;
  `HUMAN-SORT`; `HUMAN-PAGE`; `ARCH-FILTER`; `ARCH-DATE`
- **Expected files**:
  - External: `src/search/query-builder.ts`
  - External tests: `tests/search/query-builder.test.ts`
- **Work**: Reuse category-isolated existing catalog data; apply OR within format/language arrays
  and AND across format/language/date/rating; retain cumulative rating; sort after filtering and
  before page slicing. Preserve catalog order for relevance and equal-key ties; sort numeric
  decimal USD prices directly. Return a valid empty result rather than substitute other books.
- **Focused happy/edge tests**: each filter alone; multi-value OR and cross-group AND; cumulative
  3+/4+; all six sort orders and equal-key ties; default 5-item first/last/empty pages;
  page boundaries, stable catalog order, no mutation, and combinations whose filter, sort, and
  page produce expected identities.
- **Acceptance Criteria**:
  1. Search order is category/filter → stable sort → pagination.
  2. Relevance and equal sort keys preserve the original seed order; price comparison uses the
     existing numeric USD amount, with no cents conversion.
  3. Result totals count all matches before slicing; an empty match set has `items: []`, `total: 0`.
  4. Existing catalog and ordering remain unchanged; no database or replacement fixtures.
- **Complexity**: High
- **External or Human Decisions**: None; these are approved architecture semantics.

### TASK-005 — Align both HTTP server paths with the approved API contract

- **Dependencies**: TASK-003, TASK-004
- **Requirement Reference**: `EPMCDMETST-52015`; `JIRA-FORMAT`; `JIRA-LANGUAGE`;
  `JIRA-DATE`; `JIRA-RATING`; `JIRA-SORT`; `JIRA-EMPTY`; `JIRA-PAGE`;
  `HUMAN-SORT`; `HUMAN-PAGE`; `ARCH-API`; `ARCH-PRIVACY`
- **Expected files**:
  - External: `src/api/search-endpoint.ts`, `src/api/app-server.ts`
  - External tests: `tests/api/search-endpoint.test.ts`, `tests/api/app-server.test.ts`
- **Work**: Parse all repeated format/language keys consistently in both `createSearchServer`
  and `createAppServer`; reject duplicate singleton keys and unsupported/repeated/oversized
  values. Bound the total query to 8 KiB, validate before expensive work, and share the same
  parsed contract and handler. Return existing success fields; structured 400 errors for invalid
  input and non-400 structured server failures for unexpected errors. Reject a nonempty
  out-of-range page with `PAGE_OUT_OF_RANGE`; empty results on page 1 remain 200. Do not log
  raw query/snapshot values or expose them in error text.
- **Focused happy/edge tests**: repeated multi-values via both wrappers; one-value backward
  compatibility; invalid and duplicate singleton/multi keys; encoded aliases; 8 KiB boundary
  and over-limit; exact response/status shapes; empty and out-of-range pages; unexpected error
  sanitization; both wrappers produce identical results.
- **Acceptance Criteria**:
  1. Both server wrappers use repeated keys and identical parsing/validation behavior.
  2. API defaults, allow-lists, 1–100 limit, error structure/status, empty results, and range
     rules match the approved architecture.
  3. Excess query input is rejected before search processing; raw untrusted values are not
     logged/reflected.
  4. Existing route, same-origin server/static serving, default port and `PORT` override remain.
- **Complexity**: High
- **External or Human Decisions**: None for implementation. Before deployment, the privacy/
  operations owners in TASK-012 must confirm query logging, referrer-policy coverage, and
  retention controls; do not claim infrastructure controls not present in this app.

### TASK-006 — Add strict complete-snapshot and URL codec

- **Dependencies**: TASK-001
- **Requirement Reference**: `EPMCDMETST-52015`; `JIRA-REFRESH`; `JIRA-CLEAR`;
  `JIRA-PARITY`; `HUMAN-PAGE`; `ARCH-STATE`
- **Expected files**:
  - External: new `src/web/search-state.ts` (or equivalent focused module),
    new `src/web/search-state-url.ts`
  - External tests: new `tests/web/search-state.test.ts`,
    new `tests/web/search-state-url.test.ts`
- **Work**: Define and validate the full version-1 snapshot `{version, active, categories, page,
  limit}` with both category states, explicit empty arrays/nulls and explicit sort. Implement
  strict parsing of exactly one decoded `bs` key, UTF-8/percent validation before forgiving URL
  APIs, 2 KiB encoded snapshot bound, safe integer/page/allow-list/object shape checks, and
  canonical serialization. Replace only `bs` while preserving raw unrelated query components,
  duplicates/order, pathname, origin, and fragment.
- **Focused happy/edge tests**: canonical round-trip; URL-encoded valid URL; absent/valid/
  malformed classification; duplicate or alternately encoded `bs`; malformed percent, UTF-8,
  JSON, missing/extra fields, unsupported version/value, repeated/excess selections, invalid
  page/limit, 2 KiB boundary; preserve duplicate/unusual unrelated raw parameters and fragment.
- **Acceptance Criteria**:
  1. A complete snapshot includes both categories, category, sort, page, and limit=5; no result,
     book ID, error, personal data or credentials are encoded.
  2. Invalid snapshots are rejected as a whole, never partially normalized/salvaged.
  3. Canonical encoding is deterministic and replaces only `bs`; unrelated URL parts survive
     byte-for-byte and in order.
  4. URL parsing strictly distinguishes absent, valid and malformed; malformed URL is never
     sent to the API.
- **Complexity**: High
- **External or Human Decisions**: None; valid/absent/malformed authority and shared-link
  semantics are approved `ARCH-STATE`.

### TASK-007 — Implement URL-first persistence, safe storage, and legacy migration

- **Dependencies**: TASK-006
- **Requirement Reference**: `EPMCDMETST-52015`; `JIRA-REFRESH`; `JIRA-CLEAR`;
  `JIRA-PARITY`; `ARCH-STATE`; `REVIEW-DR-029`; `REVIEW-DR-031`
- **Expected files**:
  - External: `src/web/filter-state-persistence.ts`; new `src/web/search-state-storage.ts`
    (or equivalent)
  - External tests: `tests/web/filter-state-persistence.test.ts` and new snapshot-storage tests
- **Work**: Use guarded acquisition/access for `window.localStorage` and persist one validated
  snapshot under `bookstore-app:search-state:v1`. A valid URL is authoritative and storage may
  only be synchronized from it; consult complete versioned storage only when URL state is absent.
  On absent URL, fall back to the two legacy category keys independently, validate each legacy
  entry as a whole, default active category/page to Fiction/1, and migrate without deleting old
  keys. A corrupt new snapshot uses defaults, not mixed legacy fields; malformed URL uses
  defaults without storage authority or startup writes.
- **Focused happy/edge tests**: valid URL conflicting with storage, intentional empty state,
  storage missing/corrupt/throws, getter acquisition throw, successful read then failed write,
  successful write/read-back, later recovery, independent valid/corrupt legacy categories,
  corrupt versioned data, no legacy deletion, and no partial state.
- **Acceptance Criteria**:
  1. URL-valid > storage precedence is preserved even on conflicting/stale storage, failed
     writes, reload and later recovery.
  2. Storage is consulted only for absent `bs`; malformed `bs` yields whole defaults and does
     not read/write storage at startup.
  3. Whole snapshots are validated before read/use/write; failures do not crash the application.
  4. Legacy migration follows the specified category defaults and preserves old keys.
- **Complexity**: High
- **External or Human Decisions**: No new design decision. Deployment still needs approved
  privacy/referrer/logging ownership and explicit supported-browser scope (TASK-012).

### TASK-008 — Coordinate URL/history/state transitions and durability warnings

- **Dependencies**: TASK-005, TASK-006, TASK-007
- **Requirement Reference**: `EPMCDMETST-52015`; `JIRA-REFRESH`; `JIRA-CLEAR`;
  `JIRA-PARITY`; `JIRA-SORT`; `JIRA-PAGE`; `HUMAN-PAGE`; `ARCH-STATE`;
  `ARCH-FAILURE`; `REVIEW-DR-029–032`
- **Expected files**:
  - External: `src/web/browser-app.ts`, new state coordinator/module under `src/web/`
  - External tests: new coordinator/browser-state tests under `tests/web/`
- **Work**: Establish authoritative startup state before the first search. For each action,
  update complete in-memory state, set page=1 on filter/sort/Clear All/category changes, preserve
  both category states, replace `bs` with guarded `history.replaceState`, then write storage
  regardless of URL-write outcome and search current memory. Verify actual URL by rereading/
  classifying; distinguish matching URL, matching read-back storage, and no durable source.
  Keep selections/results in memory and show non-sensitive warning/retry if state may not survive
  reload. Retry from memory, never stale storage. On `popstate`, invalidate old requests and
  reclassify the actual URL; never overwrite navigation from old memory. Keep the valid-URL,
  absent-URL and malformed-URL precedence rules.
- **Focused happy/edge tests**: initial valid/absent/malformed URL; URL wins over stale storage;
  history unavailable/throws/stale read-back; storage unavailable/throws/recovery; both sinks
  fail and warning/retry; category switch and Clear All with older conflicting stored state;
  `popstate` valid/absent/malformed; preserve unrelated query and fragment; filter/sort/page
  transitions and stale response invalidation.
- **Acceptance Criteria**:
  1. State changes never navigate or discard unrelated URL parts; each snapshot remains complete.
  2. URL-first authority and retry-from-memory apply through startup, actions, recovery, refresh,
     and `popstate`.
  3. A warning is shown unless the current URL matches the entire state or absent-URL storage
     can be read back identically; it is separate from no-results/search errors.
  4. No durability guarantee is claimed for dual failure, browser retention/privacy mode,
     concurrent tabs, or external history/storage mutation.
- **Complexity**: High
- **External or Human Decisions**: Before deployment, a human must confirm supported browsers,
  privacy/disclosure, referrer policy and server/proxy/analytics query-log owners/retention.
  The architecture explicitly does not promise refresh durability when both sources fail.

### TASK-009 — Complete the browser UI for multi-filter, results, and pagination states

- **Dependencies**: TASK-001, TASK-004, TASK-005, TASK-008
- **Requirement Reference**: `EPMCDMETST-52015`; `JIRA-AVAIL`; `JIRA-FORMAT`;
  `JIRA-LANGUAGE`; `JIRA-DATE`; `JIRA-RATING`; `JIRA-PARITY`; `JIRA-CLEAR`;
  `JIRA-SORT`; `JIRA-EMPTY`; `JIRA-PAGE`; `HUMAN-SORT`; `HUMAN-PAGE`;
  `ARCH-FAILURE`
- **Expected files**:
  - External: `src/web/browser-app.ts`, `src/web/results-view.ts`,
    `src/web/search-filters-panel.ts`, `public/index.html`, `public/styles.css`
  - External tests: `tests/web/search-filters-panel.test.ts`,
    `tests/web/results-view.test.ts`, plus focused DOM/wiring tests as supported by existing
    project conventions
- **Work**: Wire the existing tabs and common filters to full category state; render selected
  multi-values and human-friendly labels without changing API values. Send all repeated values
  and explicit `limit=5`. Add Previous/Next controls and page display; reset page on filter/sort/
  category changes, preserve state on paging; disable boundaries and no wrap. Render explicit
  loading, empty, request/API error and retry states; clear/hide stale results immediately, and
  ignore obsolete response success/failure across categories. Render user-facing text safely via
  DOM APIs/text content.
- **Focused happy/edge tests**: each filter group and multi-toggle rendering, exact six sorts,
  category parity, sort+filter request payload, page transitions and disabled boundaries, empty
  result, malformed error body/network failure/retry, request race/category switch, text-only
  error/catalog rendering, and page-1 reset on a filter/sort change.
- **Acceptance Criteria**:
  1. Existing UI conventions remain; both tabs expose the same four groups/options and sorts.
  2. UI sends page size 5 and controls retain all selected filters/sort; paging does not wrap.
  3. Only current successful results display; empty is explicitly “No results found”; errors do
     not masquerade as no matches and do not show unrelated/stale books.
  4. Rendered user/catalog/error values are text, not HTML interpolation.
- **Complexity**: High
- **External or Human Decisions**: None for approved UI behavior. Avoid new runtime or browser
  test dependencies unless separately approved.

### TASK-010 — Update existing regression/acceptance coverage for the approved contract

- **Dependencies**: TASK-001, TASK-002, TASK-003, TASK-004, TASK-005, TASK-006,
  TASK-007, TASK-008, TASK-009
- **Requirement Reference**: `EPMCDMETST-52015` (all Jira scenarios); `HUMAN-SORT`;
  `HUMAN-PAGE`; `ARCH-FILTER`; `ARCH-DATE`; `ARCH-API`; `ARCH-STATE`;
  `ARCH-FAILURE`; `REVIEW-DR-034`
- **Expected files**:
  - External: existing tests under `tests/catalog/`, `tests/search/`, `tests/api/`,
    `tests/web/`, `tests/acceptance/non-fiction-filters.test.ts`; add focused tests only at
    those existing layers or adjacent existing conventions.
- **Work**: Update stale assertions for single-select, ignored invalid filters, invalid-sort
  fallback, limit clamping, prior Clear All reset-sort, and previous-results-on-error behavior.
  Extend scenario coverage without altering fixtures or weakening unrelated tests. Cover both
  API wrappers and end-to-end search/view composition; automated presentation reconstruction
  must be labeled accurately, not represented as browser-refresh proof.
- **Focused happy/edge tests**: each Jira scenario on Non-Fiction; Fiction regression; filtered
  sorting and page retention; no-results; boundary navigation; refresh state codec and authority
  cases; validation and failure edges from prior tasks; use a fixed clock for date boundaries.
- **Acceptance Criteria**:
  1. Existing test suite expectations agree with the approved behavior; no stale old-contract
     assertions remain as the sole test of a changed contract.
  2. Tests cover all Jira acceptance scenarios and separate clarified/architectural behaviors,
     identified by source rather than attributing human choices to Jira.
  3. Existing 12-record Non-Fiction seed remains unchanged and test cases exercise multiple
     pages without reseeding.
  4. Automated tests are necessary but not represented as real-browser reload evidence.
- **Complexity**: High
- **External or Human Decisions**: Human must supply an actual supported browser/runtime for
  TASK-011; no third-party external service, credentials, or new database is needed.

### TASK-011 — Capture real browser and reload evidence

- **Dependencies**: TASK-010
- **Requirement Reference**: `EPMCDMETST-52015`; `JIRA-REFRESH`; `JIRA-CLEAR`;
  `JIRA-SORT`; `JIRA-EMPTY`; `JIRA-PAGE`; `HUMAN-PAGE`; `ARCH-STATE`;
  `REVIEW-DR-029–034`
- **Expected files**:
  - External: no source changes required; test evidence may be recorded in the authorized
    implementation/verification record. Do not check in browser profiles, storage secrets, or
    sensitive screenshots.
- **Work**: Run the real standalone application and verify in an actual agreed browser, not only
  Jest/presentation reconstruction. Capture the browser/version, application commit, viewport,
  URL/state and observed result identities, plus sanitized screenshots or equivalent reviewable
  artifacts. Exercise reload/navigation and failure handling with controlled test state; do not
  alter the seed catalog to manufacture expected outcomes.
- **Required evidence journeys**:
  1. At `limit=5`, Non-Fiction default pages contain 5/5/2, Next/Previous navigate adjacent
     pages, are disabled at first/last page, and never wrap.
  2. Apply 3★+ (10 matches), then verify filters and sort survive pages; with 4★+ and
     `price-high-to-low`, fixture-derived IDs should be page 1
     `nf6,nf1,nf9,nf11,nf7`, page 2 `nf3`; Previous restores page 1. This is fixture-derived
     oracle evidence, not a claim that the browser was previously tested.
  3. Apply a combination yielding no matches; show explicit no-results and no unrelated books;
     separately force request failure and verify error/retry is not shown as empty.
  4. Verify URL snapshot refresh with Non-Fiction active, multiple filters, sort and non-first
     page; conflicting/stale localStorage must not override valid URL. Also verify absent and
     malformed URL cases, Clear All, category switch, duplicate/unrelated query preservation,
     and `popstate`.
  5. Exercise denied/throwing history and storage, successful recovery, stale URL defeating
     storage, dual failure warning, and retry; confirm the UI does not claim reload durability
     when neither source can restore the current state.
  6. Verify Fiction filter regression and all filter groups/options in both categories.
- **Acceptance Criteria**:
  1. Evidence is from an actual browser loading the app served by the existing external app
     server, includes at least one actual page reload and the full URL-first stale-storage case.
  2. Results, visible controls and relevant `bs` URL/storage state agree before and after reload;
     record failures and deviations without rewriting evidence.
  3. Evidence distinguishes browser observation from unit/integration tests and contains no
     credentials, personal data or raw operational logs.
  4. Human-approved supported-browser scope is recorded; if unavailable, this task remains
     incomplete and must not be marked passed.
- **Complexity**: High
- **External or Human Decisions**: Requires human-provided access to a supported real browser
  and explicit agreement on supported-browser scope. Privacy/operations sign-off remains a
  deployment dependency; no external API credentials are required.

### TASK-012 — Reconcile implementation documentation after verified delivery

- **Dependencies**: TASK-011
- **Requirement Reference**: `EPMCDMETST-52015`; `REVIEW-DR-032`; `REVIEW-DR-037`;
  approved architecture §§6, 8–9
- **Expected files**:
  - External: `README.md`, `docs/changelog.md`
  - SDLC repository (included in the approved implementation scope):
    root `README.md`, `docs/documentation-map.md`
- **Work**: After code and browser evidence, update product README/changelog for actual delivered
  behavior, operation, URL visibility/privacy, error/no-results handling and residual limitations.
  Correct stale root README/documentation-map statements that imply an in-repository
  `bookstore-app/` under the approved SDLC documentation scope. Preserve
  historical statements with clear historical status; do not claim acceptance or privacy/
  infrastructure controls beyond evidence. Do not edit `requirements.md`, `architecture.md`,
  `design-review.md`, Tokenomics docs, or historical change records without separate scope
  authorization.
- **Focused checks**: documentation review confirms paths point to the external repo, commands
  match current package scripts, statement of supported browsers and known limitations matches
  evidence, no outdated app feature claims remain, and historical text is labeled rather than
  erased.
- **Acceptance Criteria**:
  1. Documentation describes verified implementation, not proposed or unverified behavior.
  2. Product docs are updated only during the now-approved implementation and user edits are
     preserved by reviewing the current diff before editing.
  3. No historical plan/review/changelog material is silently deleted or rewritten as current
     evidence.
  4. Any referrer/logging/privacy policy is documented only after an accountable human confirms
     actual deployment configuration and ownership.
- **Complexity**: Medium
- **External or Human Decisions**: Production implementation authorization has been granted for
  the external repository and the root README/documentation-map scope. Product/privacy and
  deployment owners must still approve disclosures and operational controls.

## Dependency Graph

```text
TASK-001 ─┬─> TASK-003 ─┐
          ├─> TASK-004 <─ TASK-002
          │              └─ TASK-003
          └─> TASK-006 ─> TASK-007 ─┐
TASK-003 ─> TASK-005 ────────────────┼─> TASK-008 ─> TASK-009 ─> TASK-010
TASK-004 ─> TASK-005 ────────────────┘                         └─> TASK-011 ─> TASK-012
```

Graph note: TASK-004 depends on TASK-001, TASK-002 and TASK-003. TASK-005 depends on
TASK-003 and TASK-004. TASK-008 depends on TASK-005, TASK-006 and TASK-007. TASK-009 depends
on TASK-001, TASK-004, TASK-005 and TASK-008. TASK-010 is the cross-layer regression pass after
all implementation tasks. Independent TASK-001/TASK-002 work may proceed in parallel now that
the plan and production implementation are approved; final execution must respect all listed
dependencies.

## Documentation Impact, Risks, and External Dependencies

- **Documentation impact**: Product `README.md` and `docs/changelog.md` may be updated only in
  authorized implementation after actual behavior and browser evidence are established. Root
  `README.md` and `docs/documentation-map.md` currently have in-repository path/status drift;
  their correction is conditional on SDLC-file scope authorization. Preserve existing user edits
  by reviewing diffs and limiting changes to relevant statements. The existing old plan text
  below is retained as explicitly historical; the current plan supersedes it.
- **Human decisions / release dependencies**: Before deployment, confirm a supported-browser
  policy; privacy/product acceptance of URL sharing and disclosure; operational ownership and
  verified coverage for referrer policy and URL/query redaction/retention across server, proxy,
  and analytics. Architecture recognizes that neither URL nor storage can guarantee refresh
  durability under dual failure, browser retention changes, or external mutation. These are
  not blockers to drafting this plan, but unresolved release decisions and must not be hidden or
  represented as implementation guarantees.
- **External resources/credentials**: No external API, new service, Jira credential, deployment
  credential, or database is needed for implementation. Real-browser verification requires a
  human-provided supported browser. Any new browser automation dependency is outside this
  approved design and would need separate approval.
- **Compatibility risk**: strict invalid-value rejection, repeated multi-values, API default
  limit changing from 20 to 5, rejection rather than clamping above 100, structured errors,
  explicit out-of-range errors, and URL-backed complete snapshots alter current product
  behavior. Both HTTP server wrappers and current clients/tests must be updated together.
- **Privacy/security risk**: `bs` intentionally makes both categories' browsing selections,
  sort, and page visible in copied URLs/history/referrers/logs. Keep personal/secret data out;
  bound URL/API input; never echo/log raw invalid values; render only text. Deployment log and
  referrer controls require actual owner confirmation.
- **Correctness risk**: stale request completion, failure to preserve unrelated raw query
  strings, permissive decoding, partial storage validation, and confusing empty/error states can
  violate approved requirements. Unit tests alone cannot replace actual reload evidence.
- **Change boundary**: no in-repository app; no replacement catalog or fixture reseeding; no USD
  cents migration; no database; no Tokenomics/telemetry, model/orchestration or customization
  changes. Generated `dist/`/`dist-browser/` output is not a source-of-truth edit target.

## Current Status and Gate

No unresolved architecture/design blocker is identified. The latest explicit human decisions
recorded by this plan are:

1. approval of the retargeted architecture/design for Jira `EPMCDMETST-52015`;
2. approval of this current plan at the **PLAN_APPROVAL** gate;
3. separate approval of production implementation at the **IMPLEMENTATION** gate; and
4. approval to record these decisions in the current plan status.

TASK-008 and the rest of the approved current plan are authorized for production
implementation. Before deployment, resolve the browser support, privacy/disclosure and
operational logging/referrer ownership decisions listed above. These are explicit human/release
dependencies, not Jira text, and do not reverse the implementation authorization.

---

## Historical Plan Archive — Superseded New-App Plan (Not Executable)

The following plan text is retained from the former in-repository/new-application proposal for
traceability. Its proposed `bookstore-app/` creation, synthetic catalog and cents assumptions,
task list, dependencies, acceptance criteria, and approvals are superseded; none authorize work
on the existing external app. The current plan above is the only planning baseline for this
retarget.

# Implementation Plan

> **SUPERSEDED — NOT EXECUTABLE.** This plan describes creating a new in-repository
> `bookstore-app/` from scratch. The actual product is a pre-existing, separate standalone
> repository at `C:\AI_Learning_EPAM\Capstone-Projects\bookstore-app`; the current SDLC repository
> does not contain the planned product folder. This plan's assumptions and task list are stale,
> unapproved, and must not be used to authorize work. The historical text is retained below, not
> silently deleted. A replacement plan may be drafted only after explicit DESIGN_APPROVAL and
> separate authorization; no such approval or authorization is present.

This document contains the dependency-ordered implementation tasks for requirement
`EPMCDMETST-52015`.

<!-- Generated by the Planning Agent -->

## Plan Overview

Create the approved new top-level `bookstore-app/` application described by
[docs/architecture.md](./architecture.md). The app will provide:

- an in-memory catalog and no database;
- a shared Fiction/Non-Fiction filter contract;
- a dependency-free HTTP `GET /api/search` API;
- browser-native DOM UI and category-keyed `localStorage` persistence;
- filtering, stable sorting, and pagination with the architecture's validation and error
  contracts.

The plan does not include Tokenomics implementation or telemetry.

## Delivery Assumptions

- Implementation work will follow the dependency order below.
- Each implementation task includes tests for the behavior it introduces.
- The repository's existing Node.js 20+, TypeScript, ES module, and Jest conventions are reused
  for the self-contained app.
- Seed exactly 24 synthetic books per category (Fiction and Non-Fiction), with at least 21 books
  in each category matching a common filter so filtered pagination can be exercised.
- Store and display prices as integer USD cents.
- The local server uses port `3000`.
- Rating thresholds behave as radio-style single-select controls: selecting the active threshold
  does not clear it; Clear All clears the threshold.
- `docs/requirements.md`, `docs/architecture.md`, and `docs/design-review.md` remain the source
  artifacts for requirement traceability.

## Requirement References

Use these short references throughout the plan:

- **JIRA-AVAIL**: Filter categories are visible on Non-Fiction results.
- **JIRA-FORMAT**: Format values filter results.
- **JIRA-LANGUAGE**: Language values filter results.
- **JIRA-DATE**: Publication-date windows filter results.
- **JIRA-RATING**: 3+ and 4+ rating thresholds filter results.
- **JIRA-PARITY**: Fiction and Non-Fiction have consistent filters and behavior.
- **JIRA-CLEAR**: Clear All removes filter selections and restores unfiltered category results.
- **JIRA-PERSIST**: Filter and sort state remains active after refresh.
- **JIRA-SORT**: Supported sorting works with active filtering.
- **JIRA-NONE**: No matching books show `"No results found"` with no unrelated books.
- **JIRA-PAGE**: Filters remain active during Previous/Next pagination.
- **CLARIFY-SORT**: Exactly the six supported sort values are accepted.
- **CLARIFY-PAGE**: Sort and page boundaries follow the approved pagination rules.
- **ARCH-VALIDATION**: Invalid values use the structured 400 error contract.
- **ARCH-FAILURE**: 500/503/network failures use retryable UI behavior.
- **ARCH-PERSIST**: Complete persisted state is validated and malformed state becomes safe
  defaults.
- **ARCH-STABLE**: Relevance and equal sort keys preserve original catalog order.

## Task List

### TASK-001: Scaffold the top-level application
- **Dependencies**: None
- **Requirement Reference**: EPMCDMETST-52015; JIRA-PARITY
- **Description**:
  Create `bookstore-app/` as a portable, self-contained Node.js 20+ and strict TypeScript
  application. Add package scripts for build, test, and start; add a strict ESM TypeScript config
  and the target source/test directory structure.
- **Expected Files**:
  - `bookstore-app/package.json`
  - `bookstore-app/tsconfig.json`
  - `bookstore-app/src/catalog/`
  - `bookstore-app/src/search/`
  - `bookstore-app/src/api/`
  - `bookstore-app/src/web/`
  - `bookstore-app/tests/`
- **Tests**:
  - Add a scaffold/build smoke test that verifies the app compiles independently and has no
    runtime imports outside `bookstore-app/`.
- **Acceptance Criteria**:
  - `bookstore-app/` is a new top-level folder.
  - The app package uses ES modules and strict TypeScript.
  - The app build and test entry points exist without depending on the parent repo's `src/`.
- **Complexity**: Low
- **External or Human Decisions**: None.

### TASK-002: Define core types and the shared filter/sort option catalogs
- **Dependencies**: TASK-001
- **Requirement Reference**: JIRA-AVAIL; JIRA-FORMAT; JIRA-LANGUAGE; JIRA-DATE;
  JIRA-RATING; JIRA-PARITY; CLARIFY-SORT
- **Description**:
  Implement the approved `Category`, `BookFormat`, `Language`, `PublicationDateWindow`,
  `RatingThreshold`, `SortOption`, `SearchState`, and book data types. Add a shared
  `FilterOptionCatalog` and sort-option catalog that return identical options for Fiction and
  Non-Fiction. Model each price as an integer number of USD cents.
- **Expected Files**:
  - `bookstore-app/src/catalog/book.ts`
  - `bookstore-app/src/catalog/option-catalog.ts`
  - `bookstore-app/tests/catalog/option-catalog.test.ts`
- **Tests**:
  - Verify every Fiction/Non-Fiction filter category and option is identical.
  - Verify the exact six approved sort values are available for both categories.
- **Acceptance Criteria**:
  - Format, language, publication-date, and rating allow-lists match the architecture.
  - Format/language are modeled as arrays; publication date/rating are modeled as single values.
  - The exact approved `SortOption` union is implemented.
  - The book price type represents integer USD cents, not floating-point dollars.
- **Complexity**: Medium
- **External or Human Decisions**: None; price representation is approved in Delivery Assumptions.

### TASK-003: Implement the in-memory catalog and seed store
- **Dependencies**: TASK-002
- **Requirement Reference**: JIRA-FORMAT; JIRA-LANGUAGE; JIRA-DATE; JIRA-RATING;
  JIRA-PARITY
- **Description**:
  Implement `CatalogStore.findByCategory(category)` and an in-memory seed catalog for Fiction and
  Non-Fiction. Include the fields needed for filtering and sorting without adding database or
  external integration behavior.
- **Expected Files**:
  - `bookstore-app/src/catalog/catalog-store.ts`
  - `bookstore-app/src/catalog/seed-catalog.ts`
  - `bookstore-app/tests/catalog/catalog-store.test.ts`
- **Tests**:
  - Verify category isolation.
  - Verify each category has exactly 24 synthetic books and at least 21 match a common filter.
  - Verify the seed set can exercise matching and non-matching records for every filter group.
  - Verify seed prices are non-negative integer USD cents and render as USD prices from those cents.
- **Acceptance Criteria**:
  - No database or persistent server-side catalog is introduced.
  - `findByCategory` returns only records for the requested category.
  - Seed records provide stable original array order for stable-sort and relevance tests.
  - Each category contains exactly 24 synthetic books, with at least 21 matching a common filter
    so filtered pagination can be tested.
  - Seed prices are integer USD cents and can be displayed as USD prices.
- **Complexity**: Medium
- **External or Human Decisions**: None; seed count and price representation are approved in
  Delivery Assumptions.

### TASK-004: Implement complete request validation
- **Dependencies**: TASK-002
- **Requirement Reference**: ARCH-VALIDATION
- **Description**:
  Implement `RequestValidator.validate(request)` for category, repeated format/language arrays,
  publication date, minimum rating, sort, page, and limit. Reject comma-separated array values;
  de-duplicate repeated values.
- **Expected Files**:
  - `bookstore-app/src/search/request-validator.ts`
  - `bookstore-app/tests/search/request-validator.test.ts`
- **Tests**:
  - Cover missing/unknown category, unknown format/language/date/rating/sort, page/limit validity,
    repeated arrays, comma-separated arrays, and duplicate values.
- **Acceptance Criteria**:
  - Invalid or unknown values are not dropped or silently converted.
  - `limit` is accepted only from 1 through 100.
  - Valid positive pages and positive integer limits pass validation.
  - The validator produces the architecture's field/value-oriented error contract.
- **Complexity**: Medium
- **External or Human Decisions**: None.

### TASK-005: Implement publication-date filtering
- **Dependencies**: TASK-002
- **Requirement Reference**: JIRA-DATE
- **Description**:
  Implement `FilterEngine` date predicates using an injected request-time `now` value. Use UTC
  rolling 30-day arithmetic and calendar arithmetic for 6 months and 1 year.
- **Expected Files**:
  - `bookstore-app/src/search/filter-engine.ts`
  - `bookstore-app/tests/search/filter-engine.test.ts`
- **Tests**:
  - Use fixed UTC timestamps to verify each date window.
  - Verify inclusive lower boundaries and future-record exclusion.
- **Acceptance Criteria**:
  - `last-30-days` uses now minus 30 days.
  - `last-6-months` uses now minus 6 calendar months.
  - `last-year` uses now minus 1 calendar year.
  - UTC request-time boundaries are inclusive for the lower edge and upper edge.
- **Complexity**: Medium
- **External or Human Decisions**: None.

### TASK-006: Implement format, language, and rating predicates
- **Dependencies**: TASK-002, TASK-003
- **Requirement Reference**: JIRA-FORMAT; JIRA-LANGUAGE; JIRA-RATING
- **Description**:
  Extend `FilterEngine` to apply format and language OR semantics within their groups and AND
  semantics across format, language, date, and rating groups.
- **Expected Files**:
  - `bookstore-app/src/search/filter-engine.ts`
  - `bookstore-app/tests/search/filter-engine.test.ts`
- **Tests**:
  - Cover format-only, language-only, rating-only, and combined selections.
  - Cover no format/language/rating/date selections as unfiltered behavior.
- **Acceptance Criteria**:
  - Format values use OR semantics.
  - Language values use OR semantics.
  - Separate filter groups use AND semantics.
  - Matching is limited to the selected category after catalog lookup.
- **Complexity**: Medium
- **External or Human Decisions**: None.

### TASK-007: Implement deterministic stable sorting
- **Dependencies**: TASK-002, TASK-003
- **Requirement Reference**: JIRA-SORT; CLARIFY-SORT; ARCH-STABLE
- **Description**:
  Implement `SortEngine.sortBooks(books, sort)` for all six approved sort values. Use original
  catalog array position as an explicit tie-breaker or an equally deterministic stable mechanism.
- **Expected Files**:
  - `bookstore-app/src/search/sort-engine.ts`
  - `bookstore-app/tests/search/sort-engine.test.ts`
- **Tests**:
  - Verify each sort value.
  - Verify price sorting compares integer USD-cent values and equal price/rating/date keys preserve
    catalog order.
  - Verify `relevance` preserves original catalog order.
- **Acceptance Criteria**:
  - The supported sort union contains exactly the six architecture values.
  - Price sorting uses the stored integer USD cents without floating-point conversion.
  - Equal sort keys do not vary by JavaScript engine or implementation-dependent ordering.
- **Complexity**: Medium
- **External or Human Decisions**: None; integer USD cents are approved in Delivery Assumptions.

### TASK-008: Implement pagination
- **Dependencies**: TASK-003
- **Requirement Reference**: JIRA-PAGE; CLARIFY-PAGE
- **Description**:
  Implement `PaginationEngine.paginate(books, page, limit)` to slice the already-sorted result set
  and calculate `total`, `page`, `limit`, `hasPrevious`, and `hasNext`.
- **Expected Files**:
  - `bookstore-app/src/search/pagination-engine.ts`
  - `bookstore-app/tests/search/pagination-engine.test.ts`
- **Tests**:
  - Verify first, middle, last, and empty result boundaries.
  - Verify no wraparound and correct Previous/Next boundary values.
- **Acceptance Criteria**:
  - `hasPrevious` is false on page 1.
  - `hasNext` is false on the last page or when `total === 0`.
  - Pagination does not reorder or mutate the sorted input.
- **Complexity**: Low
- **External or Human Decisions**: None.

### TASK-009: Coordinate the search pipeline
- **Dependencies**: TASK-004, TASK-005, TASK-006, TASK-007, TASK-008
- **Requirement Reference**: JIRA-FORMAT; JIRA-LANGUAGE; JIRA-DATE; JIRA-RATING;
  JIRA-SORT; JIRA-PAGE
- **Description**:
  Implement `SearchService.search(request)` to execute the invariant
  category lookup -> validation -> filter -> stable sort -> paginate pipeline.
- **Expected Files**:
  - `bookstore-app/src/search/search-service.ts`
  - `bookstore-app/tests/search/search-service.test.ts`
- **Tests**:
  - Verify filter + sort + pagination composition.
  - Verify valid filters with no matches return `items: []` and `total: 0`.
  - Verify valid stale/out-of-range pages are represented consistently for the API contract.
- **Acceptance Criteria**:
  - Execution order is filter -> stable sort -> paginate.
  - Filters and sort remain active across pagination.
  - No valid filter combination substitutes unrelated catalog records.
- **Complexity**: High
- **External or Human Decisions**:
  - Exact `PAGE_OUT_OF_RANGE` handling in TASK-010 must use the architecture response contract.

### TASK-010: Implement the HTTP server and structured JSON contracts
- **Dependencies**: TASK-004, TASK-009
- **Requirement Reference**: JIRA-FORMAT; JIRA-LANGUAGE; JIRA-DATE; JIRA-RATING;
  JIRA-SORT; JIRA-NONE; ARCH-VALIDATION
- **Description**:
  Implement the dependency-free HTTP server and `GET /api/search` parser. Map success and
  validation outcomes to JSON and HTTP status. Add structured 500/503 handling and unexpected
  catalog failure handling. Configure the local server to use port `3000`.
- **Expected Files**:
  - `bookstore-app/src/api/search-api.ts`
  - `bookstore-app/src/api/http-server.ts`
  - `bookstore-app/tests/api/search-api.test.ts`
  - `bookstore-app/tests/api/http-server.test.ts`
- **Tests**:
  - Verify success shape and page metadata.
  - Verify every invalid category/filter/sort/page/limit contract.
  - Verify empty matches return HTTP 200.
  - Verify unexpected and unavailable service outcomes use structured retryable errors.
  - Verify the server uses local port `3000` by default without requiring a human port decision.
- **Acceptance Criteria**:
  - Repeated `format` and `language` keys are parsed; comma-separated values are rejected.
  - Invalid values return HTTP 400 with the architecture error shape.
  - Valid positive pages beyond the last page return `PAGE_OUT_OF_RANGE`.
  - No-results is HTTP 200 with empty `items`.
  - The local server listens on port `3000`.
- **Complexity**: High
- **External or Human Decisions**: None; port `3000` is approved. Static asset serving and the
  browser entry path remain implementation details that must preserve the approved API contract.

### TASK-011: Implement complete category-keyed state persistence
- **Dependencies**: TASK-002
- **Requirement Reference**: JIRA-PERSIST; JIRA-SORT; JIRA-CLEAR; ARCH-PERSIST
- **Description**:
  Implement `FilterStateStore.save(category, state)` and `load(category)`. Validate complete
  persisted records against all allow-lists and numeric bounds. Remove corrupt state and return
  safe defaults; preserve in-memory behavior if `localStorage` is unavailable.
- **Expected Files**:
  - `bookstore-app/src/web/filter-state-store.ts`
  - `bookstore-app/tests/web/filter-state-store.test.ts`
- **Tests**:
  - Save/load round trips for each category.
  - Reject malformed JSON, wrong shape, unknown fields/values, invalid page/limit, and invalid
    category-keyed data.
  - Verify unavailable `localStorage` does not break state or search.
- **Acceptance Criteria**:
  - State is stored independently per category.
  - Invalid complete persisted state is discarded to the exact safe defaults in architecture.
  - Corrupt state is removed before querying.
  - Clear All remains a normal save/request state transition.
- **Complexity**: High
- **External or Human Decisions**: None.

### TASK-012: Implement browser-native filter and sort controls
- **Dependencies**: TASK-002
- **Requirement Reference**: JIRA-AVAIL; JIRA-FORMAT; JIRA-LANGUAGE; JIRA-DATE;
  JIRA-RATING; JIRA-PARITY; JIRA-CLEAR; CLARIFY-SORT
- **Description**:
  Implement `SearchResultsView` filter controls with browser-native DOM. Render identical format,
  language, date, rating, and sort controls for Fiction and Non-Fiction. Add Clear All.
- **Expected Files**:
  - `bookstore-app/src/web/search-results-view.ts`
  - `bookstore-app/src/web/filter-controls.ts`
  - `bookstore-app/tests/web/search-results-view.test.ts`
  - `bookstore-app/tests/web/filter-controls.test.ts`
- **Tests**:
  - Verify control availability and option parity.
  - Verify format/language multi-select behavior.
  - Verify date/rating single-select behavior, including that selecting the active rating threshold
    does not clear it and selecting the other threshold replaces it.
  - Verify Clear All clears the rating threshold and other filters, and verify sort state updates.
- **Acceptance Criteria**:
  - The UI is browser-native DOM and has no UI framework dependency.
  - Filter/sort selections update `SearchState` and reset page to 1.
  - Rating thresholds use radio-style single-select behavior; selecting the active threshold leaves
    it selected, and only Clear All clears it.
  - Clear All clears filters only and preserves the active sort according to architecture.
- **Complexity**: High
- **External or Human Decisions**: None; rating interaction behavior is approved in Delivery
  Assumptions.

### TASK-013: Wire UI state, API requests, and results rendering
- **Dependencies**: TASK-010, TASK-011, TASK-012
- **Requirement Reference**: JIRA-FORMAT; JIRA-LANGUAGE; JIRA-DATE; JIRA-RATING;
  JIRA-SORT; JIRA-NONE; JIRA-PAGE; ARCH-FAILURE
- **Description**:
  Wire category state loading, API calls, filter/sort changes, pagination, no-results rendering,
  structured error rendering, and retry behavior through `SearchResultsView`.
- **Expected Files**:
  - `bookstore-app/src/web/search-results-view.ts`
  - `bookstore-app/src/web/index.ts`
  - `bookstore-app/src/web/index.html`
  - `bookstore-app/src/web/styles.css`
  - `bookstore-app/tests/web/search-results-view.test.ts`
- **Tests**:
  - Verify filter/sort/pagination requests preserve active state.
  - Verify no-results rendering.
  - Verify 400, 500, 503, and network failures preserve state and show retry UI.
  - Verify errors and network failures never show unrelated records.
- **Acceptance Criteria**:
  - Applying filters/sort resets page to 1.
  - Previous/Next change only `page`.
  - Selected state remains intact on API/network failure.
  - Retry repeats the same search request.
  - Valid empty results are displayed separately from service failures.
- **Complexity**: High
- **External or Human Decisions**:
  - None. Static asset serving and browser entry paths are implementation details of the
    dependency-free server and must preserve the approved API contract.

### TASK-014: Add end-to-end acceptance coverage
- **Dependencies**: TASK-009, TASK-010, TASK-013
- **Requirement Reference**: All Jira acceptance criteria and user clarifications
- **Description**:
  Add acceptance tests covering availability, format, language, date, rating, Fiction/Non-Fiction
  parity, Clear All, refresh persistence, sorting, no-results, and pagination maintenance.
- **Expected Files**:
  - `bookstore-app/tests/acceptance/non-fiction-filters.test.ts`
- **Tests**:
  - Implement the Gherkin scenarios as the acceptance suite.
  - Include Fiction parity regression coverage.
  - Exercise filtered pagination with the approved seed size and common-filter match count.
  - Verify the rating threshold remains selected when clicked again and Clear All removes it.
  - Verify displayed and sorted prices use integer USD cents consistently.
- **Acceptance Criteria**:
  - Every scenario in `docs/requirements.md` has an executable acceptance test.
  - Filters remain active through sorting and pagination.
  - Refresh restores only validated state.
  - Acceptance coverage verifies 24 synthetic books per category and at least 21 matches for a
    common filter, allowing multiple filtered result pages.
  - Acceptance coverage verifies the approved rating interaction and integer-cent USD price
    behavior.
- **Complexity**: High
- **External or Human Decisions**: None; acceptance fixtures follow the approved catalog and
  currency assumptions.

### TASK-015: Add application documentation and README corrections
- **Dependencies**: TASK-010, TASK-013
- **Requirement Reference**: DR-017; EPMCDMETST-52015
- **Description**:
  Update repository documentation to describe the new app accurately. Add a top-level
  `bookstore-app/README.md` with setup, API, persistence, and known constraints. Remove or revise
  any README statements that currently present `bookstore-app/` as already existing before
  implementation.
- **Expected Files**:
  - `README.md`
  - `bookstore-app/README.md`
  - `docs/documentation-map.md`
  - `docs/changelog.md`
- **Tests**:
  - Documentation consistency checks should confirm the README no longer makes the false claim.
  - Verify setup/API documentation references match implemented package scripts and the
    `GET /api/search` contract.
- **Acceptance Criteria**:
  - The repository README describes `bookstore-app/` as the implemented target only after creation
    and no longer claims a pre-existing implementation.
  - The app README documents in-memory/no-database scope and browser persistence fallback.
  - The app README documents the approved seed size, integer USD-cent price representation,
    local port `3000`, and rating/Clear All interaction.
  - Documentation traceability and changelog entries reference EPMCDMETST-52015.
- **Complexity**: Medium
- **External or Human Decisions**: None.

### TASK-016: Final package verification and delivery review
- **Dependencies**: TASK-014, TASK-015
- **Requirement Reference**: EPMCDMETST-52015
- **Description**:
  Perform the final implementation review across package scripts, source, tests, API, UI, and
  documentation. Confirm no parent-repository or Tokenomics implementation is incorporated.
- **Expected Files**:
  - `bookstore-app/package.json`
  - `bookstore-app/tsconfig.json`
  - `bookstore-app/src/**/*`
  - `bookstore-app/tests/**/*`
  - `README.md`
  - `bookstore-app/README.md`
- **Tests**:
  - Run the app package build and test suite.
  - Run repository documentation consistency checks relevant to the changed files.
- **Acceptance Criteria**:
  - No database or external integration is present.
  - No Tokenomics or telemetry implementation or task is introduced.
  - Build/test/documentation artifacts describe the approved implementation only.
  - Every requirement reference is represented by implementation and test coverage.
- **Complexity**: Medium
- **External or Human Decisions**: None.

## Dependency Graph

```text
TASK-001
  |
  +--> TASK-002
         |
         +--> TASK-003
         +--> TASK-004
         +--> TASK-005
         +--> TASK-006
         +--> TASK-007
         +--> TASK-011
         +--> TASK-012

TASK-003 --> TASK-008
TASK-003 --> TASK-006
TASK-004 --> TASK-009
TASK-005 --> TASK-009
TASK-006 --> TASK-009
TASK-007 --> TASK-009
TASK-008 --> TASK-009

TASK-004 --> TASK-010
TASK-009 --> TASK-010

TASK-010 --> TASK-013
TASK-011 --> TASK-013
TASK-012 --> TASK-013

TASK-009 --> TASK-014
TASK-010 --> TASK-014
TASK-013 --> TASK-014

TASK-010 --> TASK-015
TASK-013 --> TASK-015

TASK-014 --> TASK-016
TASK-015 --> TASK-016
```

## External Resources and Human Decisions

- No credentials or external services are required.
- No Jira/API integration is required for implementation tasks.
- Approved implementation assumptions: 24 synthetic books per category with at least 21 matching
  a common filter; integer USD cents for stored/displayed prices; local server port `3000`; and
  radio-style rating thresholds that remain selected when clicked again and are cleared by Clear
  All.
- No remaining human decisions are identified. Static asset serving and browser entry paths are
  implementation details, not blockers, provided the approved API contract is preserved.

## Risks and Blockers

- **Validation parity**: A 400 response must never silently ignore or default an invalid
  category/filter/sort/page/limit value.
- **Stable sorting**: Relevance and equal keys must preserve original catalog order using explicit
  deterministic tie handling.
- **Pagination page reset**: Filter and sort changes reset UI page to 1; pagination changes only
  `page`.
- **Persistence corruption**: Entire persisted state must be discarded to safe defaults rather than
  partially repaired or partially trusted.
- **Service failures**: HTTP 500/503 and network failures must preserve state and show retryable UI;
  they must not become no-results states or substitute unrelated records.
- **Documentation false claim**: README and app documentation must describe the app as newly
  implemented only when TASK-015 completes, addressing DR-017.
- **Tokenomics boundary**: Do not create Tokenomics, telemetry, reporting, or instrumentation tasks
  under this plan.

---

# Tokenomics Phase 2 — Optimization and Efficiency Framework

> **Source and approval:** User direct chat request of 2026-12-29 (`Phase 2 Implementation — Tokenomics Optimization and Efficiency Framework`). The plan and its comparison policy were approved by the user on 2026-12-29, after P2-TASK-001 and unverified code for P2-TASK-002..007 had already been written without that approval; the existing code is to be reviewed against this plan and retained. No Jira ID is assigned; do not infer or assign a Jira identifier.

## Scope and Source Requirements

Phase 2 adds an evidence-based experiment, comparison, and recommendation framework around the existing Phase 1 telemetry and immutable baselines.

- `P2-REQ-001`: Persist experiment data and run manifests in JSON, with atomic updates and no overwrite behavior.
- `P2-REQ-002`: Use explicit agent mappings and model normalization rules; preserve original telemetry values and never infer mappings.
- `P2-REQ-003`: Compute workflow, agent, and model efficiency metrics and derive delegations only from span ancestry.
- `P2-REQ-004`: Compare measured runs with integrity classification and prohibit unsupported savings claims or invalid denominators.
- `P2-REQ-005`: Generate evidence-based recommendations and human-readable JSON/CLI reports.
- `P2-REQ-006`: Add the Phase 2 CLI and configuration surface.
- `P2-REQ-007`: Add synthetic-fixture tests and complete typecheck/build verification.
- `P2-REQ-008`: Document Phase 2 behavior and the changelog entry.

## Constraints and Boundaries

- Use TypeScript only; no database and no new dependencies.
- New implementation code is permitted only under `src/tokenomics/optimization/`.
- Phase 1 source files and immutable baselines are unchanged.
- JSON storage/reporting only, with atomic updates and no overwrite.
- No token estimation; use only measured or Phase 1-derived values.
- No prompt, response, identity, or secret capture.
- No changes to agents, prompts, skills, instructions, hooks, or runtime customization.
- No Phase 3 scoring or readiness/quality scoring.
- P2 implementation is by the implementation agent; P2-TASK-008 documentation is by the documentation agent.

## Ordered Tasks

### P2-TASK-001 — Experiment store, run manifest, and baseline annotation

- **Dependencies**: None
- **Requirement Reference**: `P2-REQ-001`
- **Expected files**: `src/tokenomics/optimization/experiment-store.ts`, `src/tokenomics/optimization/run-manifest.ts`, `src/tokenomics/optimization/model.ts`; `tokenomics/data/experiments/*.json`; `tokenomics/data/manifests/*.json`
- **Work**: Implement create-only experiment and run-manifest records in JSON. Use temporary files and atomic replacement for writes; reject duplicate keys and existing immutable outputs. Baselines are referenced/annotated, never mutated or overwritten.
- **Acceptance Criteria**:
  1. Records are valid JSON and atomic writes leave no partial JSON.
  2. Existing experiment, manifest, and immutable baseline files are not overwritten.
  3. Duplicate/corrupt existing JSON returns an explicit conflict/error.
  4. Baseline annotation records the baseline reference without modifying it.
- **Complexity**: Medium
- **External or Human Decisions**: None.

### P2-TASK-002 — Explicit agent mapping and model normalization

- **Dependencies**: P2-TASK-001
- **Requirement Reference**: `P2-REQ-002`
- **Expected files**: `src/tokenomics/optimization/agent-mapping.ts`, `src/tokenomics/optimization/model-normalization.ts`; `tokenomics/config/phase2/agent-mapping.example.json`, `tokenomics/config/phase2/model-normalization.example.json`
- **Work**: Add strict exact-match configuration for workflow-agent mapping and request/response model normalization. Preserve original telemetry names; unknown or ambiguous values remain unmapped/unrecognized. No inference from prompts, names, files, or ordering.
- **Acceptance Criteria**:
  1. Only explicit exact configuration matches produce mappings or normalization.
  2. Originals are retained in output alongside normalized values.
  3. Unknown values are clearly unmapped/unrecognized, never guessed.
- **Complexity**: Medium
- **External or Human Decisions**: Mapping values may be human supplied, but no implementation-time inference is used.

### P2-TASK-003 — Metrics and context-efficiency analysis

- **Dependencies**: P2-TASK-001, P2-TASK-002
- **Requirement Reference**: `P2-REQ-003`
- **Expected files**: `src/tokenomics/optimization/metrics.ts`, `src/tokenomics/optimization/context-efficiency.ts`, `src/tokenomics/optimization/analysis.ts`
- **Work**: Aggregate measured input, output, cache, reasoning, and total-token values by workflow, mapped agent, and normalized model. Derive delegation counts only from span parent ancestry and invoke-agent/self-invoke evidence. Calculate context efficiency only from measured fields.
- **Acceptance Criteria**:
  1. Workflow, agent, and model rows show measured count, unavailable count, and completeness.
  2. Missing values are null/unavailable; only measured zero is zero.
  3. Broken/cyclic/missing ancestry is reported and not guessed.
  4. Missing data or zero denominators produce null, never estimated savings or ratios.
- **Complexity**: High
- **External or Human Decisions**: None.

### P2-TASK-004 — Comparison engine with integrity checks

- **Dependencies**: P2-TASK-001, P2-TASK-002, P2-TASK-003
- **Requirement Reference**: `P2-REQ-004`
- **Expected files**: `src/tokenomics/optimization/comparison.ts`, `src/tokenomics/optimization/integrity.ts`
- **Work**: Compare baseline and experiment scope using measured values. Emit exactly `comparable`, `comparable-with-caveats`, or `not-comparable`, with reasons/caveats. Use null for missing data or zero denominators. `comparable`: report measured token savings and percentage. `comparable-with-caveats`: report the observed token difference and percentage, labelled "Observed difference — not attributable to optimization". `not-comparable`: explain the reasons and claim no savings.
- **Acceptance Criteria**:
  1. Every comparison identifies one of the three exact integrity states and explains it.
  2. Savings are emitted only for `comparable` results with valid measured data.
  3. Missing data and zero denominators are null, not zero or a fabricated percentage.
  4. Caveated comparisons show only the labelled observed difference; not-comparable comparisons show reasons only; neither claims savings.
  5. Scope/baseline/manifest mismatches prevent automatic comparability.
- **Complexity**: High
- **External or Human Decisions**: None.

### P2-TASK-005 — Evidence-based recommendations and JSON/CLI reports

- **Dependencies**: P2-TASK-003, P2-TASK-004
- **Requirement Reference**: `P2-REQ-005`
- **Expected files**: `src/tokenomics/optimization/recommendations.ts`, `src/tokenomics/optimization/report.ts`, `src/tokenomics/optimization/report-formatter.ts`
- **Work**: Generate recommendations only from measured evidence and comparison integrity. Include supporting metric references and caveats. Produce deterministic JSON and concise CLI reports that distinguish measured, unavailable, caveated, and unsupported results.
- **Acceptance Criteria**:
  1. Recommendations include evidence references or are omitted/blocked.
  2. Unsupported recommendations are not presented as facts.
  3. JSON and CLI reports use the same decisions and null/unavailable semantics.
  4. No missing or zero-denominator value is rendered as zero savings.
- **Complexity**: High
- **External or Human Decisions**: None.

### P2-TASK-006 — Optimization CLI and Phase 2 configuration

- **Dependencies**: P2-TASK-001, P2-TASK-002, P2-TASK-004, P2-TASK-005
- **Requirement Reference**: `P2-REQ-006`
- **Expected files**: `src/tokenomics/optimization/optimization-cli.ts`, `package.json`, `tokenomics/config/phase2/agent-mapping.example.json`, `tokenomics/config/phase2/model-normalization.example.json`
- **Work**: Add CLI commands for experiment/manifest creation, analysis, comparison, and reporting. Add an npm script. Keep config under `tokenomics/config/phase2/` and validate all inputs before writes.
- **Acceptance Criteria**:
  1. `src/tokenomics/optimization/optimization-cli.ts` is the Phase 2 CLI entry point.
  2. An npm script invokes it.
  3. CLI writes are atomic and reject invalid/ambiguous config without partial output.
  4. Existing agents/prompts/skills/instructions/hooks and Phase 1 CLI behavior are unchanged.
- **Complexity**: Medium
- **External or Human Decisions**: Human-provided telemetry/config is external input.

### P2-TASK-007 — Synthetic tests, typecheck, and build

- **Dependencies**: P2-TASK-001 through P2-TASK-006
- **Requirement Reference**: `P2-REQ-007`
- **Expected files**: `tests/unit/tokenomics-optimization/*.test.ts`, `tests/fixtures/tokenomics/phase2/*.json`; no new runtime dependency; scoped edits to `jest.config.mjs`, `tsconfig.json`, or `tsconfig.build.json` only if required.
- **Work**: Add synthetic fixtures for measured/missing/zero-denominator/mismatch/caveat cases. Test no-overwrite, exact mapping, ancestry delegation, integrity, null handling, recommendations, and report parity. Run typecheck and build.
- **Acceptance Criteria**:
  1. Fixtures contain no real prompts, responses, identities, secrets, or credentials.
  2. Tests prove atomic/no-overwrite behavior and that unknown identities are unmapped.
  3. Tests prove three integrity states and no savings claim for caveated/not-comparable cases.
  4. Tests prove missing/zero-denominator values are null and delegation is ancestry-only.
  5. Repository typecheck and build succeed.
- **Complexity**: High
- **External or Human Decisions**: None.

### P2-TASK-008 — Tokenomics and changelog documentation

- **Dependencies**: P2-TASK-005, P2-TASK-006, P2-TASK-007
- **Requirement Reference**: `P2-REQ-008`
- **Expected files**: `docs/tokenomics.md`, `docs/changelog.md`
- **Work**: Document Phase 2 storage, manifests, mapping/normalization, metrics, integrity, recommendations, CLI/config, null behavior, limits, and privacy. Add the changelog entry after implementation verification; preserve existing Phase 1 and historical content.
- **Acceptance Criteria**:
  1. Direct-chat approval is recorded exactly as approved by the user on 2026-12-29.
  2. Atomic/no-overwrite JSON, exact integrity states, and no-savings/no-estimation rules are documented.
  3. CLI/config and synthetic test scope are documented.
  4. No Phase 3 scoring or prompt/response/identity capture claim is introduced.
  5. Existing documentation is preserved.
- **Complexity**: Low
- **External or Human Decisions**: Documentation reconciliation follows verified implementation.

## Dependency Graph

```text
P2-TASK-001 -> P2-TASK-002 -> P2-TASK-003 -> P2-TASK-004 -> P2-TASK-005
             \                                      |
             +-> P2-TASK-003                        +-> P2-TASK-006
P2-TASK-005 + P2-TASK-006 -> P2-TASK-007 -> P2-TASK-008
```

P2-TASK-001 and P2-TASK-002 establish persistence and identity semantics. P2-TASK-003 feeds comparison and recommendations. P2-TASK-004 gates savings claims and precedes reporting. P2-TASK-007 verifies implementation, and P2-TASK-008 follows successful verification.

## Agent Ownership

- **Implementation agent**: P2-TASK-001 through P2-TASK-007.
- **Documentation agent**: P2-TASK-008.

## External Resources and Human Decisions

- No Jira ID or Jira credential is assigned or required.
- No database, external API, new dependency, credential, or service is required.
- Optional mapping/normalization configuration must be explicitly supplied or fail safely; it must not be inferred.
- Human-provided telemetry/runs are external inputs, not synthetic fixtures.
- No Phase 3 scoring or release decision is authorized.

## Clean Baseline v2 (Phase 2 final infrastructure enhancement)

### Approval, authorization, and scope

- **Status**: APPROVED by the human on 2026-12-29: "I approve the Clean Baseline v2 implementation plan with the following decisions and adjustments". Implementation is authorized.
- Benchmark worktrees and the six benchmark executions are **not authorized** and require separate approval. No commit, push, merge, or rebase is authorized. Nothing is pushed without explicit approval; preserve the original working tree.
- This is the final Phase 2 infrastructure enhancement. TypeScript only; no database. Do not change Phase 1 files or data, telemetry collection, or SDLC agents, prompts, skills, instructions, or hooks.
- After infrastructure is implemented, tested, approved, and all six runs are completed and validated, declare Phase 2 complete and frozen. Thereafter, only critical defect fixes are in scope. Produce a final Phase 2 completion report covering actual results, token savings, comparison validity, measurement coverage, and quality evidence. Phase 3 is separate and is not implemented here.

### Approved benchmark decisions

- **D1 - Metric-specific eligibility**: Input and output eligibility are independent. Failed-call missing tokens may be excluded, with failure counts and measurement coverage reported. Label eligible values "Measured successful-call token savings"; never call them total workflow savings when failed calls lack measurements. A material difference in missing/failure counts removes eligibility. Cache-read, cache-write, and reasoning are independent metrics and do not invalidate input/output eligibility. Retain all existing strict safeguards and existing rating meanings.
- **D2 - Benchmark endpoint**: End the benchmark at draft PR creation. Record draft PR creation, human review, approval/rejection, merge status, and external blockers separately.
- **D3 - Git baseline and preservation**: Use a dedicated benchmark base branch at product commit `d94751a`. Nothing is pushed without explicit approval; preserve the original working tree.
- **D4 - Runs and reporting**: Three baseline and three optimized runs; keep task, acceptance criteria, commits, scope, model configuration, agent scope, and telemetry mechanism identical. Each run starts with a fresh clean state and session. Report all six runs individually, plus averages and variability; do not cherry-pick. Account for Jira/GitHub side effects.
- **D5 - Telemetry output**: Use a separate telemetry output file per run, containing only that execution. Do not change the collection mechanism.
- **D6 - Configuration snapshots**: Use local, git-ignored snapshots from an explicit allow-list and include file hashes. Exclude credentials, keys, tokens, identity, user memory/personal instructions, prompts/responses content, workflow state, and audit logs.

### Ordered implementation tasks

#### V2-TASK-001 - Configuration snapshot capture and independent verification

- **Dependencies**: None
- **Requirement Reference**: D3, D6
- **Expected files**: `src/tokenomics/optimization/config-snapshot.ts`, `src/tokenomics/optimization/optimization-cli.ts` (`snapshot capture|verify` subcommands), tests.
- **Work**: Implement an explicit allow-list specification with roots tagged `orchestrator`, `product`, or `tooling`, and files specified as exact paths or `dir/**`. Enforce a hard deny list and secret scan that aborts capture; reject symlinks and path traversal. Permit only allow-listed settings keys and no outfile keys. Capture create-only snapshots with retained copies, a full SHA-256 manifest, deterministic content-only fingerprint, and per-root git commit/dirty state. Support independent verification and diff.
- **Acceptance Criteria**:
  1. Snapshot capture accepts only the declared roots and exact-path/glob allow-list; denied, secret-bearing, symlinked, or traversal paths abort capture.
  2. Only allow-listed settings keys are accepted; outfile keys are rejected.
  3. Capture is create-only and retains copies; the manifest includes a SHA-256 hash for every captured file and each root's git commit/dirty state.
  4. The fingerprint is deterministic and based on content only.
  5. `snapshot verify` independently verifies hashes/fingerprint and reports differences without modifying the snapshot.
  6. Tests cover allowed and denied paths, secret-scan abort, traversal/symlink rejection, no overwrite, fingerprint determinism, verification, and diff.
- **Complexity**: High
- **External or Human Decisions**: Explicit snapshot allow-list/settings are required input; benchmark worktrees/runs remain separately unauthorized.

#### V2-TASK-002 - Reproducibility manifest, integrity, eligibility, and run statistics

- **Dependencies**: V2-TASK-001
- **Requirement Reference**: D1, D2, D3, D4, D5, D6
- **Expected files**: `src/tokenomics/optimization/*`, `tests/unit/tokenomics-optimization/*`.
- **Work**: Add an optional `reproducibility` block to the run manifest while keeping existing manifests valid. Implement integrity checks for snapshot verification, launch/completion drift, only declared intended configuration changes, pinned mappings, telemetry window, and quality evidence. Apply D1 metric-specific eligibility; report successful-call figures, per-run results, and mean/minimum/maximum/sample standard deviation per side. Provide formatter and tests. Preserve benchmark rules: six runs with identical declared scope/configuration and fresh clean state/session per run, separate per-run telemetry output, report every run without cherry-picking, end at draft PR creation, record review/approval/rejection/merge/external blockers separately, and account for Jira/GitHub side effects.
- **Acceptance Criteria**:
  1. Existing run manifests without `reproducibility` remain valid; populated blocks are validated.
  2. Integrity checks detect snapshot, launch/completion drift, undeclared configuration changes, mapping, telemetry-window, or quality-evidence problems.
  3. Input and output eligibility are independent; missing/failure counts and coverage are reported, material count differences disqualify eligibility, and cache-read/cache-write/reasoning do not invalidate input/output.
  4. Eligible savings are labelled "Measured successful-call token savings"; missing failed-call measurements are never represented as total workflow savings. Existing strict safeguards and rating meanings are preserved.
  5. Reports expose each run and mean/minimum/maximum/sample standard deviation for each side, with no cherry-picking or omission of runs.
  6. Tests cover optional-manifest compatibility, integrity failures, D1 eligibility and labels, per-run telemetry isolation, draft-PR endpoint/status recording, and statistics.
- **Complexity**: High
- **External or Human Decisions**: Benchmark worktrees and all six executions require separate approval; benchmark execution is not authorized by this plan approval.

#### V2-TASK-003 - Code review and fixes

- **Dependencies**: V2-TASK-002
- **Requirement Reference**: D1, D2, D3, D4, D5, D6
- **Expected files**: Files changed by V2-TASK-001 and V2-TASK-002.
- **Work**: Review the snapshot, manifest, integrity, eligibility, reporting, and test implementation against the approved decisions and frozen scope; fix identified defects.
- **Acceptance Criteria**:
  1. Review findings are resolved or explicitly documented as blockers; no unresolved finding is treated as approval.
  2. Implementation conforms to D1-D6 and introduces none of the prohibited Phase 1, telemetry-collection, or SDLC changes.
  3. Benchmark worktrees and executions remain gated on separate approval.
- **Complexity**: Medium
- **External or Human Decisions**: Human approval is required before benchmark worktrees or executions.

#### V2-TASK-004 - Procedure, rules, and example snapshot specification

- **Dependencies**: V2-TASK-003
- **Requirement Reference**: D1, D2, D3, D4, D5, D6
- **Expected files**: `docs/tokenomics.md`, `docs/changelog.md`, `tokenomics/config/phase2/snapshot-spec.example.json`.
- **Work**: Document the approved procedure and rules; add the example snapshot specification.
- **Acceptance Criteria**:
  1. Documentation records the approval status, separate approval gate for benchmark worktrees and six runs, and no-push/no-commit/merge/rebase restrictions.
  2. Documentation specifies D1-D6, snapshot capture/verification, per-run telemetry isolation, integrity checks, report fields, and draft-PR endpoint/status tracking.
  3. The example snapshot spec demonstrates explicit roots/roles and exact-path or `dir/**` allow-listing without credentials, secrets, excluded content, or outfile keys.
  4. Existing Phase 1 content and the protected scope remain unchanged.
- **Complexity**: Medium
- **External or Human Decisions**: Benchmark execution requires separate approval; documentation does not grant it.

#### V2-TASK-005 - Full verification and protected-file hash check

- **Dependencies**: V2-TASK-004
- **Requirement Reference**: D1, D2, D3, D4, D5, D6
- **Expected files**: Tests and TypeScript/build outputs as applicable; protected-file hash-check evidence.
- **Work**: Run full tests, typecheck, and build; perform the protected-file hash check.
- **Acceptance Criteria**:
  1. Full test suite, typecheck, and build succeed.
  2. Protected-file hashes confirm no unauthorized Phase 1 files/data, telemetry collection, or SDLC agents/prompts/skills/instructions/hooks were changed.
  3. Verification results are recorded; any failure or hash mismatch blocks approval/completion.
  4. This verification does not execute benchmark runs or authorize benchmark worktrees.
- **Complexity**: High
- **External or Human Decisions**: Human approval is required for benchmark worktrees and all six executions; no such approval is included here.

### Dependency order

```text
V2-TASK-001 -> V2-TASK-002 -> V2-TASK-003 -> V2-TASK-004 -> V2-TASK-005
```

