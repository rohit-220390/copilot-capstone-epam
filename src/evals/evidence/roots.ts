import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { computeWorktreeFingerprint, parsePorcelainZ, type WorktreeEntry } from '../../validation/worktree-fingerprint.js';
import type { SubjectRoot, SubjectRootRole } from '../model.js';
import { canonicalDigest, canonicalJson, sha256Hex } from '../util/canonical.js';

export interface EvidenceRoot {
  role: SubjectRootRole;
  /** Canonical absolute path; used for reading only and never persisted. */
  realPath: string;
  locationSha256: string;
}

export class SubjectChangedError extends Error {
  constructor(readonly changedRoles: SubjectRootRole[]) {
    super(`The evaluated subject changed during evaluation (${changedRoles.join(', ')}); no result was written.`);
    this.name = 'SubjectChangedError';
  }
}

export function resolveEvidenceRoot(role: SubjectRootRole, path: string): EvidenceRoot {
  if (!existsSync(path) || !statSync(path).isDirectory()) {
    throw new Error(`The ${role} root does not exist or is not a directory.`);
  }
  const realPath = realpathSync.native(path);
  return { role, realPath, locationSha256: sha256Hex(realPath) };
}

/** Read-only git invocation: fixed arguments, no shell, and no optional index lock writes. */
function git(args: readonly string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  });
}

function hashFile(path: string): string | null {
  if (!existsSync(path) || !statSync(path).isFile()) return null;
  return sha256Hex(readFileSync(path));
}

/** Top-level directory of the git repository containing `cwd`; the orchestrator root for CLI runs. */
export function findRepositoryRoot(cwd: string): string {
  try {
    return git(['rev-parse', '--show-toplevel'], cwd).trim();
  } catch {
    throw new Error('The current directory is not inside a git repository; run Evals from the orchestrator repository.');
  }
}

/**
 * Captures HEAD, dirty state and the worktree fingerprint. The fingerprint uses the same algorithm as
 * `npm run worktree-fingerprint`, so declared verification fingerprints can be compared exactly.
 */
export function captureSubjectRoot(root: EvidenceRoot): SubjectRoot {
  let topLevel: string;
  try {
    topLevel = git(['rev-parse', '--show-toplevel'], root.realPath).trim();
  } catch {
    return { role: root.role, locationSha256: root.locationSha256, gitHead: null, dirty: null, worktreeFingerprint: null };
  }
  let head: string | null;
  try {
    head = git(['rev-parse', '--verify', 'HEAD'], topLevel).trim();
  } catch {
    head = null;
  }
  const paths = parsePorcelainZ(git(['status', '--porcelain=v1', '-z', '--untracked-files=all'], topLevel));
  const entries: WorktreeEntry[] = paths.map((path) => ({ path, contentHash: hashFile(join(topLevel, path)) }));
  return {
    role: root.role,
    locationSha256: root.locationSha256,
    gitHead: head,
    dirty: paths.length > 0,
    worktreeFingerprint: computeWorktreeFingerprint(head ?? 'unborn', entries),
  };
}

export function captureSubject(roots: readonly EvidenceRoot[]): SubjectRoot[] {
  return roots.map(captureSubjectRoot).sort((a, b) => a.role.localeCompare(b.role));
}

/** Root locations are excluded so the same content evaluated from another checkout yields the same digest. */
export function computeSubjectDigest(roots: readonly SubjectRoot[]): string {
  return canonicalDigest(
    [...roots].sort((a, b) => a.role.localeCompare(b.role)).map(({ role, gitHead, dirty, worktreeFingerprint }) => ({ role, gitHead, dirty, worktreeFingerprint })),
  );
}

/** Stability guard: the subject captured after evaluation must equal the one captured before it. */
export function assertSubjectStable(before: readonly SubjectRoot[], after: readonly SubjectRoot[]): void {
  const roles = [...new Set([...before, ...after].map((root) => root.role))];
  const changed = roles.filter((role) => {
    const previous = before.find((root) => root.role === role);
    const current = after.find((root) => root.role === role);
    return canonicalJson(previous ?? null) !== canonicalJson(current ?? null);
  });
  if (changed.length > 0) throw new SubjectChangedError(changed);
}
