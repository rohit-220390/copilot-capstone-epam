# Evals V1: Deterministic Evaluation of SDLC Agent Outputs

**Source:** Evals V1 capability request (Phase 3, Architecture Specification Revision 4). No Jira requirement ID is assigned. Jira requirement IDs appear below only as examples of the requirement being evaluated.

## 1. Purpose and Scope

Evals V1 measures the quality, completeness, traceability and workflow compliance of the artifacts produced by the nine functional SDLC agents and the separate orchestrator role. It evaluates the **current repository state for one requirement** and records exactly which evidence, subject state and ruleset produced each result.

Evals V1 is:

- **Deterministic.** Every result comes from TypeScript rules. **No LLM judge is used**; semantic judgement is listed as an unsupported capability instead.
- **Offline and read-only.** It makes no network calls, never runs test suites, never writes with git and never modifies evidence.
- **Independent of Tokenomics.** It does not import Tokenomics code, read Tokenomics data by default, or combine scores with Tokenomics. Tokenomics and Evals have separate JSON results and separate reports.

Evals V1 is **not** a CI quality gate: a completed evaluation exits 0 whatever its status.

## 2. Architecture

```text
evals run
  ├─ roots.ts      git HEAD, dirty flag and worktree fingerprint per root (read-only git)
  ├─ prepare.ts    read allow-listed artifacts and supplied inputs once, hash them, resolve
  │                the files they reference, read those once (manifest.ts, references.ts)
  ├─ evaluate.ts   run the 30 registered rules (rules/*.ts), validate every outcome
  ├─ status.ts     aggregate items → checks → scope / dimension / overall summaries
  ├─ run.ts        stability guard (subject re-captured; any change aborts), result assembly
  ├─ store.ts      create-only result + report, append-only index, reuse, verification
  └─ html-report.ts standalone HTML rendered from the stored result only
```

| Module | Responsibility |
|---|---|
| `src/evals/workflow.ts` | The 13 work states, state gates (trigger and successor) and the IMPLEMENTATION event gate |
| `src/evals/ruleset.ts` | The 30 rules, `RULESET_VERSION`, ruleset digest, unsupported capabilities |
| `src/evals/evidence/` | Roots, manifest, parsers, reference resolution, evidence input validation, freshness |
| `src/evals/rules/` | One evaluator file per agent scope, plus orchestrator and repository rules |
| `src/evals/integrity.ts` | Canonical serialization, strict parsing, digest recomputation, drift comparison |
| `src/evals/store.ts` | Create-only persistence, index, reuse, verification, inspection |
| `src/evals/cli.ts` | The five commands; `src/evals/evals-cli.ts` is the entry point |

**Deviation from the shared-utility convention (decision C2):** to avoid coupling with Tokenomics internals, Evals has its own small utilities in `src/evals/util/` (strict JSON with duplicate-key rejection, create-only writes, safe IDs, timezone-strict timestamps, canonical JSON). They duplicate patterns from Tokenomics modules and are tested independently. Extracting a shared module requires a separately approved phase.

## 3. Prerequisites

- Node.js and the repository's existing development dependencies (`npm ci`). Evals adds no dependencies.
- Run commands from inside the orchestrator git repository; the repository top level is the orchestrator root.
- Verify the build with `npm run typecheck`, `npm run build` and `npx jest tests/unit/evals`.

## 4. CLI Commands

All commands use `npm run evals -- <command> [options]`. In PowerShell use `npm.cmd` as in the examples below: the `npm.ps1` shim drops the `--` separator, so npm would consume the options itself. Exit code **0** means the command completed (PASS, FAIL or PARTIAL results alike); **1** means a usage, validation, persistence or integrity error.

### 4.1 run

Evaluates the current state for one requirement, then persists the result and its HTML report, or reuses an identical earlier result.

```powershell
npm.cmd run evals -- run --requirement EPMCDMETST-52015
npm.cmd run evals -- run --requirement EPMCDMETST-52015 --product-root ..\bookstore-app --evidence evidence.json --jira-snapshot tokenomics\data\evidence\jira-EPMCDMETST-52015-20261230\jira-52015-current.json
npm.cmd run evals -- run --requirement EPMCDMETST-52015 --force-new
```

Options: `--requirement <KEY>` (required), `--source jira`, `--product-root <path>`, `--evidence <file>`, `--jira-snapshot <file>`, `--execution-id <id>`, `--evals-dir <dir>`, `--force-new`. The output prints the run ID, status, deterministic pass rate and evaluation coverage.

### 4.2 report

Writes the standalone HTML report for an existing, verified result (create-only), or prints it as text or JSON.

```powershell
npm.cmd run evals -- report --id <evalRunId>
npm.cmd run evals -- report --id <evalRunId> --format text
npm.cmd run evals -- report --id <evalRunId> --format json
```

An existing report is never overwritten; the command exits 1 instead.

### 4.3 verify

Verifies stored-result integrity, then separately compares the stored evidence and subject with the current state.

```powershell
npm.cmd run evals -- verify --id <evalRunId>
npm.cmd run evals -- verify --id <evalRunId> --product-root ..\bookstore-app --evidence evidence.json
npm.cmd run evals -- verify --id <evalRunId> --integrity-only
```

Integrity failure exits 1. Evidence drift (`drifted`, `missing`, `new`) and subject changes are reported but are not errors. Supply the same input options as the original run for a like-for-like comparison.

### 4.4 list

```powershell
npm.cmd run evals -- list
npm.cmd run evals -- list --requirement EPMCDMETST-52015
```

The index is read strictly; an invalid index or an index entry without its result file exits 1. Result files without an index entry are reported as orphan warnings.

### 4.5 rules

```powershell
npm.cmd run evals -- rules
```

Lists the ruleset version and digest, all 30 rules (scope, dimension, owner state, evidence basis), applicability, unsupported capabilities and V1 limitations.

## 5. Evidence Input

Declared evidence is supplied in one JSON file (`--evidence`); the committed example is `evals/config/evidence.example.json`. Unknown fields, duplicate keys, duplicate IDs, contradictory records, timestamps without a timezone, secrets, email addresses and absolute paths are rejected.

| Section | Content |
|---|---|
| `requirement` | `{ "source": "jira", "sourceId": "<KEY>" }`; must match `--requirement` |
| `executionId` | Optional label; must match `--execution-id` if both are given |
| `workflow` | `completedThrough`: the last **work state** completed successfully (approval gate names are rejected), with `provenance` |
| `verification` | Records with `kind` (`unit-tests`, `documentation-quality`, `secret-scan`, …), `root`, `command`, `outcome`, counts, optional `worktreeFingerprint` (from `npm run worktree-fingerprint`), `recordedAt`, `provenance` |
| `codeReview` | `verdict` and the seven review areas |
| `approvals` | Records with `id`, `gate`, `decision`, declared `source` (`human-recorded`, `system-recorded`, `self-declared`), `recordedAt`, `provenance` |
| `delivery` | `draftPr` (`created` or `not-created`) |

A Jira snapshot is read only from an explicit `--jira-snapshot` path; only its `normalized` requirement is used.

## 6. Results, Reports and Integrity

| Location | Content |
|---|---|
| `evals/results/<evalRunId>.json` | Canonical result (sorted-key JSON), create-only |
| `evals/reports/<evalRunId>.html` | Standalone HTML report, create-only |
| `evals/index.jsonl` | Append-only index: one line per run with digests and the result SHA-256 |

These outputs are git-ignored; Evals source and `evals/config/` are committed.

- **Run ID:** `eval-<KEY>-<UTC yyyyMMddTHHmmssZ>-<first 6 hex of the evaluation key>`.
- **Reuse:** a run with the same requirement, Evals version, ruleset digest, subject digest, manifest digest and input digest reuses the latest verified result and writes nothing. Any difference creates a new result. `--force-new` always creates one.
- **Integrity:** verification checks the file hash against the index, strict parsing, canonical form, the index entry, and recomputes the manifest digest, subject digest, summaries and evidence references. Failures raise an integrity error; nothing is repaired, overwritten or unlocked automatically.
- **Stability guard:** the subject is captured before and after evaluation; a change aborts the run before anything is written.
- **Locking:** persistence holds `evals/index.jsonl.lock`. If a run is interrupted and leaves the lock behind, later runs stop with an explanatory error; remove the lock manually only when no run is active. All Evals outputs, including the lock, are git-ignored so they never change the evaluated subject.
- **Disclosure controls:** persisted text stores no absolute paths (they are replaced with `[absolute-path:<digest>]`), credential patterns or email addresses, and CLI error messages redact credential patterns.
- **Ruleset lock:** `tests/unit/evals/ruleset-lock.json` is append-only. A rule behaviour change must bump the rule version and `RULESET_VERSION` and append lock entries; the per-rule reference-case digests detect behaviour changes.
- **HTML report:** one file, inline CSS, a restrictive Content-Security-Policy, no JavaScript, no external resources or links, every value escaped, rendered deterministically from the stored result.

## 7. Statuses and Metrics

| Status | Meaning |
|---|---|
| PASS | All evaluated assertions are satisfied |
| FAIL | At least one assertion is violated by evaluated evidence |
| PARTIAL | Some assertions are satisfied; others are unevaluated or of limited trust; none failed |
| NOT_EVALUATED | Required evidence is missing, unreadable, unparseable, stale, unbound or from an unsupplied root. Never counted as PASS |
| NOT_APPLICABLE | The rule does not apply, based only on the declared `workflow.completedThrough` |

- **Deterministic pass rate** = PASS ÷ (PASS + FAIL + PARTIAL).
- **Evaluation coverage** = (PASS + FAIL + PARTIAL) ÷ (registered checks − NOT_APPLICABLE).
- Both are reported as numerator and denominator, are unweighted, and are never combined. The pass rate is **not an overall AI quality score**.
- A dimension with no registered checks has no status and support level `unsupported`.

### 7.1 Approvals

- Supplied source declarations are **not authenticated**. Declared human, system-recorded and self-declared approvals are PARTIAL; missing records are NOT_EVALUATED; PASS would require independently verified human approval, which V1 cannot establish.
- State gates (REQUIREMENTS_APPROVAL, DESIGN_APPROVAL, PLAN_APPROVAL, PR) are NOT_APPLICABLE only before their trigger state; a pending gate is NOT_EVALUATED.
- The IMPLEMENTATION event gate shows approval and rejection record counts and declared sources only. It is never PASS, FAIL or NOT_APPLICABLE, and records are not correlated to individual production-change proposals.

## 8. Limitations and Unsupported Capabilities

- No LLM judge: design adequacy, semantic consistency and prose quality are not evaluated.
- No defect-detection ground truth; workflow state order, edit scope and IMPLEMENTATION triggering are not instrumented.
- Approval declarations, verification results and workflow progress are declared, not authenticated; Evals does not run verification itself.
- Approval records are not correlated to production-change proposals or to rework iterations.
- Historical baseline evaluation is deferred.
- Markdown artifacts are parsed by documented conventions; unparseable content is NOT_EVALUATED.

`npm.cmd run evals -- rules` prints the full list of unsupported capabilities with their decision references.
