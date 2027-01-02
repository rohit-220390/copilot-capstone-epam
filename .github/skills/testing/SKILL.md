---
name: testing
description: Use when generating or running unit tests, integration tests, documentation quality checks, or producing verification evidence.
---

# Testing Skill

## Test Layers

| Layer | Scope | Examples |
|-------|-------|----------|
| Unit | Individual functions | Normalization, hashing, delta calculation, mapping logic, redaction |
| Integration | External system interaction | Jira retrieval, pagination, auth failure, rate limiting |
| Agent Contract | Agent output validation | Expected artifacts, required structure, stop conditions |
| Documentation Quality | Doc completeness | Broken links, required sections, source traceability |
| Security | Credential protection | Secret scanning, unsafe tool denial, log redaction |
| End-to-End | Full workflow | Changed requirement → docs updated → tests pass → PR |

## Test File Conventions

- Source: `src/foo/bar.ts` → Test: `tests/unit/foo/bar.test.ts`
- Integration tests: `tests/integration/`
- Security tests: `tests/security/`

## Documentation Quality Checks

1. Every `docs/*.md` file has an H1 title.
2. Requirement references use valid source IDs.
3. No broken internal links.
4. `docs/documentation-map.md` entries reference existing files.
5. Architecture diagrams are present where referenced.

## Rules

- Never fabricate test output. Only report actual results.
- Evidence reuse: a TEST result may be reused at VERIFY only if `npm run worktree-fingerprint` is unchanged since it was recorded and the command exited 0. The secret scan and documentation quality checks always run fresh at VERIFY.
- Integration tests use mocked HTTP in CI; real calls only for demo.
- Every behavior change needs at least one happy-path and one failure test.
- Report: command executed, exit code, relevant output.
