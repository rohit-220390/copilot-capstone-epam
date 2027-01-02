import { createHash } from 'node:crypto';

export interface WorktreeEntry {
  path: string;
  /** SHA-256 of the file bytes, or null when the path no longer exists (deleted). */
  contentHash: string | null;
}

/** Extracts every changed path from `git status --porcelain=v1 -z` output, including rename/copy sources. */
export function parsePorcelainZ(output: string): string[] {
  const tokens = output.split('\0').filter((token) => token.length > 0);
  const paths: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.length < 4) {
      throw new Error(`Unexpected git status entry: "${token}"`);
    }
    const status = token.slice(0, 2);
    paths.push(token.slice(3));
    if (/[RC]/.test(status) && i + 1 < tokens.length) {
      paths.push(tokens[++i]);
    }
  }
  return [...new Set(paths)].sort((a, b) => a.localeCompare(b));
}

/**
 * Identifies the exact working-tree content: HEAD plus the bytes of every uncommitted path.
 * Git-ignored files are excluded, so generated output (coverage, dist, telemetry) does not affect it.
 */
export function computeWorktreeFingerprint(head: string, entries: WorktreeEntry[]): string {
  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
  return createHash('sha256').update(JSON.stringify({ head, entries: sorted })).digest('hex');
}
