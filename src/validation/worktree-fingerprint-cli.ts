import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { computeWorktreeFingerprint, parsePorcelainZ, type WorktreeEntry } from './worktree-fingerprint.js';

function git(args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
}

function readHead(): string {
  try {
    return git(['rev-parse', '--verify', 'HEAD']).trim();
  } catch {
    return 'unborn';
  }
}

function hashPath(path: string): string | null {
  if (!existsSync(path) || !statSync(path).isFile()) return null;
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

try {
  const root = git(['rev-parse', '--show-toplevel']).trim();
  process.chdir(root);
  const head = readHead();
  const paths = parsePorcelainZ(git(['status', '--porcelain=v1', '-z', '--untracked-files=all']));
  const entries: WorktreeEntry[] = paths.map((path) => ({ path, contentHash: hashPath(path) }));
  console.log(JSON.stringify({ head, changedPaths: entries.length, fingerprint: computeWorktreeFingerprint(head, entries) }));
} catch (error: unknown) {
  console.error(`Unable to compute worktree fingerprint: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
