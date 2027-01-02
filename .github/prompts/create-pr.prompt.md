---
agent: agent
description: Generate PR description, changelog, and reviewer checklist
---

# Create PR

Generate the pull request with all required sections after verification passes.

## Inputs

- Verification summary (must show PASS)
- Human approval of the PR gate (required before this prompt runs)
- List of changed files
- Source requirement IDs
- Test evidence

## Steps

1. Verify that the verification summary shows PASS.
2. Generate the PR description with all 5 required sections (see `pull-request` skill).
3. Update `docs/changelog.md` with the change entry.
4. Create the **draft** PR using git commands (branch, commit, push) and the GitHub MCP server; the human then reviews and merges it.

## Expected Output

- PR description with: Summary, Changes Made, Test Evidence, Known Limitations, Reviewer Checklist.
- Updated `docs/changelog.md`.
- Git branch and PR created.

## Stop Conditions

- If verification did not pass, refuse to create the PR and report why.
- If test evidence is missing, refuse and report.
