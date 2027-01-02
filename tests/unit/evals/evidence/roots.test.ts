import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  SubjectChangedError,
  assertSubjectStable,
  captureSubject,
  captureSubjectRoot,
  computeSubjectDigest,
  resolveEvidenceRoot,
} from '../../../../src/evals/evidence/roots.js';
import type { SubjectRoot } from '../../../../src/evals/model.js';
import { sha256Hex } from '../../../../src/evals/util/canonical.js';

jest.setTimeout(60_000);

const TSX_CLI = resolve('node_modules/tsx/dist/cli.mjs');
const FINGERPRINT_CLI = resolve('src/validation/worktree-fingerprint-cli.ts');
let base: string;
let previousCeiling: string | undefined;

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Evals Test', '-c', 'user.email=evals@test.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: 'pipe' });
}

function sleep(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function newRepo(name: string): string {
  const dir = join(base, name);
  mkdirSync(dir);
  git(dir, 'init', '-q');
  return dir;
}

function cliFingerprint(cwd: string): { head: string; fingerprint: string } {
  return JSON.parse(execFileSync(process.execPath, [TSX_CLI, FINGERPRINT_CLI], { cwd, encoding: 'utf-8' })) as { head: string; fingerprint: string };
}

beforeAll(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'evals-roots-')));
  previousCeiling = process.env.GIT_CEILING_DIRECTORIES;
  process.env.GIT_CEILING_DIRECTORIES = base;
});

afterAll(() => {
  if (previousCeiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
  else process.env.GIT_CEILING_DIRECTORIES = previousCeiling;
  rmSync(base, { recursive: true, force: true });
});

describe('resolveEvidenceRoot', () => {
  it('resolves a directory and stores only a digest of its location', () => {
    const dir = join(base, 'plain-root');
    mkdirSync(dir);
    const root = resolveEvidenceRoot('product', dir);
    expect(root.locationSha256).toBe(sha256Hex(realpathSync.native(dir)));
    expect(JSON.stringify(captureSubjectRoot(root))).not.toContain(base.replaceAll('\\', '\\\\'));
  });

  it('rejects missing paths and files', () => {
    const file = join(base, 'a-file.txt');
    writeFileSync(file, 'x');
    expect(() => resolveEvidenceRoot('product', join(base, 'missing'))).toThrow('The product root does not exist or is not a directory.');
    expect(() => resolveEvidenceRoot('orchestrator', file)).toThrow('not a directory');
  });
});

describe('captureSubjectRoot', () => {
  it('reports null git state for a directory outside any repository', () => {
    const dir = join(base, 'not-a-repo');
    mkdirSync(dir);
    expect(captureSubjectRoot(resolveEvidenceRoot('product', dir))).toMatchObject({ gitHead: null, dirty: null, worktreeFingerprint: null });
  });

  it('matches `npm run worktree-fingerprint` for an unborn repository', () => {
    const repo = newRepo('unborn');
    writeFileSync(join(repo, 'a.txt'), 'first');
    const subject = captureSubjectRoot(resolveEvidenceRoot('product', repo));
    const cli = cliFingerprint(repo);
    expect(cli.head).toBe('unborn');
    expect(subject).toMatchObject({ gitHead: null, dirty: true, worktreeFingerprint: cli.fingerprint });
  });

  it('captures HEAD, clean state and CLI-identical fingerprints as the tree changes', () => {
    const repo = newRepo('committed');
    writeFileSync(join(repo, 'a.txt'), 'first');
    writeFileSync(join(repo, '.gitignore'), 'out/\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    const root = resolveEvidenceRoot('orchestrator', repo);

    const clean = captureSubjectRoot(root);
    expect(clean.gitHead).toMatch(/^[0-9a-f]{40}$/);
    expect(clean.dirty).toBe(false);
    expect(clean.worktreeFingerprint).toBe(cliFingerprint(repo).fingerprint);

    writeFileSync(join(repo, 'a.txt'), 'second');
    const dirty = captureSubjectRoot(root);
    expect(dirty.dirty).toBe(true);
    expect(dirty.worktreeFingerprint).not.toBe(clean.worktreeFingerprint);
    expect(dirty.worktreeFingerprint).toBe(cliFingerprint(repo).fingerprint);

    mkdirSync(join(repo, 'out'));
    writeFileSync(join(repo, 'out', 'generated.json'), '{}');
    expect(captureSubjectRoot(root).worktreeFingerprint).toBe(dirty.worktreeFingerprint);
  });

  it('fingerprints the whole repository when the root is a subdirectory', () => {
    const repo = newRepo('nested');
    mkdirSync(join(repo, 'docs'));
    writeFileSync(join(repo, 'docs', 'x.md'), '# X');
    const fromTop = captureSubjectRoot(resolveEvidenceRoot('product', repo));
    const fromSub = captureSubjectRoot(resolveEvidenceRoot('product', join(repo, 'docs')));
    expect(fromSub.worktreeFingerprint).toBe(fromTop.worktreeFingerprint);
  });

  it('leaves the git index untouched when reading status of a stat-dirty entry', () => {
    const repo = newRepo('read-only');
    writeFileSync(join(repo, 'a.txt'), 'content');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    const index = join(repo, '.git', 'index');
    // Rewriting identical content later makes the entry stat-dirty, which git may otherwise refresh into the index.
    sleep(1500);
    writeFileSync(join(repo, 'a.txt'), 'content');
    sleep(1100);
    const before = statSync(index).mtimeMs;
    captureSubjectRoot(resolveEvidenceRoot('product', repo));
    expect(statSync(index).mtimeMs).toBe(before);
  });
});

describe('subject digest and stability guard', () => {
  const root = (overrides: Partial<SubjectRoot> = {}): SubjectRoot => ({
    role: 'orchestrator', locationSha256: 'a'.repeat(64), gitHead: 'b'.repeat(40), dirty: false, worktreeFingerprint: 'c'.repeat(64), ...overrides,
  });

  it('ignores root locations and order in the subject digest', () => {
    const product = root({ role: 'product' });
    expect(computeSubjectDigest([root(), product])).toBe(computeSubjectDigest([product, root({ locationSha256: 'd'.repeat(64) })]));
    expect(computeSubjectDigest([root()])).not.toBe(computeSubjectDigest([root({ worktreeFingerprint: 'e'.repeat(64) })]));
  });

  it('passes when the subject is unchanged and names the changed roots otherwise', () => {
    expect(() => assertSubjectStable([root()], [root()])).not.toThrow();
    try {
      assertSubjectStable([root(), root({ role: 'product' })], [root(), root({ role: 'product', dirty: true })]);
      throw new Error('expected SubjectChangedError');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(SubjectChangedError);
      expect((error as SubjectChangedError).changedRoles).toEqual(['product']);
    }
    expect(() => assertSubjectStable([root()], [])).toThrow('no result was written');
  });

  it('detects a real working-tree change between two captures', () => {
    const repo = newRepo('stability');
    writeFileSync(join(repo, 'a.txt'), 'one');
    const roots = [resolveEvidenceRoot('orchestrator', repo)];
    const before = captureSubject(roots);
    writeFileSync(join(repo, 'a.txt'), 'two');
    expect(() => assertSubjectStable(before, captureSubject(roots))).toThrow(SubjectChangedError);
  });
});
