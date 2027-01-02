import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IntegrityError, serializeResult } from '../../../src/evals/integrity.js';
import type { EvalResult } from '../../../src/evals/model.js';
import { EvalStore, StoreBusyError, indexEntryFor } from '../../../src/evals/store.js';
import { canonicalJson, canonicalPretty, sha256Hex } from '../../../src/evals/util/canonical.js';
import { CreateOnlyCollisionError } from '../../../src/evals/util/create-only.js';
import { T1, T2, cleanupWorkspaces, workspace } from './store-fixtures.js';

jest.setTimeout(60_000);
afterEach(cleanupWorkspaces);

const indexLines = (store: EvalStore): string[] => readFileSync(store.indexPath, 'utf-8').split('\n').filter((line) => line !== '');

function rewriteResult(store: EvalStore, id: string, text: string): void {
  writeFileSync(store.resultPath(id), text);
  const lines = indexLines(store).map((line) => {
    const entry = JSON.parse(line) as { evalRunId: string; resultSha256: string };
    return entry.evalRunId === id ? canonicalJson({ ...entry, resultSha256: sha256Hex(text) }) : line;
  });
  writeFileSync(store.indexPath, `${lines.join('\n')}\n`);
}

describe('first-time creation', () => {
  it('writes the canonical result, one index line and no report unless one is supplied', () => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    const result = space.run();
    const outcome = store.persist(result);
    const text = readFileSync(store.resultPath(result.evalRunId), 'utf-8');
    expect(outcome).toEqual({ status: 'created', evalRunId: result.evalRunId, resultSha256: sha256Hex(text) });
    expect(text).toBe(serializeResult(result));
    expect(indexLines(store)).toEqual([canonicalJson(indexEntryFor(result, sha256Hex(text)))]);
    expect(existsSync(store.reportsDir)).toBe(false);
    expect(existsSync(store.lockPath)).toBe(false);
    expect(store.verify(result.evalRunId)).toMatchObject({ rulesetMatchesCurrent: true, resultSha256: outcome.resultSha256 });
  });

  it('writes a supplied report create-only alongside the result', () => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    const result = space.run();
    store.persist(result, { report: '<html></html>\n' });
    expect(readFileSync(store.reportPath(result.evalRunId), 'utf-8')).toBe('<html></html>\n');
  });
});

describe('reuse', () => {
  it('reuses an identical evaluation without writing anything', () => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    const first = store.persist(space.run(T1));
    const second = store.persist(space.run(T2));
    expect(second).toEqual({ ...first, status: 'reused' });
    expect(indexLines(store)).toHaveLength(1);
    expect(readdirSync(store.resultsDir)).toEqual([`${first.evalRunId}.json`]);
  });

  it('does not reuse when evidence changes', () => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    store.persist(space.run(T1));
    space.write('sdlc/docs/changelog.md', '# Changed');
    expect(store.persist(space.run(T2)).status).toBe('created');
    expect(indexLines(store)).toHaveLength(2);
  });

  it('does not reuse when the subject fingerprint changes but evidence does not', () => {
    const space = workspace();
    const git = (...args: string[]): void => { execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], { cwd: space.root, stdio: 'pipe' }); };
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    const store = new EvalStore(space.evalsDir);
    const before = space.run(T1);
    store.persist(before);
    space.write('sdlc/src/unrelated.ts', 'export {};');
    const after = space.run(T2);
    expect(after.evidenceManifest.manifestDigest).toBe(before.evidenceManifest.manifestDigest);
    expect(after.subject.subjectDigest).not.toBe(before.subject.subjectDigest);
    expect(store.persist(after).status).toBe('created');
  });

  it('does not reuse when inputs differ, and forceNew always creates', () => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    store.persist(space.run(T1));
    expect(store.persist(space.run(T2, { executionId: 'run-1' })).status).toBe('created');
    expect(store.persist(space.run('2027-01-02T12:00:00.000Z'), { forceNew: true }).status).toBe('created');
    expect(indexLines(store)).toHaveLength(3);
  });

  it('raises an integrity error instead of reusing or overwriting a corrupted result', () => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    const { evalRunId } = store.persist(space.run(T1));
    const path = store.resultPath(evalRunId);
    writeFileSync(path, readFileSync(path, 'utf-8').replace('"generatedAt"', '"generatedAt" '));
    const corrupted = readFileSync(path, 'utf-8');
    const index = readFileSync(store.indexPath, 'utf-8');
    expect(() => store.persist(space.run(T2))).toThrow('result file hash does not match the index');
    expect(readFileSync(path, 'utf-8')).toBe(corrupted);
    expect(readFileSync(store.indexPath, 'utf-8')).toBe(index);
  });

  it('raises an integrity error when the reusable result file is missing', () => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    const { evalRunId } = store.persist(space.run(T1));
    rmSync(store.resultPath(evalRunId));
    expect(() => store.persist(space.run(T2))).toThrow('result file is missing');
    expect(store.inspect().missingResults).toEqual([evalRunId]);
  });
});

describe('verification of stored results', () => {
  const stored = (): { store: EvalStore; result: EvalResult; id: string } => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    const result = space.run();
    return { store, result, id: store.persist(result).evalRunId };
  };

  it('detects a tampered check status even when the index hash was updated to match', () => {
    const { store, result, id } = stored();
    const tampered = JSON.parse(JSON.stringify(result)) as EvalResult;
    tampered.checks.find((check) => check.status === 'NOT_EVALUATED')!.status = 'PASS';
    rewriteResult(store, id, `${canonicalPretty(tampered)}\n`);
    expect(() => store.verify(id)).toThrow('summaries do not match checks');
  });

  it('detects tampered summaries that no longer match the indexed identity', () => {
    const { store, result, id } = stored();
    const tampered = JSON.parse(JSON.stringify(result)) as EvalResult;
    tampered.summaries.overall.status = 'PASS';
    rewriteResult(store, id, `${canonicalPretty(tampered)}\n`);
    expect(() => store.verify(id)).toThrow('index entry does not match the result');
  });

  it('detects tampering that leaves the indexed identity fields intact', () => {
    const { store, result, id } = stored();
    const tampered = JSON.parse(JSON.stringify(result)) as EvalResult;
    tampered.evidenceManifest.entries[0].sha256 = 'f'.repeat(64);
    rewriteResult(store, id, `${canonicalPretty(tampered)}\n`);
    expect(() => store.verify(id)).toThrow('manifestDigest mismatch');
  });

  it('detects invalid JSON and non-canonical formatting', () => {
    const { store, result, id } = stored();
    rewriteResult(store, id, '{"schemaVersion":');
    expect(() => store.verify(id)).toThrow(IntegrityError);
    rewriteResult(store, id, JSON.stringify(result));
    expect(() => store.verify(id)).toThrow('not in canonical serialized form');
  });

  it('rejects unknown and unsafe run IDs', () => {
    const { store } = stored();
    expect(() => store.verify('eval-unknown')).toThrow('unknown evaluation run');
    expect(() => store.verify('../escape')).toThrow('evalRunId must be 1-64 characters');
    expect(() => store.resultPath('a/b')).toThrow('evalRunId must be 1-64 characters');
  });
});

describe('index consistency', () => {
  const populated = (): { store: EvalStore; space: ReturnType<typeof workspace> } => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    store.persist(space.run(T1));
    return { store, space };
  };

  it('appends without altering earlier bytes', () => {
    const { store, space } = populated();
    const before = readFileSync(store.indexPath, 'utf-8');
    space.write('sdlc/docs/changelog.md', '# Changed');
    store.persist(space.run(T2));
    const after = readFileSync(store.indexPath, 'utf-8');
    expect(after.startsWith(before)).toBe(true);
    expect(after.slice(before.length).split('\n').filter(Boolean)).toHaveLength(1);
  });

  it.each<[string, (index: string) => string, string]>([
    ['an invalid JSON line', (index) => `${index}{oops\n`, 'Invalid JSON'],
    ['a duplicate entry', (index) => index + index, 'duplicate evalRunId'],
    ['an incomplete last line', (index) => index.slice(0, -1), 'the last line is incomplete'],
    ['an entry with an unknown field', (index) => index.replace('{', '{"extra":1,'), 'unexpected field extra'],
    ['an entry with an invalid digest', (index) => index.replace(/"inputDigest":"[0-9a-f]{64}"/, '"inputDigest":"xyz"'), 'invalid inputDigest'],
  ])('refuses to read or append to an index with %s', (_name, corrupt, message) => {
    const { store, space } = populated();
    const corrupted = corrupt(readFileSync(store.indexPath, 'utf-8'));
    writeFileSync(store.indexPath, corrupted);
    expect(() => store.readIndex()).toThrow(message);
    space.write('sdlc/docs/changelog.md', '# Changed');
    expect(() => store.persist(space.run(T2))).toThrow(IntegrityError);
    expect(readFileSync(store.indexPath, 'utf-8')).toBe(corrupted);
  });
});

describe('create-only collisions, locking and confinement', () => {
  it('refuses to overwrite an existing result file and reports it as an orphan', () => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    const result = space.run();
    mkdirSync(store.resultsDir, { recursive: true });
    writeFileSync(store.resultPath(result.evalRunId), 'someone else');
    expect(() => store.persist(result)).toThrow(CreateOnlyCollisionError);
    expect(readFileSync(store.resultPath(result.evalRunId), 'utf-8')).toBe('someone else');
    expect(existsSync(store.indexPath)).toBe(false);
    expect(store.inspect().orphanResults).toEqual([result.evalRunId]);
  });

  it('refuses a second result with the same run ID', () => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    const result = space.run();
    store.persist(result);
    expect(() => store.persist(result, { forceNew: true })).toThrow(CreateOnlyCollisionError);
  });

  it('refuses to run while another run holds the index lock, without removing that lock', () => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    mkdirSync(store.dir, { recursive: true });
    writeFileSync(store.lockPath, '999\n');
    expect(() => store.persist(space.run())).toThrow(StoreBusyError);
    expect(readFileSync(store.lockPath, 'utf-8')).toBe('999\n');
  });

  it('refuses protected output locations and output redirected outside the Evals directory', () => {
    const space = workspace();
    expect(() => new EvalStore(join(space.base, 'tokenomics', 'evals'))).toThrow('protected location (tokenomics)');
    expect(() => new EvalStore(join(space.base, '.git', 'evals'))).toThrow('protected location (.git)');
    const outside = join(space.base, 'outside');
    mkdirSync(outside);
    mkdirSync(space.evalsDir);
    symlinkSync(outside, join(space.evalsDir, 'results'), 'junction');
    const store = new EvalStore(space.evalsDir);
    expect(() => store.persist(space.run())).toThrow('resolves outside the Evals directory');
    expect(readdirSync(outside)).toEqual([]);
  });

  it('produces identical files in independent stores for the same inputs and clock', () => {
    const space = workspace();
    const first = new EvalStore(join(space.base, 'evals-a'));
    const second = new EvalStore(join(space.base, 'evals-b'));
    const a = first.persist(space.run(T1));
    const b = second.persist(space.run(T1));
    expect(a).toEqual(b);
    expect(readFileSync(first.resultPath(a.evalRunId), 'utf-8')).toBe(readFileSync(second.resultPath(b.evalRunId), 'utf-8'));
    expect(readFileSync(first.indexPath, 'utf-8')).toBe(readFileSync(second.indexPath, 'utf-8'));
  });
});
