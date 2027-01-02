# Tokenomics: Observability, Analysis and Reporting

> **Source:** Tokenomics capability requests (no Jira ID assigned). Sections 1–10 describe the
> Phase 1 foundations; dated observations and benchmark plans are historical. Section 12 covers
> analysis and comparison, section 13 retains the separately approved v2 benchmark plan, and
> section 14 is the current guide to scoped ingestion, evidence evaluation and consolidated
> reporting. This document does not establish a benchmark result.

## 1. Purpose

Measure actual AI model usage of the Copilot-driven SDLC agents, persist it without a database,
and produce baseline reports. Only values emitted by a verified telemetry source are reported.
Nothing is estimated from prompt length, response length, file size or character counts.

## 2. Execution Architecture Context

The SDLC agents run inside VS Code Copilot Chat (`.github/agents/*.agent.md`); model calls are made
by the Copilot runtime, not by this repository's TypeScript. Tokenomics therefore **observes** the
runtime's OpenTelemetry output after the fact. It does not wrap, modify or replace agents,
orchestration, hooks, skills, prompts or instructions. The following diagram shows the Phase 1
flow; later analysis and reporting are described in sections 12 and 14.

```
VS Code Copilot Chat (agents, subagents, tools)
        │  OpenTelemetry file exporter (JSONL)   ← configured by the user, content capture OFF
        ▼
copilot-spans.jsonl ──▶ JsonlFileTelemetrySource ──▶ span-parser ──▶ normalizer (allow-list)
                                                                          │
                                                                          ▼
                                                tokenomics/data/executions.jsonl (append-only)
                                                                          │
                                          SpanTree attribution ◀──────────┤
                                                                          ▼
                                     baseline-report (+ optional pricing) ──▶ tokenomics/reports/*.json
                                                                          └─▶ tokenomics/data/baselines/<name>.json (immutable)
```

## 3. Components

| File | Responsibility |
|---|---|
| `src/tokenomics/model.ts` | Data model: `RawSpan`, `SpanRecord`, `TokenMeasurement`, `DerivedMeasurement`, `AgentAttribution` |
| `src/tokenomics/telemetry/attribute-keys.ts` | Documented attribute keys and the persistence allow-list |
| `src/tokenomics/telemetry/span-parser.ts` | Classifies records (typed span/metric, untyped span, OTLP/JSON, metric envelope, log); parses spans with flat or nested parent ids and HrTime or millisecond timestamps |
| `src/tokenomics/telemetry/telemetry-source.ts` | Replaceable `TelemetrySource` interface; `JsonlFileTelemetrySource` |
| `src/tokenomics/normalizer.ts` | Converts spans to metadata-only `SpanRecord`s; strict token parsing |
| `src/tokenomics/attribution.ts` | `SpanTree`: agent ownership from trace/span relationships only |
| `src/tokenomics/execution-store.ts` | JSONL store with de-duplication; immutable baseline snapshots; report files |
| `src/tokenomics/pricing.ts` | Pricing config validation and cost calculation |
| `src/tokenomics/baseline-report.ts` | Aggregation, coverage, cost summary |
| `src/tokenomics/ingest.ts` | Ingestion pipeline used by the CLI |
| `src/tokenomics/report-formatter.ts` | Console rendering (`unavailable`, never `0`, for missing data) |
| `src/tokenomics/tokenomics-cli.ts` | `ingest`, `report`, `baseline` commands |

## 4. Telemetry Source

### 4.1 Verified from live telemetry (VS Code 1.150.0, 2026-12-14/16)

**Custom SDLC agents run in the Agent Host.** Its file (`chat.agentHost.otel.outfile`) is the primary
source. The extension-host file (`github.copilot.chat.otel.outfile`) only contained background calls
(chat-title generation, embeddings).

Agent Host file (`agent-host.jsonl`):

- Typed records: `"type": "span"` (parsed) and `"type": "metric"` (skipped). Untyped
  `vscode.agent_host.*` / `vscode.chat.*` session and timing spans are also present.
- The parent is a flat `parentSpanId`. Runtime spans use HrTime `[seconds, nanoseconds]`; untyped
  `vscode.*` spans use epoch **milliseconds**.
- `chat` spans carry `gen_ai.usage.input_tokens`, `output_tokens`, `cache_read.input_tokens`,
  `cache_write.input_tokens` and `reasoning.output_tokens`. In every observed call,
  cache read + cache write ≤ input (subsets of input).
- `invoke_agent` spans carry the opaque runtime id `gen_ai.agent.name` (`vscode-agent-<hash>`),
  `github.copilot.agent.type`, `gen_ai.agent.description` (`"<agent-name>: <description>"`) and usage
  that **exactly equals the sum of their child `chat` spans** (verified: 7 children, 2,154,995 in /
  6,675 out).
- An `invoke_agent` span is exported only when the agent turn ends. Chats of a still-running turn appear
  first with a parent that is not yet in the file (reported as `broken-parent-chain` until it arrives).
- Failed model calls (`status.code: 2`) carry no usage attributes and are reported as unavailable.

Extension-host file (`copilot-spans.jsonl`): untyped spans with `parentSpanContext.spanId` and HrTime,
plus `scopeMetrics` envelopes and log records, which are skipped.

The existing Claude Code collector on `127.0.0.1:4317/4318` is **not** used: it has no traces pipeline
and forwards to an external endpoint.

### 4.2 Capturing telemetry (user action — not performed by this module)

Add to **user** settings (not the repository), then fully quit and restart VS Code. The Agent Host
reads these settings only at startup; Reload Window does not restart it.

```json
{
  "chat.agentHost.otel.enabled": true,
  "chat.agentHost.otel.exporterType": "file",
  "chat.agentHost.otel.outfile": "C:\\Users\\<you>\\copilot-otel\\agent-host.jsonl",
  "chat.agentHost.otel.captureContent": false,
  "github.copilot.chat.otel.enabled": true,
  "github.copilot.chat.otel.exporterType": "file",
  "github.copilot.chat.otel.outfile": "C:\\Users\\<you>\\copilot-otel\\copilot-spans.jsonl",
  "github.copilot.chat.otel.captureContent": false,
  "github.copilot.chat.otel.captureIdentity": false
}
```

Use a real path: `<` and `>` are invalid in Windows paths and make the exporter fail with `ENOENT`.

## 5. Data Model and Measurement States

| State | Meaning | Example |
|---|---|---|
| `measured` | Value read verbatim from a telemetry attribute | `{ "status": "measured", "value": 500, "attribute": "gen_ai.usage.input_tokens" }` |
| `derived` | Computed only from measured values | `totalTokens` = input + output when both are measured |
| `unavailable` | Attribute absent (`missing`) or not a non-negative integer (`invalid`); value `null` | `{ "status": "unavailable", "value": null, "reason": "missing" }` |

A measured `0` is a real zero. Aggregates sum measured values only; if nothing was measured the
sum is `null` and is rendered `unavailable`. Each total carries `measuredCount`, `unavailableCount`
and `complete`.

### 5.1 Persisted record (`executions.jsonl`, one JSON object per line)

```json
{
  "schemaVersion": 2,
  "recordId": "<traceId>:<spanId>",
  "executionId": "<--execution-id or traceId>",
  "jiraKey": "<--jira-key or null>",
  "traceId": "…", "spanId": "…", "parentSpanId": "… | null",
  "operation": "invoke_agent | chat | execute_tool | other",
  "spanName": "chat claude-opus-5.5",
  "agentName": "vscode-agent-<hash> | null", "agentType": "custom | null",
  "agentDisplayName": "sdlc-orchestrator | null", "agentDisplayNameSource": "description-prefix | null",
  "conversationId": "…",
  "provider": "github", "requestModel": "…", "responseModel": "…", "toolName": null,
  "startTime": "ISO-8601", "endTime": "ISO-8601", "durationMs": 1234, "statusCode": "unset",
  "usage": {
    "inputTokens":  { "status": "measured", "value": 500, "attribute": "gen_ai.usage.input_tokens" },
    "outputTokens": { "status": "measured", "value": 100, "attribute": "gen_ai.usage.output_tokens" },
    "cacheReadInputTokens":     { "status": "measured", "value": 300, "attribute": "gen_ai.usage.cache_read.input_tokens" },
    "cacheWriteInputTokens":    { "status": "measured", "value": 190, "attribute": "gen_ai.usage.cache_write.input_tokens" },
    "cacheCreationInputTokens": { "status": "unavailable", "value": null, "reason": "missing", "attribute": "gen_ai.usage.cache_creation.input_tokens" },
    "reasoningOutputTokens":    { "status": "measured", "value": 20, "attribute": "gen_ai.usage.reasoning.output_tokens" },
    "totalTokens": { "status": "derived", "value": 600, "derivedFrom": ["…input_tokens", "…output_tokens"] }
  },
  "observedAttributeKeys": ["gen_ai.usage.input_tokens", "…"],
  "droppedAttributeCount": 3,
  "telemetry": { "format": "typed-span | untyped-span | otlp-json", "sourceFile": "agent-host.jsonl", "serviceName": "github-copilot", "scopeName": "…", "ingestedAt": "ISO-8601" }
}
```

Cache-read and cache-write tokens are subsets of input; reasoning tokens are a subset of output. They
are reported alongside the input/output totals and never added to them. `cache_write` is kept separate
from `cache_creation` because their equivalence is not documented. Each measurement records its
source attribute name.

Only allow-listed metadata attributes are read. Dropped and only counted:

- prompt/response messages and tool arguments/results
- `enduser.pseudo.id` and other identity attributes
- git repository, branch and commit, and GitHub org
- MCP server, skill and custom-agent context lists
- process details and agent descriptions

`spanName` is rebuilt from allow-listed fields: `<operation> <agent|model|tool>`, or the leading schema
identifier for other spans. This is because raw span names embed attribute values, such as the
executable name on `execute_tool` spans. Only the telemetry file name (not its directory) is stored.

## 6. Agent Attribution

`SpanTree` assigns each model call to an agent using trace evidence only:

1. the span is itself a named `invoke_agent` span (`self-invoke-agent`), else
2. the nearest `invoke_agent` ancestor via `parentSpanId` in the same trace (`ancestor-invoke-agent`), else
3. a `gen_ai.agent.name` emitted on the span itself by the runtime (`span-attribute`).

Otherwise the call is `unattributed` with a reason: `no-agent-ancestor`, `broken-parent-chain`,
`agent-span-without-name` or `cyclic-parent-chain`. Agent names are never inferred from prompts,
file names, hash ordering or the expected workflow. Jira correlation is only what the user passes to `--jira-key`.

The runtime identifier (`gen_ai.agent.name`) is often opaque (`vscode-agent-<hash>`). A display name is
exposed only when `gen_ai.agent.description` follows the explicit `<agent-name>: <description>`
convention. The prefix becomes `displayName`, with `displayNameSource: "description-prefix"`.
Otherwise `displayName` is `null` and the report shows `display name unavailable`.

Agent rows sum the attributed `chat` records (`modelCallRecordIds`). The `invoke_agent` span's own usage
is exposed separately as `runtimeAggregate` and per invocation in `agentInvocations`, never added. Each
invocation is reconciled as `match`, `mismatch` (reported in the notes) or `not-comparable` (for example,
one child call failed and has no usage).

## 7. Persistence

- `tokenomics/data/executions.jsonl` — append-only; duplicates (same `traceId:spanId`) with the same
  execution, Jira correlation and selection role are skipped on write and collapsed on read (first
  occurrence wins). Conflicting associations are rejected. Records from an older `schemaVersion`
  are ignored on read (`outdatedSchemaLines`); re-ingesting original telemetry can append current
  records without removing the old lines. See section 14 for scoped re-ingestion conditions.
- `tokenomics/data/baselines/<name>.json` — immutable; writing an existing name fails.
- `tokenomics/reports/<name>.json` — generated reports.
- Directories are configurable via `--data-dir`/`--reports-dir` or `TOKENOMICS_DATA_DIR`/`TOKENOMICS_REPORTS_DIR`.
  `tokenomics/data/` and `tokenomics/reports/` are git-ignored.

## 8. Pricing and Cost

Copy `tokenomics/config/pricing.example.json`, fill in approved rates, and pass it with `--pricing`.
No prices are shipped. Each entry needs `provider`, `model`, `effectiveFrom`, optional `effectiveTo`,
`inputPerMillionTokens` and `outputPerMillionTokens`. Optional `cachedInputPerMillionTokens` requires
`cachedInputIncludedInInput`, which is `true` for both Copilot exporters (cache counts are subsets of
input). Cache-write tokens are billed at the full input rate, because no cache-write rate is supported
yet. The cost result notes this when cache writes are measured.

Cost is calculated per model call only when input and output are measured, provider and model are
known, and a price is effective at the call's start time. Otherwise the call's cost is `unavailable`
with a reason. Copilot is billed by subscription/premium requests, so per-token cost is a configured
notional rate unless the owner supplies contract pricing.

## 9. CLI Usage

These Phase 1 examples use unscoped ingestion; the execution ID alone does not isolate a run.
For trace and time-window selection, see [scoped ingestion](#scoped-ingestion). The paths and IDs
are placeholders.

```powershell
npm run tokenomics -- ingest --file C:\Users\<you>\copilot-otel\copilot-spans.jsonl --execution-id run-001 --jira-key ABC-123
npm run tokenomics -- report --jira-key ABC-123 --pricing tokenomics\config\pricing.json
npm run tokenomics -- baseline --name initial-baseline --jira-key ABC-123
```

On Windows PowerShell, if npm does not forward flags, use `npx tsx src/tokenomics/tokenomics-cli.ts <command> ...`.

## 10. Limitations and Assumptions

- Historical observation from the initial live telemetry capture in section 4.1: only interactive
  Copilot Chat sessions, not a full SDLC orchestrator run with subagents, had been captured.
  Subagent `invoke_agent` spans and their display names had not yet been observed. Repository tests
  use synthetic fixtures that copy the Agent Host record structure, with invented values.
- The extension emitter writes `prompt_tokens ?? 0`, so a provider omitting a count can surface as a
  measured `0`. This cannot be distinguished at ingestion.
- Chats of an unfinished agent turn stay `broken-parent-chain` until the turn's `invoke_agent` span is
  exported. Re-ingestion after the turn finishes is subject to the conditions in section 14.
- A span whose parent was exported in a different file can resolve when both are ingested under the
  same execution, subject to those conditions.
- Real-time collection (OTLP receiver) is not implemented. A receiver can be added behind `TelemetrySource`.

## 11. Later Analysis and Evaluation

- **Analysis and comparison:** section 12 describes aggregation and comparison of existing
  executions and immutable baselines. Savings claims require the applicable comparison and
  measurement eligibility checks; measured values alone do not establish comparability.
- **Evidence evaluation:** section 14 describes the implemented evaluator, which evaluates
  explicitly supplied assertions. It does not infer missing evidence or independently establish
  complete quality coverage.


## 12. Phase 2 — Optimization and Efficiency Framework

**Approval:** The user approved the Phase 2 plan and comparison policy by direct chat on
2026-12-29. No Jira ID is assigned to this capability; the Jira key below identifies the
baseline story, not the Phase 2 requirement. The implementation was verified on 2026-12-29
(tests, typecheck and build); at that time it was not yet committed or released.

### Architecture and privacy

Phase 2 consumes the existing Phase 1 metadata-only `executions.jsonl` and immutable baseline
snapshot; it does not change collection, baselines, agents, prompts, skills, instructions or
hooks. `optimization/analysis.ts` selects snapshot record IDs or execution IDs, joins span
ancestry, aggregates workflow, agent, model and agent/model metrics, and detects metadata
patterns. `integrity.ts` and `comparison.ts` assess equivalence and compare measured values;
`recommendations.ts`, `report.ts` and `report-formatter.ts` produce investigation targets and
JSON/console reports. Experiment, manifest and annotation stores provide metadata and evidence.
The workflow is TypeScript and JSON/JSONL, without a database. Do not put prompts, responses,
tool arguments, user identities, secrets or other sensitive content into metadata or reports.
No token count is estimated from content or context size. A provisional baseline annotation, or
any run manifest with `fileManifestAvailable: false`, limits a comparison to at most
`comparable-with-caveats`, so no savings are claimed. A corrupt annotation is never treated as absent.

### Files and metadata

Default paths, overridable by `--data-dir` and `--reports-dir`, or by
`TOKENOMICS_DATA_DIR` and `TOKENOMICS_REPORTS_DIR` (CLI flags take precedence):

```text
tokenomics/
  config/phase2/agent-mapping.example.json
  config/phase2/model-normalization.example.json
  data/executions.jsonl                      Phase 1 normalized spans
  data/baselines/<baseline-id>.json          immutable snapshot of record IDs
  data/experiments/<experiment-id>.json     experiment metadata and results
  data/manifests/<execution-id>.json        run equivalence and quality evidence
  data/baseline-annotations/<baseline-id>.json  separate provisional limitations
  reports/<report-name>.json                 analysis or comparison report
```

`tokenomics/data/` and `tokenomics/reports/` are git-ignored; arrange appropriate local retention
and access controls. Baseline analysis requires the snapshot and every referenced record in the
execution store. New experiment, manifest, annotation and report JSON files use atomic,
create-only publication and do not overwrite existing files. Experiment updates use a cooperative
lock and atomic replacement. A baseline is never modified to add an annotation.

An experiment has `experimentId`, `comparisonMode` (`v2` or `legacy`), `name`, `description`,
`baselineId`, `target` (`type` and `name`), `category`, `configurationFingerprints` (`before`, `after`), `executionIds` (`before`,
`after` arrays), `modelConfiguration` (objects with `provider` and `model`), `workflowScope`,
`status`, `createdAt` and `results`. Categories are `orchestrator-context`, `agent-instruction`,
`prompt`, `skill-loading`, `context-handoff`, `agent-delegation`, and `redundant-model-calls`.
Statuses are `draft`, `running`, `completed`, and `abandoned`. Execution IDs must not repeat or
overlap across sides. `compare` writes a report and appends a result with `resultId`, `reportId`,
`createdAt` and `integrityState`; if recording fails after report creation, the CLI reports the
partial failure. The comparison uses the immutable baseline snapshot and the after IDs; declared
before IDs must exactly match the snapshot execution IDs for integrity.
New experiments default to `v2` and cannot be created in `legacy` mode. Historical experiments
created before `comparisonMode` existed remain loadable; compare them only with an explicit
`--mode legacy` or explicitly opt into `--mode v2`, which requires complete v2 evidence. A v2
comparison rejects the entire comparison if any run is missing its reproducibility block.

A manifest has `executionId`, `jiraKey`, `workflowStages`, `completedThrough`,
`acceptanceCriteria`, `agentScope`, `startingState.repositories` (each `name`, `commit`, `dirty`),
`configurationFingerprint`, `fileManifestAvailable`, `modelConfiguration`, and `quality` (null
or `acceptanceCriteriaCompletion`, `testResults`, `codeReviewOutcome`, `workflowCompletion`,
`humanReviewStatus`, each string or null). Optional `approvedEquivalentTask` contains
`approvedBy` and `reason`. Supply truthful evidence; a flag is not a file hash manifest.
An annotation has `baselineId`, `provisional`, and a `limitations` string array. CLI-created
annotations must be provisional with at least one limitation, and the baseline must exist.

Reports contain `schemaVersion`, `generatedAt`, `analysis`, `comparison` (null for analysis-only),
`baselineAnnotation`, `recommendations`, and `qualityNotice`. V2 reports are re-calculated from
the current execution store, experiment, manifests, snapshots, telemetry and supplied mapping
files before display; fabricated or stale comparison contents are rejected. Historical reports
remain viewable with `historical-unverified` or `legacy-unverified` status and an explicit text
banner. Their stored values are not upgraded to v2-verified savings.
Comparison reports include
integrity checks and reasons, workflow and agent/model breakdowns, model shares, measurement
coverage, and manifest quality fields. Text output includes a summary, workflow and agent
breakdowns, context efficiency, integrity, quality and recommendations. For a `not-comparable`
comparison, finalized text keeps the report sections and measured side values and reasons, but
omits difference and savings figures. Legacy `quality` fields are display-only. For v2, the separate `reproducibility` quality evidence is checked as described in section 13. Token reduction does not prove better quality and there is no automated quality score.

### Provisional baseline

Baseline `phase1-EPMCDMETST-52015-through-pr-gate` contains execution
`phase1-EPMCDMETST-52015-20261229-001` for Jira `EPMCDMETST-52015`. It is **provisional** for
strict reproducibility: the run completed through VERIFY, not COMPLETE; nine model calls lack
token measurements; one agent invocation has an aggregate mismatch; runtime agent IDs are
opaque; two Claude model spellings are distinct and never silently merged; starting worktrees
were uncommitted; and a full launch-time file hash manifest is missing. Create the separate
annotation to expose these limitations; it does not modify the baseline. This baseline alone
does not establish measured optimization savings.

### Mapping and analysis

`--mapping tokenomics\config\phase2\agent-mapping.example.json` opts into explicit
`{ "source": "...", "mappings": [{ "runtimeId": "...", "logicalAgent": "..." }] }`
rules. Use only evidence-backed mappings appropriate to the run: the example is not an inference
engine or a universal identity list. Several runtime IDs may map to one logical agent only by
explicit entries; unmapped IDs remain as observed. The mapping source and runtime IDs remain
visible, separately from telemetry attribution. Calls without an attributed agent remain in
workflow totals and are not assigned to an agent.

`--models tokenomics\config\phase2\model-normalization.example.json` opts into rules
`{ "rules": [{ "alias": "...", "canonical": "...", "source": "..." }] }`. The supplied
example has an empty rule list and therefore merges nothing, including the two Claude spellings.
Add only explicitly justified rules; originals and rule source remain in the analysis. For
example, a rule can map `"alias": "example-alias"` to `"canonical": "example-model"` with
an evidence-backed `"source"`. Canonical targets are also recognized as canonical names.
Matching is exact and an alias rule takes precedence if its alias is another rule's target.
No mapping is inferred and an unmapped identifier is not necessarily invalid.

Each call has one `modelStatusCounts` category: `unmapped` if either emitted name is not
covered by a supplied configuration, otherwise `normalized` if an alias was changed, otherwise
`canonical`. If no configuration is supplied the category is `unconfigured`, while a call
with neither name is `missing`. The unrecognized count is unavailable (`null`) without a
configuration; with one, it counts `unmapped` calls. An explicitly empty rule list therefore
marks supplied names unmapped. The response name determines the model group when present,
otherwise the request name does; both raw names are retained separately in `originalModels`.
Model identity includes provider; request/response spelling disagreements are visible.
Workflow/model and model counts include attributed and unattributed calls; agent/model counts
include only attributed calls. Model, agent/model and workflow/model `toolCalls` values are
unavailable (`null`), not zero: the analysis does not
establish tool-to-model attribution. Workflow counts reflect observed tool spans, while agent
counts include only spans attributed to that agent; their numeric zeros mean no such spans were
observed, not that telemetry is necessarily complete. Historical reports are not rewritten.

Analysis reports input, output, derived total, cache-read, cache-write, cache-creation and
reasoning measurements; model and failed calls, tool calls where observed, invocations and
ancestry-based delegations; input per measured call and per invocation; agent input share and
repeated call/invocation patterns. The subset rules in section 5.1 apply to these totals.
Partial invocation ratios are marked. Repetition and delegation are metadata observations, not
proof of redundant work or cause. Recommendations rank measured high-input agents and can call
out explicitly mapped `sdlc-orchestrator`, `implementation`, and `test-verification` targets;
these are human investigation areas, not automatic changes. The provisional baseline identifies
the orchestrator as roughly 40% of measured input, subject to its coverage and mapping limits.

### Comparison policy and missing values

The rating meanings and examples below describe the legacy comparison. V2 retains the same integrity ratings but applies the metric-specific eligibility and labels in section 13; a caveated rating alone does not determine v2 eligibility.

Integrity checks cover manifest availability and IDs; exact non-overlapping execution scope and
after telemetry; same Jira or an explicitly approved equivalent; matching workflow stages and
completion boundary, acceptance criteria, agent scope and starting repository state; run
fingerprints against declared before/after fingerprints; model/provider distribution; and
telemetry coverage and completeness. Passing fingerprints establish consistency with declarations,
not that the configurations are identical. A dirty baseline worktree limits reproducibility.
Default input and output coverage thresholds are 0.8 on each side; `--input-coverage` and
`--output-coverage` may raise them up to 1 but cannot lower them below the mandatory 0.8 floor.
Direct comparison calls and saved-report revalidation enforce the same floor. Partial
measurement is a caveat even if these thresholds are met.

Model configuration changes or an absolute call-share or measured total-token-share shift
**greater than 5 percentage points** for any model are material; exactly 5 is not. Missing token
shares also prevent attribution, except when both measured token totals are zero. Model
normalization requires explicit rules. A model change does not establish that a prompt or context
change caused a difference.

- `comparable`: for available, complete metrics, report **savings** = baseline minus optimized,
  and percentage = savings / baseline × 100. A negative value is an increase, not a gain.
- `comparable-with-caveats`: report available differences and percentages under the exact label
  **Observed difference — not attributable to optimization**; do not call them savings. Material
  model differences, insufficient coverage, partial measurements or a dirty baseline can lead here.
- `not-comparable`: explain failed or unverifiable hard checks; no difference or savings figures
  are presented in text. Raw side measurements may still be shown. No savings claim is made.

The measurement states in section 5 also apply to comparison: partially measured sums retain
measured and unavailable counts and are partial, not complete totals. A difference requires
values on both sides; a zero baseline makes the percentage
unavailable even if an absolute difference exists. An absent agent or model row is unavailable
for that side, not assumed zero. Per-execution means require complete measurements for every
execution. A total token measurement requires measured input and output. Coverage and negative
values remain visible; no extrapolation or token estimation is used.

### CLI examples

From the repository root in Windows PowerShell, use `npm.cmd` so flags after `--` are not
stripped. Input JSON files below are user-prepared metadata, not generated by these commands.
Substitute existing IDs and paths; ingest executions and create the Phase 1 baseline first. The
example IDs and fingerprints are illustrative, not evidence of actual savings.

This is a historical Phase 2 experiment example from before explicit comparison modes; it is
included for data compatibility, not as a new experiment to create:

```json
{
  "experimentId": "experiment-001", "name": "Context investigation",
  "description": "Compare measured workflow usage", "baselineId": "baseline-001",
  "target": { "type": "workflow", "name": "sdlc" }, "category": "context-handoff",
  "configurationFingerprints": { "before": "config-before", "after": "config-after" },
  "executionIds": { "before": ["run-before"], "after": ["run-after"] },
  "modelConfiguration": [{ "provider": "example-provider", "model": "example-model" }],
  "workflowScope": ["VERIFY"], "status": "draft", "createdAt": "2026-12-29T00:00:00Z",
  "results": []
}
```

Create `manifest-before.json` from the following example and a separate `manifest-after.json`
with `executionId` set to `run-after` and `configurationFingerprint` set to `config-after`.
Use matching, verified evidence for the other fields; the stage names are illustrative.

```json
{
  "executionId": "run-before", "jiraKey": "EXAMPLE-1", "workflowStages": ["VERIFY"],
  "completedThrough": "VERIFY", "acceptanceCriteria": ["criterion-1"], "agentScope": ["sdlc"],
  "startingState": { "repositories": [{ "name": "repo", "commit": "example-commit", "dirty": false }] },
  "configurationFingerprint": "config-before", "fileManifestAvailable": false,
  "modelConfiguration": [{ "provider": "example-provider", "model": "example-model" }],
  "quality": { "acceptanceCriteriaCompletion": null, "testResults": null,
    "codeReviewOutcome": null, "workflowCompletion": null, "humanReviewStatus": null }
}
```

```powershell
npm.cmd run tokenomics:optimize -- --help
npm.cmd run tokenomics:optimize -- experiment list
npm.cmd run tokenomics:optimize -- experiment show --id experiment-001
# Use add-run only if that ID is not already in the experiment JSON.
npm.cmd run tokenomics:optimize -- experiment add-run --id experiment-001 --side after --execution-id run-after-2
npm.cmd run tokenomics:optimize -- experiment set-status --id experiment-001 --status running
npm.cmd run tokenomics:optimize -- manifest create --file manifest-before.json
npm.cmd run tokenomics:optimize -- manifest create --file manifest-after.json
npm.cmd run tokenomics:optimize -- annotation create --baseline phase1-EPMCDMETST-52015-through-pr-gate
npm.cmd run tokenomics:optimize -- annotation show --baseline phase1-EPMCDMETST-52015-through-pr-gate
npm.cmd run tokenomics:optimize -- analyze --baseline baseline-001 --mapping tokenomics\config\phase2\agent-mapping.example.json --models tokenomics\config\phase2\model-normalization.example.json --report baseline-analysis-001
npm.cmd run tokenomics:optimize -- analyze --execution-id run-after --report run-analysis-001
npm.cmd run tokenomics:optimize -- compare --experiment experiment-001 --mode legacy --mapping tokenomics\config\phase2\agent-mapping.example.json --models tokenomics\config\phase2\model-normalization.example.json --report comparison-001
npm.cmd run tokenomics:optimize -- report --id comparison-001 --format text
npm.cmd run tokenomics:optimize -- report --id comparison-001 --format json
```

If `add-run` is used, ingest that run and supply its manifest too; otherwise it makes the example
comparison incomplete. `analyze` accepts repeated `--execution-id` values or exactly one
`--baseline`; it writes an analysis-only JSON report. `report` renders stored comparison and
analysis-only reports; analysis-only reports are labelled unverified. Use distinct report names on reruns. `--manifest-dir` selects
an alternate manifest directory for `compare` and for v2 report revalidation. `--mapping` and
`--models` must be supplied again when reopening a v2 report if those files were pinned. For
other baselines use `annotation create --file`
with a complete annotation JSON. No manifest or telemetry is fabricated by these commands.

### SYNTHETIC sample comparison report

The following is a legacy illustrative summary, not actual output or a measured result. It is not a v2 report. The invented
numbers assume equal model distribution and complete measurements.

```text
SYNTHETIC — not real telemetry
Baseline: baseline-001       Experiment: experiment-001
Validity: comparable         Model distribution changed: no
Workflow total: baseline 1,000; optimized 800; savings 200 (20.00%)
Coverage: baseline 10/10; optimized 10/10
Quality: human review unavailable; token reduction is not evidence of quality
```

With a material model shift or partial measurements, the same arithmetic would instead be labelled
**Observed difference — not attributable to optimization**, not savings. A not-comparable run
would not present the difference or a savings figure at all.

### Verification and limitations

Synthetic Phase 2 tests cover persistence, explicit mappings and normalization, ancestry,
integrity states, measurements and missing values, negative and zero-denominator arithmetic,
model differences, report generation and immutable/no-overwrite behavior; see
`tests/unit/tokenomics-optimization/` and `tests/fixtures/tokenomics/phase2/`. Run `npm.cmd test`,
`npm.cmd run typecheck`, and `npm.cmd run build` to verify the current worktree. Tests with
invented fixtures are not real savings evidence. Incomplete telemetry and the provisional
baseline restrict attribution. The evidence evaluator in section 14 does not produce an
independently verified quality score. The Phase 1 caveat about exporters emitting zero for missing
provider counts also applies: such a zero cannot be distinguished during ingestion.


## 13. Clean Baseline v2

### Status and frozen scope

The Clean Baseline v2 infrastructure plan was approved 2026-12-29. This advanced benchmark plan is not a prerequisite for the v1 analysis-only report in section 14. **PREPARE WORKTREES ONLY AFTER separate human approval; all six benchmark executions also require separate approval.** This documentation is not that approval. No commit, push, merge or rebase is authorized; pushing `benchmark/base` requires explicit approval. Preserve existing dirty work and data. The plan called for a final results/coverage/quality report and a Phase 2 freeze except critical fixes after infrastructure verification, approval and six validated runs. At the time of the plan, Phase 3 was separate and unimplemented; the later evidence evaluator is described in section 14. This section presents no real v2 comparison or savings results.

D1-D6: use metric-specific eligibility below; end each run at draft PR creation and record subsequent human review, approval/rejection, merge and blockers separately; use the approved product base; perform three baseline and three optimized runs with the same story, frozen acceptance criteria and wording, starting commits, workflow and agent scope, declared model configuration and telemetry mechanism, with fresh clean worktrees and sessions; retain every run and report individual results and variability; use isolated per-run telemetry; and snapshot an explicit safe allow-list. Only intended optimization configuration differences are permitted. Account for Jira/GitHub side effects. Do not copy workflow state or capture secrets, identities, personal instructions/memory, prompts/responses or audit logs.

### Preparation - separately approved only

From the existing SDLC repository, for each unique `RUN_ID`, create fresh paths `C:\AI_Learning_EPAM\Capstone-Projects\v2-runs\<run>\sdlc` and `...\<run>\product`. These examples are preparation commands, not authorization; do not run them before approval:

```powershell
$run = 'RUN_ID' # unique, replace for every run
$sdlc = "C:\AI_Learning_EPAM\Capstone-Projects\v2-runs\$run\sdlc"
$product = "C:\AI_Learning_EPAM\Capstone-Projects\v2-runs\$run\product"
git worktree add --detach $sdlc ebe624fb0e67c9ebdd299c9ab7b06665cc17dcfe
git -C ..\bookstore-app worktree add -b "benchmark/$run" $product d94751a
```

Product commit `d94751a` exists only in the local clone: after approval, create/verify `benchmark/base` at `d94751a`, then back up that ref to a `git bundle create` file **outside both repositories**, for example `git -C ..\bookstore-app bundle create C:\AI_Learning_EPAM\Capstone-Projects\v2-product-base.bundle benchmark/base`; verify the bundle with `git -C ..\bookstore-app bundle verify C:\AI_Learning_EPAM\Capstone-Projects\v2-product-base.bundle` and retain it safely. If the branch does not already exist, after approval create it with `git -C ..\bookstore-app branch benchmark/base d94751a`; if it exists, verify its commit rather than moving it. Do not push without explicit approval. Each run has its own branch. Prior draft PRs and branches are visible to later runs; closing or deleting either needs approval. Treat Jira as read-only and record external blockers, including prior-artifact interference.

The user-global gitignore ignores `.github/agents`, `.github/skills`, `.github/instructions` and `.github/prompts`; copy the approved customizations into each SDLC worktree, checking contents and hashes. Hooks and `.github/copilot-instructions.md` are tracked. Do not copy workflow-state. The operator places `.env` manually; it is never captured. Check the product `package.json` and scripts before proceeding. Run `npm.cmd ci` in each worktree after preparation and record the starting test commands, exit codes and counts in both. Confirm the selected paths are fresh and `git status --porcelain` clean; ignored customizations are not covered by Git's clean status and require the snapshot.

**Important:** pinned SDLC `ebe624f` does not contain the current Tokenomics source or npm scripts. Run capture, ingestion, manifest, baseline and comparison commands below from the existing repository containing this infrastructure, not from the pinned SDLC worktree. The example spec's relative tooling root is relative to the spec file; when making a per-run copy elsewhere, set its `tooling.path` explicitly to that existing repository. Its repository may be dirty: record that state; launch clean-state checks apply to orchestrator and product roots. Keep tooling content unchanged during runs.

### Snapshot commands and limits

Copy `tokenomics/config/phase2/snapshot-spec.example.json` to a per-run spec; substitute both `RUN_ID` paths, actual settings path, tooling path, VS Code version and declared chat model selection. Spec paths are resolved relative to the spec file. Roots have role `orchestrator`, `product` or `tooling`; allow-list exact files or `dir/**`. All launch entries must exist and directory patterns must match files; provision/check `.vscode/mcp.json` and every listed path or explicitly adjust the allow-list consistently before capture. The settings list excludes both outfile keys. Select only safe settings values; model selection is self-declared. The scanner rejects forbidden paths, symlinks, traversal and detected secret-like content, but is not a guarantee of detecting all sensitive content. Review allow-listed material first.

Run from the existing tooling repository in PowerShell (`npm.cmd` preserves CLI argument forwarding). Replace all bracketed values with actual values; do not reuse snapshot IDs. Capture prints the fingerprint and SHA-256 of `snapshot.json`: retain them independently for later verification and the manifest.

```powershell
npm.cmd run tokenomics:optimize -- snapshot capture --spec <run-spec.json> --id <run-launch> --completion false --data-dir tokenomics\data\v2
npm.cmd run tokenomics:optimize -- snapshot verify --id <run-launch> --root "sdlc=<absolute-sdlc-path>" --root "product=<absolute-product-path>" --root "tooling=<absolute-tooling-path>" --expect-fingerprint <launch-fingerprint> --expect-sha256 <launch-snapshot-sha256> --data-dir tokenomics\data\v2
# At the draft-PR endpoint, use the same spec and a different ID:
npm.cmd run tokenomics:optimize -- snapshot capture --spec <run-spec.json> --id <run-completion> --completion true --data-dir tokenomics\data\v2
npm.cmd run tokenomics:optimize -- snapshot verify --id <run-completion> --root "sdlc=<absolute-sdlc-path>" --root "product=<absolute-product-path>" --root "tooling=<absolute-tooling-path>" --expect-fingerprint <completion-fingerprint> --expect-sha256 <completion-snapshot-sha256> --data-dir tokenomics\data\v2
```

Completion mode tolerates missing allow-list entries **only in the product root**. Snapshots are create-only under `data-dir/snapshots/<id>` and retain allow-listed bytes and per-file hashes, settings, declarations, root identifiers/roles, a SHA-256 digest of each root location, Git commit/dirty state and environment versions. The fingerprint covers root names/roles/patterns, file paths/hashes, settings and declarations, not root locations, times, Git state or environment. Verification checks the retained files and fingerprint; optional expected hashes pin them independently, and supplied `--root` pairs additionally compare live allow-listed files and root-location digests. Verification does not mutate evidence; problems cause exit 1. Live-root verification expands patterns strictly even for completion snapshots, so a product entry missing under completion mode can make the live root unreadable; verify retained evidence and investigate any such discrepancy instead of treating it as success. Snapshot diffs include root identifiers, roles, location digests and allow-list patterns as well as file entries, settings and declarations. Cross-run launch diffs normalize expected physical worktree-location digests; launch-to-completion drift does not.

### Manifest and experiment schema

Manifests are create-only. All keys in the example are required except `approvedEquivalentTask` and `reproducibility`; the latter may be omitted for legacy manifests. If supplied, all of its shown keys are required, including nullable ones. Unknown keys and duplicate JSON keys are rejected. Strings must be nonempty; arrays may be empty unless an integrity check requires evidence. Snapshot/execution/baseline IDs must satisfy the store's safe-name rules. Snapshot and telemetry SHA-256 values are 64 lowercase hex characters; mapping/normalization hashes are either such hashes or null. Timestamps have an explicit timezone and `endedAt` cannot precede `startedAt`. Repository names must be unique within each state. Telemetry `name` is a basename, not a path. Test exit codes are integers; passed/failed counts and approval waits are nonnegative integers or null; acceptance counts are nonnegative and `met <= total`; blocking findings are nonnegative. `delivery` values are exactly the alternatives in the example below. `modelConfiguration` entries contain nullable `provider` and string `model`. Quality subfields are nullable strings or the entire `quality` is null.

**Synthetic placeholders only - not a run or evidence.** Replace every illustrative value, including all repeated-digit hashes and repository commits. `approvedEquivalentTask` is only for an explicitly approved equivalent task; omit it for the same Jira. The example intentionally shows the optional block and complete shape, not actual success:

```json
{
  "executionId": "synthetic-run-01",
  "jiraKey": "EXAMPLE-1",
  "approvedEquivalentTask": { "approvedBy": "example-approver", "reason": "synthetic equivalent" },
  "workflowStages": ["example-stage"],
  "completedThrough": "example-stage",
  "acceptanceCriteria": ["example-criterion"],
  "agentScope": ["example-agent"],
  "startingState": { "repositories": [
    { "name": "sdlc", "commit": "synthetic-sdlc-commit", "dirty": false },
    { "name": "product", "commit": "synthetic-product-commit", "dirty": false }
  ] },
  "configurationFingerprint": "synthetic-fingerprint",
  "fileManifestAvailable": true,
  "modelConfiguration": [{ "provider": null, "model": "synthetic-model" }],
  "quality": { "acceptanceCriteriaCompletion": null, "testResults": null,
    "codeReviewOutcome": null, "workflowCompletion": null, "humanReviewStatus": null },
  "reproducibility": {
    "baselineId": null,
    "launchSnapshotId": "synthetic-launch",
    "completionSnapshotId": "synthetic-completion",
    "launchSnapshotSha256": "1111111111111111111111111111111111111111111111111111111111111111",
    "completionSnapshotSha256": "2222222222222222222222222222222222222222222222222222222222222222",
    "startedAt": "2026-01-01T00:00:00Z",
    "endedAt": "2026-01-01T00:10:00Z",
    "finalState": { "repositories": [
      { "name": "sdlc", "commit": "synthetic-sdlc-commit", "dirty": false },
      { "name": "product", "commit": "synthetic-product-commit", "dirty": true }
    ] },
    "agentMappingSha256": null,
    "modelNormalizationSha256": null,
    "telemetryFile": { "name": "synthetic-run-01.jsonl", "sha256": "3333333333333333333333333333333333333333333333333333333333333333" },
    "testEvidence": [{ "command": "synthetic-test", "exitCode": 0, "passed": 1, "failed": 0 }],
    "acceptance": { "met": 1, "total": 1 },
    "codeReview": { "verdict": "synthetic-review", "blockingFindings": 0 },
    "delivery": { "draftPr": "created", "humanReview": "pending", "merge": "not-merged" },
    "approvals": [{ "gate": "synthetic-gate", "decision": "synthetic-decision", "waitMs": null }],
    "externalBlockers": []
  }
}
```

`draftPr` is `created|not-created|unknown`, `humanReview` is `pending|approved|rejected`, and `merge` is `not-merged|merged`. Starting repositories for snapshot integrity must match the launch orchestrator/product roots, not the tooling root. `reproducibility.baselineId` can be null or a safe baseline ID; the validator does not establish its relationship to the experiment. `finalState` is recorded, not independently reconciled by the v2 checks. Optional `intendedConfigurationChanges` is a unique array such as `["sdlc:.github/agents/example.md", "settings:example.setting", "declared:chatModelSelection"]`: entries are exact `root:path` strings, not globs. Root entries must resolve to an `orchestrator` role; `product`, `tooling` and snapshot-metadata changes are never permitted optimization changes. V2 experiment roles are checked on creation/update and again at comparison time; older historical records remain readable but unverified. Baseline launch diffs must be empty and each optimized launch diff must occur in this allow-list. Declaring a change does not itself approve it or ensure equal configuration fingerprints.

### V2 integrity and D1 eligibility

Integrity checks each return `pass`, `fail` or `unverifiable`. Any unverifiable check makes the rating `not-comparable`. Failed checks are **hard**, except the following **soft** failures: `model-distribution`, `model-token-share-coverage`, `telemetry-coverage`, `measurement-completeness`, `baseline-provisional`, `file-manifest-availability`, and `quality-evidence`. With no hard failure or unverifiable check, any soft failure or caveat gives `comparable-with-caveats`; otherwise the rating is `comparable`. Legacy comparison behavior is available only by explicit selection for historical experiments.
Every new experiment is v2. V2 mode requires every run manifest to contain a reproducibility
block; an incomplete set is rejected rather than downgraded. Hard failures include:

- `manifest-availability`, `manifest-execution-ids`, `execution-id-scope`, `after-telemetry`, `baseline-annotation-id`; exact non-overlapping baseline/after IDs, matching manifests and telemetry for every after run are required.
- `jira-or-approved-equivalent`, `workflow-stages`, `acceptance-criteria`, `agent-scope`, `starting-repository-state`, and `configuration-snapshots`: enforce the declarations described in section 12; starting repositories (including dirty flags) must match across runs, and fingerprints must match experiment before/after declarations.
- `snapshot-verification`: launch retained copies and pinned snapshot hashes verify; orchestrator and product roots exist, their repository states exactly match the manifest starting state and are clean, and fingerprint matches the manifest. `configuration-drift`: launch and completion snapshots verify and diffs may only be product-role file-content entries that were not non-product launch entries; root IDs/roles/locations/patterns, settings, declarations and other non-product changes fail. `intended-configuration-changes`: baseline launch diffs against the first baseline are empty, optimized launch diffs are explicitly listed as allowed orchestrator/settings/declaration `root:path` changes. Tooling changes and changes to snapshot coverage metadata always fail. These checks compare snapshot contents, not all possible environmental changes.
- `pinned-mappings`: each manifest hash equals the SHA-256 of the mapping/normalization file passed to compare, or null when no file was passed. `telemetry-isolation`: names and hashes are distinct across runs, pinned raw files exist under `data-dir/telemetry`, contain no invalid lines, and normalize to exactly the stored records for that execution; corrupt/outdated stored lines make isolation unverifiable. `telemetry-window`: every stored record has a valid start time inside the inclusive recorded run window; an out-of-window time fails, missing/invalid times make it unverifiable.

The soft `quality-evidence` check requires each run's test counts, nonzero-total acceptance, review and created draft PR. Baseline runs must have the same nonempty set of test commands; otherwise the check is unverifiable. Optimized runs must include those commands with passed counts at least the minimum baseline count for each command; total failed counts, acceptance ratio and blocking findings cannot regress against the worst baseline. Optimized test exit codes must all be zero unless any baseline test exit was nonzero. These are comparisons of self-declared evidence, not independent verification; the review verdict text, human review and merge status are recorded, not scored. A quality failure is soft for rating but blocks v2 eligibility. Missing quality evidence is unverifiable and therefore not comparable.

The soft model check compares declared provider/model sets and observed model keys, with only explicit normalization, and fails for an absolute call share or measured total-token share shift **greater than 5 percentage points** (allowing floating-point tolerance). In v2 with incomplete total measurements, token-share shift is not evaluated, but call-share shift still is. Unavailable model token shares cause the separate soft coverage failure except when both measured totals are zero. Overall telemetry coverage uses measured input/output model-call shares, default thresholds 0.8 each; partial measurements trigger the separate completeness soft failure.

For **each** v2 token metric independently, eligibility requires reproducibility evidence and a snapshot check; every integrity check must pass **except** `measurement-completeness`, `telemetry-coverage`, and `model-token-share-coverage`, which are ignored for this decision. Thus soft provisional, missing file-manifest, model-distribution and quality failures still block eligibility. At least **three distinct execution IDs per side** are required. Per-record call measurements must exist; each side must have at least one measured successful call for that metric and **no successful call with a missing measurement**. Missing failed-call values can be excluded. Across each whole side, `(measured successful + measured failed) / (successful + failed)` must meet the metric's threshold on both sides: input/cache-read/cache-write use input threshold, output/reasoning use output threshold, total uses the higher threshold (defaults 0.8; overrides range from the mandatory 0.8 minimum through 1). CLI, direct comparison calls and saved-report revalidation reject lower thresholds. Absolute differences between sides in failed-call share and missing-measurement share, each as a percentage of all calls, must be **at most 2 percentage points** (with rounding tolerance); greater than 2 disqualifies. Counts and coverage for successful and failed calls are reported. Total additionally requires eligible input and output. Input and output are independent; cache-read, cache-write and reasoning eligibility does not invalidate either.

Eligible values are labelled **Measured successful-call token savings**, computed as the difference between the two means of per-run successful-call sums; percentage uses the baseline mean and is unavailable if it is zero. Failed calls, including any measured failed calls, are not included in that savings figure. Never describe this as total workflow savings when failed calls lack measurements. Ineligible available metrics on a comparable rating are labelled **Observed difference — not attributable to optimization**; not-comparable metrics are unavailable. V2 agent/model breakdowns and call-count metrics have no savings claims. Reports include each run and per-side mean, min, max and sample standard deviation (`n-1`; unavailable for fewer than two values), with partial flags, integrity reasons, coverage, evidence pins, delivery and blockers. Statistics over partial sums are marked partial; they are not inferred complete totals.

### Procedure - only after the separate approvals

1. Prepare all worktrees as above, record starting tests and clean state, freeze the Jira AC, clarifications and approval wording, and keep scope identical. Establish a per-run spec and declared model selection. Capture and verify launch snapshots, independently retaining printed hashes. A spec includes the same allow-list across runs; no outfile paths are captured.
2. Set **both** `github.copilot.chat.otel.outfile` and `chat.agentHost.otel.outfile` to separate unique per-run paths; the latter is the Agent Host file to ingest. Enable the existing file exporters with content capture disabled as in section 4.2. Restart VS Code, start a fresh chat with no other chats, explicitly name that run's product worktree path, and run through draft PR creation. Record timezone-qualified `startedAt` and `endedAt` bracketing the telemetry. Record all review/approval/rejection/merge and external blockers separately; do not change Jira.
3. Copy that run's Agent Host file to `tokenomics\data\v2\telemetry\<unique-name>.jsonl`, retain its SHA-256 (e.g. `Get-FileHash -Algorithm SHA256 <file>`; use lowercase in the manifest), and ingest **that copied file** once with its unique execution ID:

```powershell
npm.cmd run tokenomics -- ingest --file tokenomics\data\v2\telemetry\<unique-name>.jsonl --execution-id <id> --jira-key EPMCDMETST-52015 --data-dir tokenomics\data\v2
```

4. Capture and verify completion with `--completion true`, record final repository state, test results/counts, acceptance, review, delivery, approvals and blockers, then create the complete run manifest: `npm.cmd run tokenomics:optimize -- manifest create --file <manifest.json> --data-dir tokenomics\data\v2`. Verify telemetry start times are within the recorded window. Retain the immutable snapshot files and raw copied telemetry, not just their hashes.
5. After **all three baseline runs are ingested and before any optimized ingestion**, while the v2 store contains only the intended baseline records for this Jira, create the immutable baseline (the Jira filter selects all matching records, not an explicit list of three IDs):

```powershell
npm.cmd run tokenomics -- baseline --name baseline-v2-EPMCDMETST-52015-<date> --jira-key EPMCDMETST-52015 --data-dir tokenomics\data\v2
```

Confirm its record IDs/execution IDs are exactly the three baseline runs. Do **not** add a provisional annotation to this v2 baseline: it blocks eligibility. Proceed with all three optimized runs only after authorization, applying only separately approved intended changes. Create the experiment with exact baseline/after IDs, fingerprints, model scope and intended changes; compare with the same pinned mapping/normalization files used in manifests, if any:

The experiment definition must set `"comparisonMode": "v2"` (new experiment creation defaults
to v2). Historical experiments created before this field existed require an explicit
`--mode legacy` to use the compatibility path; legacy reports remain labelled unverified.

```powershell
npm.cmd run tokenomics:optimize -- experiment create --file <experiment.json> --data-dir tokenomics\data\v2
npm.cmd run tokenomics:optimize -- compare --experiment <experiment-id> --mode v2 --data-dir tokenomics\data\v2 --reports-dir tokenomics\reports\v2
```

If mapping or normalization was pinned, append the same `--mapping <file>` and/or `--models <file>` to compare. Preserve/report all six runs and inspect every integrity and eligibility reason; no cherry-picking. Creating the comparison also records a result in the experiment.

### Infrastructure smoke and remaining limitations

Reported verified infrastructure-only smoke test on the current dirty trees, 2026-12-29, **not a benchmark**: capture retained 79 files; verify reported `verified`; a tampered retained copy reported `modified: product/package-lock.json` and exit 1. Example output shape (hashes deliberately abbreviated, not usable as pins):

```text
Snapshot: smoke
Fingerprint: 7ef6…0dc2
Snapshot SHA256: 00bc…7fb37
Files: 79
Repository product: d94751a… (dirty: true)
```

Quality, acceptance, review and delivery evidence are self-declared; model selection is declared rather than independently verified. User-level customizations, plugins and memory are not captured. Same-story prior artifacts already exist in starting commits, and previous run PRs/branches may be visible; fresh worktrees do not remove those effects. Orchestrator model `Auto` can shift observed model distribution by more than 5 percentage points, blocking eligibility. The snapshot deny/secret scan is a safeguard, not complete privacy proof. This section presents no real v2 comparison.

## 14. Tokenomics v1: scoped ingestion and evidence-based reporting

**Source:** Tokenomics v1 capability request; no Jira requirement ID was assigned. Jira
`EPMCDMETST-52015` identifies a historical execution, not a requirement for this capability.
Examples in this section are illustrative; they are not telemetry or evaluation evidence.

### Scoped ingestion

For a new isolated execution, specify all three flags `--trace-ids`, `--started-at` and
`--ended-at`; timestamps require an explicit timezone and the start-time window is inclusive.
Provide comma-separated, nonzero 32-hex-digit trace IDs. Record the source, selected trace IDs,
window, and ingest summary independently: an execution ID is a label, not proof of isolation.
Legacy ingestion without selection remains available but warns that it is unscoped.

```powershell
npm.cmd run tokenomics -- ingest --file <telemetry.jsonl> --execution-id example-run --trace-ids aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --started-at 2026-01-01T00:00:00Z --ended-at 2026-01-01T01:00:00Z --data-dir tokenomics\data\v1-example
```

In scoped ingestion, the first occurrence of each trace/span ID is used consistently for
selection and ancestry; later duplicates are counted separately. The summary distinguishes
excluded traces, out-of-window spans, missing start times, duplicate input spans, retained
attribution-only ancestors and missing ancestors. Out-of-window or timestamp-less ancestors
are retained solely to resolve parent context and are excluded from measured totals. Other
out-of-window or timestamp-less spans are not ingested. Selecting a trace and window does not
guarantee that unrelated activity within both is absent. A parent associated with another
execution is treated as a broken chain rather than used to assign an agent.

Re-ingestion with the same execution, Jira correlation and selection role is idempotent.
A span already associated with a different execution, Jira correlation or context-only role
is rejected before any append. Invalid input and empty selections are rejected. Baselines
require matching records and a store without corrupt or outdated records; baseline and report
names are create-only. Existing v2 raw-file isolation and window checks are unchanged, so a
filtered subset or retained out-of-window ancestor may be ineligible for v2 comparison.

### Explicit evaluation evidence

The standalone evaluator accepts a JSON object with `executionId` and optional `requirements`,
`tests`, `acceptance` and `agents` arrays. Every item requires a unique `id` within its
category, an explicit `outcome` (`pass`, `fail`, or `unavailable`) and nonempty `provenance`.
An optional `agentId` must be accompanied by `agentProvenance`; agent outcome items require
both. IDs and links are never inferred from telemetry or workflow expectations. Test items may
also include integer `exitCode` and nonnegative integer `passed` and `failed`; a `pass` with a
nonzero exit code or failed count is rejected. Unknown fields, duplicate IDs and invalid
outcomes are rejected. Missing or empty categories are unavailable, not passed.
Each category retains its legacy availability status and reports an outcome (`passed`, `failed`,
`partial`, or `unavailable`), supplied-assertion counts, evidence status and a reason. A missing
category is `not-supplied`; an explicit empty array is `empty`; supplied unavailable outcomes
make evidence `incomplete`. A failure takes precedence over unavailable outcomes, which remain
visible in the counts and evidence status. Passing and unavailable assertions without failures
yield `partial`; all unavailable assertions without a failure signal yield `unavailable`. A
positive test `failed` count is an explicit failure signal even if that item's overall outcome
is unavailable; a nonzero exit code alone is not interpreted as a failed test.

The overall summary applies the same failure precedence across categories and flags missing or
unavailable evidence separately. An overall `passed` means all four categories contain only
passing supplied assertions, not that every expected requirement, test, criterion or agent was
supplied. Expected-evidence coverage is always `unknown`; no inventory is inferred.

```json
{
  "executionId": "example-run",
  "requirements": [{ "id": "example-requirement", "outcome": "pass", "provenance": "example review" }],
  "tests": [{ "id": "unit-tests", "outcome": "pass", "provenance": "example test output", "exitCode": 0, "passed": 1, "failed": 0 }],
  "acceptance": [{ "id": "example-criterion", "outcome": "unavailable", "provenance": "example evidence review" }],
  "agents": [{ "id": "example-outcome", "outcome": "fail", "provenance": "example review", "agentId": "example-agent", "agentProvenance": "example agent log" }]
}
```

These are supplied assertions, not independently verified test results. Reported outcome counts
cover only supplied items; they do not prove that the full requirement or acceptance-criteria
universe was provided. The summary is not an independently verified overall score. Keep evidence metadata free of
credentials, personal information, prompts, response content and other sensitive material.

### Consolidated report

`consolidate` analyzes one existing execution and writes a create-only JSON report. It includes
token and measurement-coverage data, agent and model breakdowns, unattributed counts, elapsed
duration, optional explicitly sourced quality evidence, and limitations. Optional `--mapping`
and `--models` use the existing evidence-backed mapping and normalization files.

```powershell
npm.cmd run tokenomics:optimize -- consolidate --execution-id example-run --report example-report --evidence <evidence.json> --started-at 2026-01-01T00:00:00Z --ended-at 2026-01-01T01:00:00Z --pauses <pauses.json> --data-dir tokenomics\data\v1-example --reports-dir tokenomics\reports\v1-example
npm.cmd run tokenomics:optimize -- report --id example-report --format text --reports-dir tokenomics\reports\v1-example
npm.cmd run tokenomics:optimize -- report --id example-report --format json --reports-dir tokenomics\reports\v1-example
```

If both duration flags are omitted, the report uses timestamps from the matching run manifest's
reproducibility metadata when available. If either flag is supplied, both are required; values
from different sources are never mixed. The report records the source and retains the original
timezone-qualified timestamps. Missing, invalid or reversed execution timestamps make duration
unavailable with a reason; telemetry or file modification times are not substitutes.

A pause file is a JSON array of `{ "startedAt": "...", "endedAt": "...", "provenance": "..." }`
objects. Intervals must be positive, non-overlapping and within the execution window. Missing or
invalid pause information makes recorded pause and adjusted duration unavailable with a reason,
without discarding a valid elapsed duration. An explicit empty array subtracts zero supplied
intervals. Pause-adjusted duration subtracts only supplied intervals and is **not active-work
time**. Durations are in milliseconds, potentially fractional; arithmetic uses JavaScript number
precision. Timestamps and pauses are supplied metadata, not independently verified.

The report is analysis-only: it does not compare executions or make savings claims. Reopened
analysis-only reports are labelled unverified; existing v2 comparisons retain their independent
revalidation rules. An unset telemetry status is not evidence that a call succeeded. Previously
captured telemetry, snapshots and reports are not rewritten or retroactively isolated.
Saved reports retain their original normalization results. Older v2 comparison reports whose
stored analysis differs from current analysis can fail strict revalidation; they are not
silently rewritten.
