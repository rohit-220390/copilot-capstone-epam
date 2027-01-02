# Pre-Optimization Baseline (Starting Point Freeze)

**Source:** Controlled optimization Phase 1 request (freeze starting point). No Jira requirement ID
was assigned. Jira `EPMCDMETST-52015` is referenced only as the historical execution used by
existing baselines. This document records state; it adds no recommendations or scope.

**Captured:** 2027-01-01 ~19:04 +05:30. Read-only checks only: no workflow run, no telemetry
generated deliberately, no reset/stash/commit, no Baseline-02.

## 1. Git Branch and Commit

| Item | Value |
|------|-------|
| Branch | `baseline-01/EPMCDMETST-52015` |
| HEAD | `afceda7fa8d0305be9b8b99df971569dd24a4fab` (2026-12-31 16:33:16 +05:30) |
| HEAD subject | `feat(tokenomics): add Tokenomics Phase 1, Phase 2 and Clean Baseline v2` |
| Remote | `origin` → `https://github.com/rohit-220390/copilot-capstone-epam.git` |
| Staged changes | None |

## 2. Working-Tree Status

HEAD does **not** represent the working tree. 27 tracked files are modified (unstaged) and 6 are
untracked. All were left untouched.

**Modified — docs (7):** `architecture.md`, `changelog.md`, `design-review.md`,
`documentation-map.md`, `impl-plan.md`, `requirements.md`, `tokenomics.md`.

**Modified — src/tokenomics (14):** `attribution.ts`, `baseline-report.ts`, `execution-store.ts`,
`ingest.ts`, `model.ts`, `report-formatter.ts`, `tokenomics-cli.ts`,
`optimization/{analysis,comparison,model-normalization,optimization-cli,recommendations,report-formatter,run-manifest}.ts`.

**Modified — tests (6):** `tests/integration/tokenomics-ingest.test.ts`,
`tests/unit/tokenomics-optimization/{explicit-mapping.synthetic,optimization-cli.synthetic,phase2-synthetic}.test.ts`,
`tests/unit/tokenomics/{attribution,execution-store}.test.ts`.

**Untracked (6):** `.vscode/settings.json` (workspace ID only), `docs/test-traceability.md`,
`src/tokenomics/{consolidated-report,evaluation,timestamp}.ts`,
`tests/unit/tokenomics/evaluation.test.ts`.

**Git-ignored (present):** `.env`, `.github/workflow-state/` (empty), `coverage/`, `dist/`,
`node_modules/`, `tokenomics/data/`, `tokenomics/reports/`.

No changes to agents, prompts, skills, hooks or instructions are pending: all `.github/**` files
match HEAD.

## 3. Agent and Orchestration Configuration

### 3.1 Ten-agent architecture

| Agent | Role / states | Model | Tools |
|-------|---------------|-------|-------|
| `sdlc-orchestrator` | Coordinator; delegates via `agent` tool | `Auto (copilot)` | execute, read, edit, search, agent, todo |
| `requirement-analyst` | DISCOVER / INGEST / CLARIFY | not pinned (inherits) | read, edit, execute |
| `architecture` | ARCHITECTURE | not pinned | execute, read/readFile, edit/createFile, search/{codebase,fileSearch,listDirectory} |
| `design-review` | DESIGN_REVIEW | not pinned | same as architecture |
| `planning` | PLAN | not pinned | same as architecture |
| `implementation` | IMPLEMENT | not pinned | same as architecture |
| `documentation` | IMPLEMENT (docs sync) | not pinned | same as architecture |
| `test-verification` | TEST / VERIFY | not pinned | same as architecture |
| `code-review` | CODE_REVIEW | not pinned | same as architecture |
| `pr` | PR_READY | not pinned | same as architecture + `github/*` (remote MCP) |

### 3.2 Workflow states (from `sdlc-orchestrator.agent.md`)

```
DISCOVER → INGEST → CLARIFY → REQUIREMENTS_APPROVAL →
ARCHITECTURE → DESIGN_REVIEW → DESIGN_APPROVAL →
PLAN → PLAN_APPROVAL →
IMPLEMENT → TEST → CODE_REVIEW → VERIFY →
PR_READY → HUMAN_PR_REVIEW → COMPLETE
```

Delegation is sequential, one state at a time; subagents receive self-contained tasks; state is
tracked with the `todo` list. No persisted workflow state exists in `.github/workflow-state/`.

### 3.3 File hashes (Git blob SHA-1 of working-tree content)

Agents:

| File | Blob hash |
|------|-----------|
| `.github/agents/architecture.agent.md` | `89b34d2010cbc10f69c216530f53b642e26903f1` |
| `.github/agents/code-review.agent.md` | `799cf4ba9866a6edab9c165c2b8e331de9d4d463` |
| `.github/agents/design-review.agent.md` | `44b11f44cf74d5ba5c1db1135d4f3eaa846d4ef1` |
| `.github/agents/documentation.agent.md` | `2f7cc257fa19e8052d7940bf20b05bdb05a94296` |
| `.github/agents/implementation.agent.md` | `821d11537d03cf5f38a2db7f7b468b4d91ca10ec` |
| `.github/agents/planning.agent.md` | `2186955c90149b8bdd533012a971107b1b54c72a` |
| `.github/agents/pr.agent.md` | `33ebde93ded57f3a0547ff0106170d5431951c9d` |
| `.github/agents/requirement-analyst.agent.md` | `6e926c44e39f33e9a0df9e2f250aacfe50b72f19` |
| `.github/agents/sdlc-orchestrator.agent.md` | `b4b391d33846fc2f2a65d6f27cb1b7254b0493b1` |
| `.github/agents/test-verification.agent.md` | `36e5b19bb515c1816ee8c1de245f5bee842adead` |

Prompts:

| File | Blob hash |
|------|-----------|
| `analyze-requirement.prompt.md` | `095208d44d6950ec62bf600fb2c4ae04e2e33230` |
| `clarify-requirement.prompt.md` | `34f635640235228562c949cfa049ed537136d996` |
| `create-implementation-plan.prompt.md` | `b0df2d897268db7aa92fa5b0eba0be7b0c27561b` |
| `create-pr.prompt.md` | `f74f12dc896cbe2c07193f7cfa273d7ff6657596` |
| `design-architecture.prompt.md` | `aa8726dbd7ed53ae57cd47950bdf148cba600bda` |
| `generate-tests.prompt.md` | `83b06051dd12fd4dc078c8d667d9f56a2b0833f6` |
| `implement-task.prompt.md` | `a487029806be1d16a15356dafb2c4c269667f094` |
| `review-code.prompt.md` | `b096d9df31e656359efc861c3867f86bfe6c9c58` |
| `review-design.prompt.md` | `0bcef765d3806ffdf2ca085a5f80700d024a764e` |
| `sync-documentation.prompt.md` | `29ae0c3c0c1eb2437887c4f19f7ab17c024284e9` |
| `verify-release.prompt.md` | `b4c20c53fac6ed1b6f5909f3f7fb3d935fc555e4` |

Skills (`.github/skills/<name>/SKILL.md`):

| Skill | Blob hash |
|-------|-----------|
| architecture-design | `aeae12f91b77f2a5affcc579b46d3a4b2ddd5ab0` |
| design-review | `188fe3c69566f038ad30bfa269935caa1446ec93` |
| documentation-sync | `7127be009a6adbd2040a5a347d8a1fae7af821d5` |
| implementation-planning | `45142cd05dcd06e98ea2cbdfbc964ad12fbd18ea` |
| jira-integration | `9359dc537381ed79b67d6b6b82df189195c564f2` |
| pull-request | `64671b88d8ac852bcf1225aa1973b027d19f245c` |
| requirement-analysis | `a2c1676c807b7533eb0829fb0071ea6391a5549a` |
| security-review | `50c1d976f9e4d0ce76e90c61ba9a58f4005f9fd1` |
| testing | `5043f8096a15eaa08cdcf14e02afb2a9c54e22ab` |

Orchestration, hooks, instructions and build configuration:

| File | Blob hash |
|------|-----------|
| `.github/copilot-instructions.md` | `9c2db33df38c4a82ceac28954ea6ecf954fef65d` |
| `.github/hooks/audit.json` | `c5cf8f4899ecfde2f32c3fac0fbd9538ae4afd73` |
| `.github/hooks/security.json` | `8470e0dd70cf7287dded114692abfdc9ca5a7547` |
| `.github/hooks/validation.json` | `34593f4604599e8e8857c1b3b01a91c69f936c6c` |
| `.github/instructions/code-quality.instructions.md` | `f9409f252b33d209a8d4cd2a5c58303042a3aee2` |
| `.github/instructions/documentation.instructions.md` | `f130ef80692b48a0f6884db64dd5e5c9357b1f75` |
| `.github/instructions/integration.instructions.md` | `5cca952842bc016bcb91db2bf65e5c9989a09ce7` |
| `.github/instructions/security.instructions.md` | `4d66145e7a132f4b1f6ff1d1405e8a07d7a8d6c9` |
| `.github/instructions/testing.instructions.md` | `f97c27c9ab74e28fa915f904b85cfb8c2b04d36e` |
| `.vscode/mcp.json` | `812bee25a8e58447048b2f96266ff93234ee5c2e` |
| `package.json` | `13951f2b18c1600e3f3cc9c3eb2d31e826fc1817` |
| `tsconfig.json` | `a8855a15f977c5529ea2576f45756d431aa8a7ce` |
| `jest.config.mjs` | `0123ecb97b99912e590466572e42b1711333afb3` |

## 4. Existing Optimization Mechanisms

Recorded as present; not evaluated.

- **Least-privilege tool sets** per specialist agent (Section 3.1); only `pr` has GitHub MCP.
- **Sequential single-state delegation** with self-contained subagent tasks (orchestrator).
- **Model selection:** orchestrator `Auto (copilot)`; specialists unpinned (inherit session model).
- **Scoped instructions** by path (`applyTo`) rather than global loading.
- **Skills** loaded on demand from `.github/skills/`.
- **Tokenomics Phase 2 optimization framework** (`tokenomics:optimize`): analysis, comparison,
  recommendations, run manifests, model normalization (measurement tooling, not runtime optimization).

## 5. Existing Quality Gates

### 5.1 Human approval points

| Gate | Condition | Next state |
|------|-----------|------------|
| REQUIREMENTS_APPROVAL | `requirements.md` complete, ambiguities resolved | ARCHITECTURE |
| DESIGN_APPROVAL | `architecture.md` + `design-review.md` have no blocking findings | PLAN |
| PLAN_APPROVAL | `impl-plan.md` dependency-ordered and complete | IMPLEMENT |
| IMPLEMENTATION gate | Agent proposes production changes | Continue / stop |
| PR gate | Verification passes, no secret violations | HUMAN_PR_REVIEW |
| HUMAN_PR_REVIEW | Human reviews draft PR | COMPLETE |

Silence is not approval; blocking findings from any specialist pause the workflow.

### 5.2 Deterministic hooks

| Hook file | Events → script (`src/security/hooks/`) |
|-----------|------------------------------------------|
| `security.json` | `preToolUse` → `pre-tool-use.mjs`; `postToolUse` → `post-tool-use.mjs` (10 s) |
| `audit.json` | `sessionStart`, `userPromptSubmitted`, `errorOccurred`, `sessionEnd` (10 s) |
| `validation.json` | `subagentStop` → `subagent-stop.mjs`; `agentStop` → `agent-stop.mjs` (15 s) |

### 5.3 Test and build commands (`package.json`)

| Script | Command |
|--------|---------|
| `build` | `tsc -p tsconfig.build.json` |
| `typecheck` | `tsc --noEmit` |
| `test` | `jest --coverage` |
| `test:unit` / `test:integration` / `test:security` | `jest --testPathPattern=tests/{unit,integration,security}` |
| `lint` | `eslint src/ tests/` (ESLint is not in `devDependencies`) |
| `secret-scan` | `tsx src/security/secret-scan-cli.ts` |
| `tokenomics` | `tsx src/tokenomics/tokenomics-cli.ts` |
| `tokenomics:optimize` | `tsx src/tokenomics/optimization/optimization-cli.ts` |

28 `*.test.ts` files exist under `tests/`. No `.github/workflows/` CI exists. Tests were **not**
executed for this freeze; no pass/fail result is claimed.

## 6. Tokenomics and Telemetry Configuration

### 6.1 Tokenomics implementation

Documented in `docs/tokenomics.md` (working-tree blob `69b2ce8a7c19c106913ab64aee4b56cca00a329d`, modified vs HEAD).

- Phase 1 observability/ingestion; persisted record `schemaVersion: 2`.
- Phase 2 optimization and efficiency framework (section 12).
- Clean Baseline v2 infrastructure (section 13) — plan approved 2026-12-29; worktree preparation
  and six benchmark runs **not** approved/executed.
- Tokenomics v1 scoped ingestion, explicit evaluation evidence and consolidated report (section 14),
  implemented in the uncommitted/untracked files listed in Section 2.

### 6.2 Historical baselines and reports (git-ignored; SHA-256 prefix)

| Artifact | SHA-256 (16) | Modified |
|----------|--------------|----------|
| `tokenomics/data/executions.jsonl` (8,416,832 B) | `349495F82A9D2789` | 2027-01-01 15:19 |
| `data/baselines/phase1-EPMCDMETST-52015-through-pr-gate.json` | `D19441696E08B07A` | 2026-12-29 15:58 |
| `data/baselines/baseline-01-EPMCDMETST-52015-20261231-001.json` | `89BF8B9AF26EC214` | 2027-01-01 15:19 |
| `data/baseline-annotations/phase1-EPMCDMETST-52015-through-pr-gate.json` | `5DC4D14D5C965DDE` | 2026-12-29 18:07 |
| `data/baseline-annotations/baseline-01-EPMCDMETST-52015-20261231-001.json` | `20D1B995AF07D25F` | 2027-01-01 15:19 |
| `data/telemetry/baseline-01/run/agent-host.jsonl` | `BF3CC288BEEA66B3` | 2027-01-01 15:13 |
| `data/telemetry/baseline-01/run/copilot-spans.jsonl` | `8F925122917E575F` | 2027-01-01 15:13 |
| `reports/phase1-EPMCDMETST-52015-through-pr-gate.{json,md}` | `B1668C6054800A97` / `9082F687051A1A2E` | 2026-12-29 |
| `reports/phase2-baseline-analysis-final.json` | `7106398882340176` | 2026-12-29 18:24 |
| `reports/baseline-01/baseline-01-report.json` | `7AE62FBA51DA6B56` | 2027-01-01 15:19 |
| `reports/baseline-01/baseline-01-annotated-analysis.json` | `A3A56A8B8E8720C6` | 2027-01-01 15:19 |
| `reports/baseline-01/comparison-with-phase1.md` | `4E3E6B316D15972D` | 2027-01-01 15:28 |
| `reports/v1-demo/v1-demo-4918161b0d794e32bdcb7d096e704dd5.json` | `D66C6157F0ECA801` | 2027-01-01 16:30 |

Both baselines are annotated **provisional** (partial token measurement, incomplete attribution,
no launch-time configuration snapshot). The phase1 baseline ended at VERIFY; baseline-01 covers
the PR approval-gate window (437 model calls; 19 without tokens; 173 unattributed).

Example configs (tracked): `tokenomics/config/pricing.example.json`,
`tokenomics/config/phase2/{agent-mapping,model-normalization,snapshot-spec}.example.json`.

### 6.3 Telemetry configuration (VS Code user settings, read-only)

Environment: VS Code 1.151.1, Node v22.17.1. (Tokenomics section 4.1 was verified on 1.150.0.)

| Setting | Value |
|---------|-------|
| `github.copilot.chat.otel.enabled` | `true` |
| `github.copilot.chat.otel.exporterType` | `file` |
| `github.copilot.chat.otel.outfile` | `<repo>\tokenomics\data\telemetry\baseline-01\copilot-spans.jsonl` |
| `github.copilot.chat.otel.captureContent` | `false` |
| `github.copilot.chat.otel.captureIdentity` | `false` |
| `chat.agentHost.otel.enabled` | `true` |
| `chat.agentHost.otel.exporterType` | `file` |
| `chat.agentHost.otel.outfile` | `<repo>\tokenomics\data\telemetry\baseline-01\agent-host.jsonl` |
| `chat.agentHost.otel.captureContent` | `false` |

Live outfiles at capture: `baseline-01/agent-host.jsonl` (21,648,362 B, modified 19:04:20, locked)
and `baseline-01/copilot-spans.jsonl` (4,246,348 B, modified 16:24:59, locked). Not hashed
because the exporter holds them open.

## 7. Known Reproducibility Risks

1. **Live exporter writes into Baseline-01 telemetry paths.** Both outfiles still point to
   `tokenomics/data/telemetry/baseline-01/`, and `agent-host.jsonl` was being appended during this
   freeze (including this session). The `run/` subfolder copies are the stable Baseline-01 capture.
2. **Uncommitted starting point.** 27 modified and 6 untracked files (all Tokenomics code, tests and
   docs); HEAD `afceda7` alone cannot reproduce the working tree.
3. **Provisional baselines.** Both existing baselines lack a launch-time configuration snapshot and
   full attribution/token coverage; their scopes differ (through VERIFY vs PR-gate window).
4. **Unpinned specialist models.** Nine specialists inherit the session model; the orchestrator uses
   `Auto (copilot)`. Model choice may vary between runs unless declared.
5. **VS Code version drift.** 1.151.1 now vs 1.150.0 when telemetry behavior was verified.
6. **Shared `executions.jsonl` store** holds all historical executions; create-only baselines and
   reports protect existing IDs, but new ingestion into the default data dir appends to it.
7. **`lint` script unusable as-is** (ESLint not declared); lint results cannot serve as a gate.
8. **No CI**; gate evidence is local and self-declared.

Risk 1 is resolved by Section 8.

## 8. Phase 2 Precondition — Telemetry Output Redirect

**Performed:** 2027-01-01 ~19:08 +05:30. No ingestion, no SDLC run, no change to Tokenomics
records, baselines, annotations or reports, and no change to agents, prompts, skills, hooks or
orchestration code.

### 8.1 Change

Only the two `outfile` keys in the VS Code user `settings.json` were changed. Enablement, exporter
type, `captureContent: false` and `captureIdentity: false` are unchanged (Section 6.3).

| Setting | Before | After |
|---------|--------|-------|
| `github.copilot.chat.otel.outfile` | `<repo>\tokenomics\data\telemetry\baseline-01\copilot-spans.jsonl` | `<repo>\tokenomics\data\telemetry\optimization-development\copilot-spans.jsonl` |
| `chat.agentHost.otel.outfile` | `<repo>\tokenomics\data\telemetry\baseline-01\agent-host.jsonl` | `<repo>\tokenomics\data\telemetry\optimization-development\agent-host.jsonl` |

Created directory `tokenomics/data/telemetry/optimization-development/` (git-ignored via
`tokenomics/data/`). This location is development-only and is not a baseline.

### 8.2 Verification

**Stable Baseline-01 captures (full SHA-256), before and after the change: identical.**

| File | Bytes | SHA-256 | Modified |
|------|-------|---------|----------|
| `baseline-01/run/agent-host.jsonl` | 11,970,511 | `BF3CC288BEEA66B3252DC2D1768E7A225DD4A2B730FC7324D53AF41FD833321B` | 2027-01-01 15:13:01 |
| `baseline-01/run/copilot-spans.jsonl` | 3,584,127 | `8F925122917E575F61DB0FEA03C30B7E61522FAB118EDE2F5D76EEA8BB1D2EFA` | 2027-01-01 15:13:22 |

**Active settings:** both `outfile` values point to `optimization-development`; the settings file
contains zero `baseline-01` references.

**Exporter switch observed** (VS Code applied the setting without a restart):

| File | Bytes | Last write |
|------|-------|-----------|
| `baseline-01/agent-host.jsonl` (live, not a baseline) | 22,156,120 | 19:08:18 |
| `baseline-01/copilot-spans.jsonl` (live, not a baseline) | 8,298,940 | 19:08:16 |
| `optimization-development/agent-host.jsonl` | 104,530 | 19:08:36 |
| `optimization-development/copilot-spans.jsonl` | 0 | 19:08:23 |

### 8.3 Residual notes

- The top-level `baseline-01/agent-host.jsonl` and `baseline-01/copilot-spans.jsonl` files contain
  development-session telemetry appended after the Baseline-01 run (including this freeze). They
  are **not** the Baseline-01 record; the stable captures are the `run/` files above. They were
  left in place unmodified.
- The redirect is a machine-level user setting and is not version-controlled; re-verify it before
  each benchmark run.
