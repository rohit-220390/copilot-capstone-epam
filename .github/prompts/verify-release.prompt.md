---
agent: agent
description: Run all tests and documentation quality checks to produce verification evidence
---

# Verify Release

Execute the full verification suite and produce evidence for the PR gate.

## Steps

0. Run `npm run worktree-fingerprint`. If it equals the fingerprint recorded with the TEST evidence, steps 1–3 may reuse TEST results whose command exited 0, labelled "reused from TEST". Otherwise run them.
1. Run unit tests: `npm run test:unit`
2. Run integration tests: `npm run test:integration`
3. Run security tests: `npm run test:security`
4. Run secret scan: `npm run secret-scan` (always run fresh)
5. Run documentation quality checks (broken links, required sections, traceability) (always run fresh).
6. Compile results into a verification summary.

## Expected Output

A verification summary containing:
- Each test suite: command, exit code, pass/fail count, and whether it ran fresh or was reused from TEST
- Worktree fingerprint used
- Secret scan: pass/fail
- Documentation quality: pass/fail with details
- Overall: **PASS** or **FAIL**

## Stop Conditions

- If any suite fails, overall result is FAIL — do not proceed to PR creation.
- Never fabricate results. Report actual command output.
