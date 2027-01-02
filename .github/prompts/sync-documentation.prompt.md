---
agent: agent
description: Analyze requirement delta and update impacted repository documentation
---

# Sync Documentation

Analyze the requirement change and synchronize affected repository documentation.

## Inputs

- Changed requirement (current normalized version and its `requirement-delta` record in `docs/requirements.md`)
- `docs/documentation-map.md` — requirement-to-artifact mapping

## Steps

1. Reuse the `requirement-delta` record for the requirement in `docs/requirements.md` when its `toHash` matches the requirement's current `contentHash`; otherwise calculate the delta and say so.
2. Look up affected artifacts in `docs/documentation-map.md`.
3. Search the repository for additional references to the requirement ID.
4. Generate proposed documentation patches.
5. Validate consistency with requirements and architecture.
6. Run documentation quality checks.
7. Update `docs/documentation-map.md` if mappings changed.

## Expected Output

- Updated documentation files.
- Updated `docs/documentation-map.md`.
- Summary of changes made and why.

## Stop Conditions

- If the change affects architecture or removes information, stop and request human approval.
- If consistency validation fails, stop and report conflicts.
