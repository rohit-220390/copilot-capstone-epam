---
applyTo: "tests/**,src/**/*.test.ts"
---
# Testing Instructions

- Every behavior change requires at least one unit test covering the happy path and one covering a failure/edge case.
- Do not claim tests passed unless they actually executed and produced output.
- Test file names mirror source file names: `src/foo/bar.ts` → `tests/unit/foo/bar.test.ts`.
- Use descriptive `describe`/`it` blocks that read as specifications.
- Integration tests that call external APIs must use mocked HTTP responses in CI; real calls are for manual/demo runs only.
- Security tests verify: no secrets in output, forbidden tool calls are denied, log redaction works.
- Documentation quality tests check: broken links, required sections present, source traceability.
