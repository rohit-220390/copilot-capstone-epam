---
applyTo: "**"
---
# Security Instructions

- Never place API tokens, passwords, or auth headers in source files, agent definitions, skill files, prompt files, logs, or PR descriptions.
- Credentials are loaded from environment variables or GitHub Actions secrets only.
- `.env` files must be in `.gitignore`. Commit only `.env.example` with empty values.
- Log output must redact Authorization headers, token-like strings, and email/password patterns.
- The `preToolUse` hook must deny attempts to read `.env`, write credential patterns, or execute unauthorized destructive commands.
- Use a dedicated least-privilege integration identity for Atlassian access.
- Validate and sanitize all external input before using it in file paths, shell commands, or API calls.
