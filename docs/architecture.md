# Architecture — EPMCDMETST-52015

> **STATUS: PROPOSAL — DESIGN_APPROVAL PENDING.** This document is not an approved
> implementation contract. The observed product is the separate standalone repository at
> `C:\AI_Learning_EPAM\Capstone-Projects\bookstore-app` (inspected at
> `d94751aa6cfe8248594780153e24d6c132c2b8fd`); the current SDLC repository contains documentation,
> not a `bookstore-app/` product folder. Facts about current behavior are labeled as observations.
> Proposed changes and design choices below must not be treated as accepted requirements or
> authorization to plan or implement. Jira text supplies the story requirements; user
> clarifications and separate human design approvals are distinct from Jira text. No product files
> or tests were changed.

## 1. Scope and target boundary

This is a proposed response to Jira requirement **EPMCDMETST-52015, “Add filters to Non-Fiction book search results (parity with Fiction)”**, plus the user clarifications recorded in [requirements.md](./requirements.md). The user has not yet given a distinct explicit DESIGN_APPROVAL to this architecture retargeted to the existing application. Before the external target was discovered, the user explicitly approved ten proposed defaults for the superseded new-app design, covering multi-select formats/languages, date arithmetic and boundaries, strict validation, Clear All preserving sort, page limit 20/100, sort stability, and error/state behavior. Those approvals happened, but do not constitute approval of this retargeted architecture or authorization to plan or implement. Jira text remains the source of Jira requirements; human-approved defaults and the separate user clarifications are human-originated decisions, not Jira text.

**The product target is the existing standalone application** at:

```text
C:\AI_Learning_EPAM\Capstone-Projects\bookstore-app
```

It is a separate Git repository, inspected at clean `HEAD d94751aa6cfe8248594780153e24d6c132c2b8fd`. This SDLC repository is the documentation/artifact home only; it is not the product source repository. Do not create or recreate an in-repository `bookstore-app/` folder. Product implementation and product tests, if separately authorized after design approval, belong only in the standalone target repository. This documentation update changes no product code or tests.

The proposed target is a **surgical enhancement** of the existing TypeScript, Node HTTP, vanilla-DOM search app. Reuse its catalog, shared filter options, query pipeline, API server, UI and tests; do not scaffold a second application, replace the UI, or reseed the catalog.

**Documentation continuity:** the earlier feature design's overview, components, flow,
integration, technology, security, error handling, constraints, location, Clear All,
persistence and sorting topics are retained in the corresponding sections below. The old
claim that a new in-repository `bookstore-app/` must be built is superseded by the discovered
standalone target and the user's explicit direction. Earlier instructions to add a price field
or populate seed data are removed because both already exist and reseeding is prohibited.
The former single-select, ignore-invalid, reset-sort and retain-stale-results choices are
described as observed behavior where applicable rather than silently presented as the new
contract. The SDLC pipeline and Tokenomics are not implementation targets of this feature.

## 2. Existing system overview

**Observed at the inspected commit:** the application serves a browser UI and `GET /api/search` from its Node HTTP server (`src/api/start.ts`, `src/api/app-server.ts`); its seed catalog is loaded into memory from `src/catalog/seed-data.json`. Fiction and Non-Fiction share filter-option and sort-option definitions. The server-side query flow validates, filters, sorts and slices by page. Important limits: format/language are single-value, invalid optional filters are dropped, invalid sorts fall back to relevance, and limits over 100 are clamped. Browser persistence uses a `localStorage` adapter on initial category load only; switching category does not wire persistence. Other observed gaps are recorded in §9 and in [design-review.md](./design-review.md).

```mermaid
flowchart LR
    C[Customer] --> UI[Vanilla DOM browser UI]
    UI -->|GET /api/search; single-value query parameters| S[Node HTTP app server]
    S --> H[Search request handler]
    H --> V[Current filter validation and pagination parsing]
    V --> Q[Search pipeline]
    Q -->|category + predicates| M[In-memory seed catalog]
    Q --> F[Filter]
    F --> O[Stable sort]
    O --> P[Page slice]
    P --> H
    H -->|200 results or HTTP 400 {error: string}| UI
    UI <--> LS[Per-category localStorage adapter; wired on initial category only]
```

There is no database and no external service integration. The HTTP app server serves `public/` and compiled browser assets under `/app/` as well as the API. The standalone `createSearchServer` wrapper also uses the same search handler but is not the browser app's primary server.

## 3. Existing components and intended scope of change

| Existing component | Current responsibility and observed state | Proposed enhancement (retargeted design pending approval) |
|---|---|---|
| `src/catalog/book.ts`, `seed-data.json`, `seed-data.ts` | `Book` model and startup in-memory fixture. The seed contains 12 Non-Fiction and 11 Fiction books; `price` is a numeric USD amount with two decimal places; publication dates are generated from relative day offsets. | Preserve catalog contents, ordering, model and decimal USD representation. No reseeding, generated replacement catalog, cents conversion, or database. Using catalog order as a tie-break is a proposal. |
| `src/catalog/filter-catalog.ts` | Shared option lists already expose the four formats, four languages, three date windows, 3+/4+ ratings and the six supported sorts to both categories. Canonical values are lowercase where applicable (`ebook`, `english`). | Retain the shared source of truth and values. Ensure UI labels can be human-readable without changing API values. |
| `src/search/validate-filters.ts` | Validates category but currently silently drops invalid filters and converts an invalid sort to relevance. Its raw input and validated types are single-value filters. | Multi-select and strict-validation defaults were approved for the superseded new-app proposal; their use in this retargeted design awaits its distinct DESIGN_APPROVAL. The six sort choices are separately user-clarified. |
| `src/search/date-filter.ts` | Uses fixed millisecond windows (30, 182 and 365 days) and only checks a lower cutoff; it has no future-date upper bound. | UTC/calendar arithmetic and inclusive boundaries were among the defaults approved for the superseded proposal, not existing behavior or Jira text. Their application to this target awaits retargeted DESIGN_APPROVAL. |
| `src/search/query-builder.ts` | Applies category and single format/language predicates, date/rating filters, sort then pagination. Default limit is 20; limits above 100 are currently clamped. Stable ordering currently relies on stable `Array.sort()`. | Multi-value matching and sort stability were defaults of the superseded proposal. The user explicitly approved UI page size 5; the proposed API default of 5 and other API behavior still await target-specific review. The former 20/100 proposal remains historical. |
| `src/api/search-endpoint.ts`, `src/api/app-server.ts` | Expose JSON endpoints and serve the UI. Query extraction uses `URLSearchParams.get()` (one value); validation errors and unexpected errors are both currently returned as HTTP 400 with `{error: string}`. | Repeated-key support and strict-validation/error behavior were approved defaults for the superseded proposal; the retargeted endpoint contract is not yet approved. Preserve the existing server and route if approved. |
| `src/web/search-filters-panel.ts` | Shared presentation state, but format/language are each single-select. `clearAll()` clears sort as well as filters. | Multi-select and Clear All preserving sort were approved defaults for the superseded proposal. The latter is not a Jira criterion; applying these decisions to this target still awaits DESIGN_APPROVAL. |
| `src/web/results-view.ts` | Holds items/total/current page and refreshes on panel changes; supports a persistence port and does not expose page navigation. On failure it keeps old items visible. | Pagination UI and the previously approved error/state defaults remain part of the proposal for this target; loading/error/retry and persistence details require the distinct retargeted DESIGN_APPROVAL. |
| `src/web/filter-state-persistence.ts`, `src/web/browser-app.ts` | Adapter sanitizes values and catches storage-operation failures, but browser wiring only supplies persistence on initial category load. Access to `window.localStorage` occurs before adapter error handling; browser requests encode one format/language value. | Per-category wiring on switching and safe handling of storage-property access are proposed fixes. |
| `public/index.html`, `public/styles.css` | Existing search shell with category tabs, filter host, Clear All, error/summary and result-list elements. No pagination controls or explicit no-results content are present. | Pagination controls and explicit empty state are proposed UI changes. Keep the vanilla DOM UI and current layout if approved. |
| Existing tests under `tests/` | Acceptance, catalog option, search, API and server tests exist; current acceptance comments explicitly note that presentation reconstruction is not browser-refresh certification. | Existing tests encode current behavior, including limits/validation/Clear All; no new browser-level coverage is present. Any change to expectations or tests requires approval and must be made in the external target only. |

## 4. Proposed filter, sort and pagination behavior (awaiting approval)

Except for the explicitly approved UI page size 5 and URL fallback, the behaviors in this
section and §§5–6 are proposals for the external target. Some defaults were previously approved
for a superseded new-app proposal; that historical approval does not satisfy the separate
DESIGN_APPROVAL gate for this target. Jira and separate user clarifications remain distinct.

### Filter semantics

- Both categories use the same four groups and option values: formats `hardcover`, `paperback`, `ebook`, `audiobook`; languages `english`, `spanish`, `french`, `german`; date windows `last-30-days`, `last-6-months`, `last-year`; and rating thresholds `3` and `4`.
- Format and language are **multi-select**. Selected values within either group use OR semantics. Date and rating are **single-select**.
- Different filter groups combine with AND semantics, including category. Rating is cumulative: a 3+ selection includes every book whose average is at least 3; 4+ includes every book whose average is at least 4.
- Changing a filter resets to page 1. Changing sort also resets to page 1 while preserving the active filters.
- **Clear All Filters** clears format, language, date and rating selections, resets to page 1, and preserves the active sort. The refreshed results are the selected category's unfiltered results in that sort order.

### Date-window semantics (previously approved default; retargeted design pending)

Evaluate one request-time instant in UTC for the whole search:

- `last-30-days`: `publicationDate >= now - 30 * 24 hours` and `publicationDate <= now` (rolling 30 days).
- `last-6-months`: `publicationDate >= now minus 6 UTC calendar months` and `publicationDate <= now`; do not substitute 182 days.
- `last-year`: `publicationDate >= now minus 1 UTC calendar year` and `publicationDate <= now`; do not substitute 365 days.

The lower and upper boundaries are inclusive. Future-dated records are excluded. The same injected `now` must be used for all date comparisons within a request.
For month/year subtraction, a proposed edge rule is to clamp the day to the last day of the
target UTC month (including leap years) while retaining the UTC time of day. This resolves an
implementation ambiguity for review; it is not Jira text or a separate historical approval.

### Sort options and proposed stability rule

The six supported values were separately clarified by the user:

1. `price-high-to-low`
2. `price-low-to-high`
3. `rating-high-to-low`
4. `publication-date-newest`
5. `publication-date-oldest`
6. `relevance`

`relevance` currently preserves catalog order (no new relevance scoring is specified). Stable sorting currently preserves relative order for equal keys. Explicit catalog-order tie-breaking was approved as a default for the superseded proposal; its adoption in this retargeted design awaits DESIGN_APPROVAL. Prices remain the existing decimal USD values; sort numerically without converting or reinterpreting them.

### Pagination

The current query defaults to page `1` and limit `20`, clamps limits above `100`, and returns an empty page for a page beyond available results. The user separately clarified that sort remains active while paging, Previous/Next are disabled at their respective boundaries, and pagination does not wrap. The user has explicitly approved **UI page size `5`** for this external app, making the existing 12-record Non-Fiction seed exercise two Next/Previous transitions (12 / 5 = pages 1-3) without reseeding. Propose also changing the omitted API limit to 5 and accepting explicit API limits 1–100 with rejection outside that range (§5); these API choices and their compatibility effects need target-specific review. The former 20/100 defaults remain historical approvals for the superseded new-app proposal only.

Proposed UI calculation, with `limit = 5`: `lastPage = max(1, ceil(total / limit))`; Previous is disabled on
page 1, Next on `lastPage`, and both are disabled for zero matches. Each navigation request
uses the unchanged category, filters, sort and limit. A filter or sort change starts at page 1.
The 12-record Non-Fiction catalog now yields 3 pages at the approved default size; preserve
the production catalog and verify adjacent pages plus boundaries in the external app without
reseeding or introducing a database.

## 5. Proposed HTTP integration contract (awaiting approval)

The browser and server communicate only through same-origin HTTP. The existing route remains:

```text
GET /api/search
```

| Query parameter | Contract |
|---|---|
| `category` | Required; exactly `fiction` or `non-fiction`. |
| `format` | Zero or more repeated keys, each a supported format. |
| `language` | Zero or more repeated keys, each a supported language. |
| `publicationDate` | Optional single supported date window. |
| `minRating` | Optional single numeric threshold `3` or `4`. |
| `sort` | Optional; one of the exact six sort values; defaults to `relevance`. |
| `page` | Optional positive integer; defaults to `1`. |
| `limit` | Optional integer from `1` through `100`; omitted defaults to `5` (proposed API change). The UI always explicitly sends `5`. |

Example:

```text
/api/search?category=non-fiction&format=hardcover&format=paperback&language=english&language=french&publicationDate=last-6-months&minRating=3&sort=price-high-to-low&page=1&limit=5
```

Repeated values are the canonical array encoding. A malformed or unsupported supplied value is not ignored or converted to a default; it returns HTTP 400. A valid combination with no matching books returns HTTP 200 with an empty `items` array and `total: 0`.
Proposed parsing uses all occurrences for format/language, validates each, and rejects repeated
singleton parameters and duplicate or more than four format/language values rather than
silently selecting the first. A single existing format or
language query remains valid. Both `createAppServer` and the API-only `createSearchServer`
must pass the same parsed representation to the shared handler; otherwise their contracts
would diverge. This is a breaking change for clients relying on ignored invalid values,
clamped limits, default limit 20, first-value-only parsing, or the existing string error body;
review those
compatibility effects before approval.

The success body retains the existing fields:

```json
{
  "items": [],
  "total": 0,
  "page": 1,
  "limit": 5
}
```

Bad requests use structured JSON, for example:

```json
{
  "error": {
    "code": "INVALID_FILTER",
    "message": "Unsupported format value",
    "field": "format"
  }
}
```

Use HTTP 400 for invalid/missing category, filter, sort, page or limit. For nonempty results,
a positive page beyond `ceil(total / limit)` is also 400 with proposed code
`PAGE_OUT_OF_RANGE`; for zero results, page 1 is valid and returns the empty 200 response
above, while later pages return that same code. Unexpected server
failures use a non-400 server status and structured JSON rather than masquerading as invalid
input. The browser should safely handle malformed error bodies and network failures. Exact
human-facing error wording is not part of the Jira acceptance criteria.

## 6. Proposed browser state, persistence and failure handling (awaiting approval)

The following protocol is **proposed for review**, not an implementation or a new approved
requirement. It revises the former storage-first proposal in response to DR-029–033. The page URL
fallback and UI size 5 are approved choices; the detailed precedence, sharing, migration and
restoration policies below are not. Reuse the vanilla DOM and adapt the existing persistence
port; no server session or database is introduced.

### Complete snapshot and URL encoding

The in-memory snapshot is `{version, active, categories, page, limit}`. `active` is `fiction` or
`non-fiction`. `categories` contains **both** categories, each with `formats` and `languages`
arrays, nullable `publicationDate` and `minRating`, and a `sort`. All values use the §4
allow-lists; `sort` is explicit including `relevance`. `page` is the active category's positive
integer page and `limit` is exactly `5`. Empty arrays and nulls explicitly mean no filters;
they are not missing fields. Defaults are Fiction active, both categories unfiltered with
relevance, page 1, limit 5. The snapshot contains no error, result, book ID or personal data.

Propose exactly one namespaced page-query parameter `bs` whose percent-encoded UTF-8 value is
the complete version-1 JSON snapshot. For example, before URL encoding:

```json
{"version":1,"active":"non-fiction","categories":{"fiction":{"formats":[],"languages":[],"publicationDate":null,"minRating":null,"sort":"relevance"},"non-fiction":{"formats":["hardcover"],"languages":[],"publicationDate":null,"minRating":4,"sort":"price-high-to-low"}},"page":2,"limit":5}
```

Identify `bs` by its decoded query-key name, including alternate percent-encodings. Parsing
distinguishes: **absent** (zero `bs` keys); **valid** (one strictly decoded, complete,
allow-listed snapshot); and **malformed** (duplicate `bs`, invalid percent/UTF-8/JSON, missing
or extra fields, unsupported version/value, duplicate or excessive array selections, invalid
positive safe-integer page, or any limit other than 5). Apply a proposed 2 KiB encoded `bs` limit
before decoding; arrays have at most the four distinct catalog options each. Validate object
shapes, types and bounds before using any value, including storage snapshots. Canonical encoding
uses fixed field/category order and catalog order for arrays; normalization never changes meaning.
`URLSearchParams` has forgiving decoding, so strict percent and UTF-8 validation must precede
its decoded-value use. A page URL using another limit is malformed, not silently mapped to 5;
this is distinct from direct API callers' proposed 1–100 range. Old unnamespaced keys such as
`category`, `page` or `limit` are unrelated parameters, not partial `bs` state.

### Authority, startup and reconciliation

| Page URL classification | Initial authoritative snapshot and storage behavior |
|---|---|
| Valid `bs` | Entire URL snapshot wins, including active category, both categories' intentionally empty selections, sort and page. Never merge from storage or let stored active category override it. Validate first; only then optionally reconcile storage by writing this snapshot. If normalization is attempted, it must be semantically identical to the validated URL and preserve all unrelated URL parts. |
| Absent `bs` | Try the complete version-1 storage snapshot; if valid, use it. If missing, try legacy category entries as described below; otherwise use defaults. Attempt to put the chosen complete snapshot in the URL before persisting it. |
| Malformed `bs` | Use defaults for the **whole** snapshot, without reading storage as an authority or salvaging partial fields. Show a non-sensitive invalid-link notice. Do not modify the malformed URL or storage at startup; never submit malformed values to the API. A subsequent user state change may replace `bs` with a complete valid snapshot. |

On startup determine authority before any writes or search. For a valid URL, even a successful
`getItem` yielding a conflicting older snapshot cannot override or rewrite it. Once URL state
is chosen, a guarded storage write may synchronize it; a failed write leaves URL authority
unchanged. This remains true when reads succeed but writes fail, and when storage later recovers:
retry writes **from the current in-memory/URL state to storage**, never reload storage over it.
For example, after a failed storage write, a successful URL write for Non-Fiction Clear All
contains explicit empty arrays; reload restores those arrays and Non-Fiction even if old Fiction
or old filters remain in storage. The next successful storage write reconciles the snapshot.
No timestamp or in-memory failure flag is needed to choose between valid URL and storage.

Propose one atomic JSON value under a new versioned localStorage key
`bookstore-app:search-state:v1`, containing the same complete snapshot. Guard property
acquisition and every read/write; use whole-snapshot validation. With absent URL and no new key,
read the existing `bookstore-app:filters:fiction` and `bookstore-app:filters:non-fiction` keys
independently: accept valid legacy scalar format/language as one-element arrays, valid legacy
other fields as their values and absent fields as defaults. Discard a malformed category entry
as a whole, not the other category. Legacy has no active-category or page record: use Fiction
and page 1. A corrupt new snapshot uses defaults rather than mixing it with legacy data; do not
delete legacy keys. Migrate by writing the new complete snapshot after URL handling; never
use legacy or new storage to fill fields of a valid or malformed URL. Storage errors, corrupt
data and absence do not crash the UI.

### Changes, history, sharing and failures

For each UI filter, sort, Clear All, category or page action, first update the in-memory
snapshot; filter/sort/Clear All and category changes set page 1; Clear All clears only the
active category's filters, preserving its sort as proposed in §4. Switching restores the
other category's in-memory filters/sort. Then attempt `history.replaceState` with a URL based
on the **current** URL, replacing only all `bs` occurrences with one canonical value. Preserve
the pathname, origin and fragment, and preserve the raw encoding, value and relative order of
every unrelated query parameter, including duplicates; splice the encoded `bs` component into
the raw query rather than reserializing unrelated components. Never assign `location` or
navigate as an error workaround. Guard URL
construction, history access and writes; a thrown/absent history API must leave the last URL
untouched. Then attempt the whole-snapshot storage write regardless of URL-write outcome, and
search with the in-memory state. Do not put an incomplete or unvalidated snapshot in either
sink. Retry failed writes on later actions and on a recovery/retry action; retry from memory,
not by reading stale storage. Clear the warning only after rechecking the conditions below.

A **valid** `bs` is the shared-link contract: recipient storage is irrelevant for both
categories; category, empty filters, sorts and active page travel with the link. Copying an
absent-state URL does not promise to reproduce the sender's view: the recipient may use their
own storage. No special share operation is assumed. Refresh restores the encoded page, not
automatically page 1. If the refreshed/shared page no longer exists because results changed,
the proposed API returns `PAGE_OUT_OF_RANGE`; the UI resets to page 1, updates both sinks by
the same protocol, and requests page 1. Do not treat other 400s, network errors or an obsolete
response as an out-of-range correction.

`replaceState` does **not** create an entry per change: Back/Forward traverses existing browser
entries, not individual filter actions. On `popstate` or equivalent restored navigation,
invalidate in-flight requests, reclassify the actual URL by the startup table, replace the
in-memory snapshot, render and request the newly authoritative state. Do not overwrite that
entry from the previous in-memory view. Reconciliation after a valid navigation is URL to
storage only. A navigation to an absent URL may restore storage; a malformed one uses defaults
and displays the notice. Ordinary fragment and unrelated-parameter changes are preserved.

**Durability and warning:** after any attempted write, read and classify the actual current
page URL to verify its state; a successful history call alone is not proof of a matching URL.
Refresh is assured only under the
assumption that the browser retains and reloads the same URL or the successfully read-back
storage value, without independent modifications. A valid current URL must semantically match
the entire in-memory snapshot to be a usable refresh source. If the URL remains valid but
stale after a failed history write, even successful storage writes cannot help: URL precedence
would restore the stale state, so show a visible, non-sensitive warning that current selections
may not survive refresh. With an absent URL, successful storage write **and read-back**
of an identical snapshot can serve as the source; if the URL is malformed, storage is not a
source. If neither usable source matches, keep the current selections and matching results in
memory, visibly warn and offer retry; distinguish this from a search error or no results.
Never claim a guarantee when both mechanisms fail, or when a stale valid URL defeats storage.
Availability, retention, private browsing, concurrent tabs/external storage changes, clearing
data, and history mutation can change after a successful check; cross-tab synchronization and
crash-proof durability are not promised. Human acceptance of the supported-browser and
dual-failure limitation remains required because Jira states refresh persistence.

### Privacy, bounds and trust

The URL exposes **both** categories' browsing preferences, sort and page through copied links,
browser history, referrers, server/proxy logs and analytics. It must not include credentials,
personal data, book IDs, transient errors or raw catalog content. Obtain product/privacy review
of sharing and disclosure, and assign deployment ownership for referrer policy and redaction/
retention of query strings in server, proxy and analytics logs before deployment. Propose a
restrictive `Referrer-Policy: no-referrer` and no raw `bs` or API query logging; actual policy,
coverage and operational owners require human approval. Bound total HTTP query size (proposed
8 KiB) and repeated API values (at most four distinct values per multi-select), reject excess
before expensive processing, and use bounded/sanitized client errors without reflecting raw
untrusted input. Avoid logging raw rejected input; render all notices and errors as text.

The UI must distinguish:

- **Results:** show only the current successful response.
- **No results:** show an explicit “No results found” message for a valid empty response; do not fall back to unrelated catalog entries.
- **Request/API error:** preserve the user's selected filters and sort, show an error and retry action, and do not misreport the failure as no matches.
- **In-flight requests:** clear or hide prior items and mark loading immediately. Use a
  monotonically increasing request/view generation (or equivalent) across category switches as
  well as within a view; ignore obsolete successes and failures, including final renders from an
  obsolete category. Do not present prior results as though they matched the newly selected state.

All rendering continues to use DOM APIs and text content, not HTML interpolation of catalog or error strings.

## 7. Proposed data flow (not the current browser wiring)

```mermaid
sequenceDiagram
    actor Customer
    participant DOM as Existing browser UI
    participant URL as Page URL and guarded history
    participant Store as Guarded snapshot storage
    participant Server as Existing app-server
    participant Handler as search-endpoint handler
    participant Search as validate + query builder
    participant Catalog as Existing in-memory seed

    Customer->>DOM: Open or reload page
    DOM->>URL: Classify complete bs snapshot
    URL-->>DOM: Valid, absent, or malformed
    Note over DOM,Store: Valid URL wins; consult storage only if bs absent
    DOM->>Store: Reconcile chosen snapshot (guarded)
    DOM->>Server: GET /api/search with active state and limit 5
    Server->>Handler: Parse URL, including repeated keys
    Handler->>Search: Validate all values and pagination
    Search->>Catalog: Read existing ordered catalog
    Search->>Search: Category/filter -> stable sort -> page slice
    Search-->>Handler: Search result
    Handler-->>DOM: 200 JSON or structured error JSON
    DOM-->>Customer: Results, explicit empty state, or retryable error

    Customer->>DOM: Change filters, category, sort or page
    DOM->>URL: Guarded replaceState of complete snapshot
    DOM->>Store: Guarded whole-snapshot write
    Note over DOM: Warn if neither source would restore current state
    DOM->>Server: Search current state; limit 5
```

The invariant pipeline is:

```text
parse request -> validate all values -> category and filters -> stable sort -> paginate -> JSON response
```

## 8. Technology and operational constraints

- Keep the existing standalone package: TypeScript ES modules, current npm scripts and dependencies.
- Keep Node's built-in HTTP server and current same-origin API/static serving; do not introduce a web framework.
- Keep the existing vanilla DOM browser UI; no front-end framework is required.
- Keep the in-memory seed catalog and current USD decimal price representation; no database or external integration.
- Keep default server port `3000` (`PORT` environment override remains supported).
- Respect the target package's existing `process.cwd()` assumptions when loading seed and static files.
- Keep product source and tests in the external target repository only. The current SDLC workspace is the approved home for this architecture artifact.

### Security and trust boundaries

The browser and any other caller are untrusted: the server validates every submitted value
against the shared catalogs and pagination rules (§5), independent of browser validation.
Saved browser state is likewise untrusted (§6). Keep rendering catalog and error text through
DOM text APIs; preserve the existing static-file path containment in `app-server.ts`. No
credential, authentication or authorization change is part of this story; the inspected demo
does not establish an authorization model, so this design does not claim one. Filter state is
local browser data, not a server session. Same-origin HTTP and local storage are existing
integration choices, not a new external service or database.

## 9. Requirement traceability and implementation gaps

The middle column records inspected behavior in the external repository. The right column is a
proposal, not an approved implementation instruction. Jira and user clarifications remain the
only acceptance authority; this table does not add acceptance criteria.

| Jira requirement or user clarification | Observed implementation | Proposed gap / design choice |
|---|---|---|
| Non-Fiction exposes same filters/options as Fiction | Shared lists in `src/catalog/filter-catalog.ts`; both categories use the same panel and search pipeline. | Preserve this shared path and verify the browser controls for both tabs. |
| Jira format and language filters (Jira explicitly says selected language(s)); historical multi-select default | Options exist, but `SelectedFilters`, validation and UI currently permit one format and one language. | Propose arrays for both groups, toggling multiple choices, repeated query keys and OR matching within each group. Multi-select formats and its exact encoding are historical design defaults, not verbatim Jira criteria. |
| Date filter options and results | `date-filter.ts` uses 30/182/365-day milliseconds and lacks an upper bound. | Exact UTC/calendar arithmetic and inclusive boundaries are not specified in Jira; they were approved as defaults for the superseded proposal. Applying them here awaits retargeted DESIGN_APPROVAL. |
| 3+ and 4+ customer-review filters | Cumulative threshold is already implemented in `query-builder.ts` and exercised by tests. | Preserve cumulative semantics and single selection; include regression coverage while changing surrounding query types. |
| Exact six sorting options | All six are already listed in `filter-catalog.ts`; query builder implements the corresponding sorts and relevance order. | Keep exactly these options, validate strictly and guarantee catalog-order ties explicitly. |
| Sorting works with active filters | Search pipeline already filters before sorting. | Preserve the order and ensure browser state and every page request retain the selected sort and filters. |
| Clear All removes filters and shows unfiltered category results | `SearchFiltersPanel.clearAll()` currently removes sort too. | Preserving sort on Clear All was approved for the superseded proposal; it is not specified by Jira. Its application here awaits retargeted DESIGN_APPROVAL. |
| State persists after refresh (DR-024, DR-029–032) | Persistence adapter exists; browser only wires it on initial category load, sanitizes fields individually and always starts on Fiction. | Propose complete URL-first snapshots and guarded reconciliation (§6), including stale-storage, empty-state and dual-failure handling. URL fallback is approved; DR-024/029 require re-review and the persistence limitation needs human acceptance. |
| No matching books | Search can return an empty page, but browser has no explicit “No results found” message. | Add a distinct empty state; never show unrelated prior/catalog records as matches. |
| Filters maintained during pagination; exact boundary/no-wrap clarification | API pipeline has page and limit; UI has no pagination controls. | Add Previous/Next controls and preserve filters/sort; disable at first/last page and when empty; no wrapping. With limit 5, the 12-record Non-Fiction catalog provides pages 1-3 for browser-level boundary and retention coverage. |
| Human-approved defaults for the superseded new-app proposal (not Jira criteria) | Category/page errors may be 400, but optional invalid filters are ignored, invalid sort defaults, limit is clamped, and error body is a plain string. | Strict validation, error/state behavior, and page/limit defaults were approved for that prior proposal. The target-specific contract is still awaiting a distinct DESIGN_APPROVAL. |
| Refresh persistence, no-results, filter/sort retention during pagination | `ResultsView` retains previous items after failure; direct browser storage access can throw; no retry UI or pagination controls exist. The browser markup has no explicit empty state. | Safe storage acquisition, stale-response protection, retry behavior, and no-results/error rendering are sensible proposals but need design approval; do not claim they are implemented. |
| Existing product identity and data representation | Standalone app, existing 12/11 category seeds, decimal USD prices, vanilla UI, default port 3000. | Preserve all of these; do not scaffold, replace, reseed or relocate the product. |

Relevant existing test files to extend include:

- `tests/acceptance/non-fiction-filters.test.ts`
- `tests/search/validate-filters.test.ts`
- `tests/search/date-filter.test.ts`
- `tests/search/query-builder.test.ts`
- `tests/api/search-endpoint.test.ts`
- `tests/api/app-server.test.ts`
- `tests/catalog/filter-catalog.test.ts`
- `tests/web/search-filters-panel.test.ts`, `tests/web/results-view.test.ts` and
  `tests/web/filter-state-persistence.test.ts`

The current acceptance suite includes presentation-object reconstructions, not a real browser
refresh test. Proposed verification, if separately authorized:

- Unit tests: all options and both categories, OR within and AND across groups, cumulative
  ratings including exact 3/4 boundaries, date cutoffs/future and calendar edges with a fixed
  clock, all six sorts and catalog-order ties, and page bounds and zero matches.
- Update existing tests that encode single-select, ignored invalid filters, invalid-sort
  fallback, limit clamping, Clear All resetting sort, stale results and beyond-last empty
  slices; preserve applicable Fiction and cumulative-rating regressions.
- HTTP integration through **both** server wrappers: repeated keys, singleton duplicates,
  strict bad inputs and response shapes, no-match page 1 versus out-of-range pages, and
  filter/sort/page ordering and retention.
- Real browser/DOM coverage: Non-Fiction selection then actual refresh and restored active
  tab, category switching, legacy/corrupt state, storage acquisition and operation failures,
  Clear All, empty/error/retry/loading, out-of-order cross-category responses and non-wrapping
  Previous/Next including sort retention. Use injected test data or a small test limit for
  multi-page cases; do not reseed the catalog.
- Actual browser reloads with pre-existing stale storage, read-success/write-failure and
  subsequent recovery: verify Non-Fiction, filters, Clear All's empty arrays, matching results
  and URL-first storage reconciliation. Exercise shared links conflicting with recipient
  storage, inactive-category state, absent versus malformed/duplicate/oversized `bs`, strict
  decoding, legacy migration, other query parameters and fragment, Back/Forward, thrown history
  and storage writes, retry and the visible warning when a stale URL defeats working storage.
- Against the unchanged fixture, navigate 4★+ sorted price-high-to-low through page 1
  `nf6, nf1, nf9, nf11, nf7`, page 2 `nf3`, and back, checking controls, sort and filters.
  Verify no results and Fiction regression. Fix the clock or use isolated test data for date
  edge cases. Verify omitted/valid/invalid limits via both API wrappers and URL restoration;
  no individual format/language filter is claimed to produce multiple fixture pages.

These are coverage proposals, not test results. No tests, builds or product runtime commands
were executed as part of this architecture task.

## 10. Assumptions and remaining human decisions

### Existing facts and proposed assumptions

- The Jira text and user clarifications in `requirements.md` are authoritative; this architecture is still under review. The external repository's README and current behavior are evidence about the product, not requirements.
- Catalog identifiers/order, category counts, seed dates as currently generated, schema, numeric USD prices and port are existing product characteristics to preserve.
- The story requires a no-results message and no unrelated books. Jira does not specify an API error contract or refresh page-number behavior; prior human-approved defaults for error/state behavior applied to the superseded proposal, not this retargeted target.
- DR-023's UI page-size choice is resolved: 5 yields 3 unfiltered Non-Fiction pages in the existing 12-record catalog. The proposed API default and maximum remain review decisions (DR-033).
- DR-024 and blocking DR-029 are addressed by a proposed protocol, **not declared resolved**:
  re-review and actual browser verification are outstanding. Even with guarded writes, refresh
  cannot be guaranteed when the browser cannot retain an authoritative current snapshot.
- Error-code names, status handling for unexpected failures, date edge semantics, and UI states were among prior human-approved defaults for the superseded proposal; they are not approved implementation details for the retargeted target.
- The story requires selected filters to survive refresh; sort and page restoration are not
  explicitly required. Persisting sort and restoring a valid encoded page are proposals.
- The legacy documentation's in-repository target and new price/seed instructions are
  superseded for the reasons in §1; no other product or SDLC architecture change is proposed.

### Approval gate

**DESIGN_APPROVAL is pending.** The previously approved defaults are historical decisions for
the superseded new-app proposal; this retargeted design needs distinct explicit approval.
Blocking DR-029 requires a subsequent design re-review, not performed here. Present remaining
decisions on URL-first sharing/empty-state and page restoration; dual-failure support and
acceptance of the refresh limitation; privacy disclosure, referrer/log controls and ownership;
API default 5, maximum/rejection, bounded inputs and client compatibility; legacy migration;
multi-select, Clear All, sort ties, structured errors, out-of-range handling, calendar edges,
loading/retry and other historical defaults. These are not new Jira requirements or previously
approved target decisions. DR-034 browser verification and DR-037 documentation reconciliation
remain separately authorized follow-ups. Stop before design review, planning or implementation.
