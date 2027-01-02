import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ForbiddenEvidenceError,
  collectEvidence,
  computeManifestDigest,
  forbiddenReason,
  normalizeRelativePath,
  orchestratorRequests,
  type EvidenceRequest,
} from '../../../../src/evals/evidence/manifest.js';
import { resolveEvidenceRoot, type EvidenceRoot } from '../../../../src/evals/evidence/roots.js';
import { sha256Hex } from '../../../../src/evals/util/canonical.js';

let base: string;
let root: EvidenceRoot;
let outside: string;

function write(relative: string, content: string, at = root.realPath): string {
  const path = join(at, relative);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
  return path;
}

const request = (path: string, kind: EvidenceRequest['kind'] = 'product-file'): EvidenceRequest => ({ root: 'orchestrator', path, kind });

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'evals-manifest-')));
  mkdirSync(join(base, 'root'));
  outside = join(base, 'outside');
  mkdirSync(outside);
  root = resolveEvidenceRoot('orchestrator', join(base, 'root'));
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('normalizeRelativePath', () => {
  it('normalizes separators and dot segments and rejects escapes and absolute paths', () => {
    expect(normalizeRelativePath('docs\\a\\..\\b.md')).toBe('docs/b.md');
    expect(normalizeRelativePath('./docs/b.md')).toBe('docs/b.md');
    for (const path of ['../x.md', 'docs/../../x.md', '/etc/x', 'C:\\x.md', 'c:/x.md', '.', '..']) {
      expect(normalizeRelativePath(path)).toBeNull();
    }
  });
});

describe('forbiddenReason', () => {
  it.each([
    ['.env', 'environment file'],
    ['config/.env.local', 'environment file'],
    ['.env.example', 'environment file'],
    ['secrets/CREDENTIALS.json', 'credential file'],
    ['.github/workflow-state/audit.log', 'audit log'],
    ['.github/workflow-state/state.md', 'protected directory'],
    ['tokenomics/data/executions.jsonl', 'telemetry or execution log'],
    ['tokenomics/data/telemetry/run/spans.json', 'telemetry file'],
    ['node_modules/pkg/readme.md', 'protected directory'],
    ['.git/config', 'protected directory'],
    ['C:\\repo\\tokenomics\\data\\telemetry\\x.json', 'telemetry file'],
  ])('refuses %s', (path, reason) => {
    expect(forbiddenReason(path)).toBe(reason);
  });

  it('allows ordinary artifacts and the explicitly supplied Jira snapshot location', () => {
    expect(forbiddenReason('docs/requirements.md')).toBeNull();
    expect(forbiddenReason('C:/repo/tokenomics/data/evidence/jira-1/current.json')).toBeNull();
  });
});

describe('orchestratorRequests', () => {
  it('lists the fixed artifacts plus other Markdown files directly under docs', () => {
    write('docs/requirements.md', '# R');
    write('docs/extra.md', '# E');
    write('docs/notes.txt', 'x');
    write('docs/nested/deep.md', '# D');
    const requests = orchestratorRequests(root);
    expect(requests.find((entry) => entry.path === 'docs/requirements.md')?.kind).toBe('requirements');
    expect(requests.find((entry) => entry.path === 'docs/extra.md')?.kind).toBe('docs-markdown');
    expect(requests.map((entry) => entry.path)).not.toEqual(expect.arrayContaining(['docs/notes.txt', 'docs/nested/deep.md']));
    expect(requests.filter((entry) => entry.kind !== 'docs-markdown')).toHaveLength(7);
  });
});

describe('collectEvidence', () => {
  it('reads each present file once, hashing exactly the bytes later served to parsers', () => {
    write('docs/requirements.md', '\uFEFF# Requirements');
    const collection = collectEvidence({ roots: [root], requests: [request('docs/requirements.md', 'requirements')] });
    const entry = collection.entry('orchestrator:docs/requirements.md');
    const bytes = collection.bytes('orchestrator:docs/requirements.md')!;
    expect(entry).toMatchObject({ root: 'orchestrator', path: 'docs/requirements.md', kind: 'requirements', basis: 'observed', status: 'present', bytes: bytes.length });
    expect(entry?.sha256).toBe(sha256Hex(bytes));

    write('docs/requirements.md', '# Changed after collection');
    expect(collection.text('orchestrator:docs/requirements.md')).toBe('# Requirements');
  });

  it('records missing files and directories without hashes', () => {
    mkdirSync(join(root.realPath, 'docs'), { recursive: true });
    const collection = collectEvidence({ roots: [root], requests: [request('docs/missing.md'), request('docs')] });
    expect(collection.entry('orchestrator:docs/missing.md')).toMatchObject({ status: 'missing', sha256: null, bytes: null });
    expect(collection.entry('orchestrator:docs')).toMatchObject({ status: 'unreadable', sha256: null });
  });

  it('never reads paths that escape the root, and never persists absolute paths', () => {
    write('secret.md', 'outside content', outside);
    const absolute = join(outside, 'secret.md');
    const collection = collectEvidence({ roots: [root], requests: [request('../outside/secret.md'), request(absolute)] });
    const entries = collection.entries;
    expect(entries.map((entry) => entry.status)).toEqual(['outside-root', 'outside-root']);
    expect(entries.every((entry) => entry.sha256 === null)).toBe(true);
    expect(JSON.stringify(entries)).not.toContain(base.replaceAll('\\', '\\\\'));
    expect(entries.some((entry) => /^\[absolute-path:[0-9a-f]{12}\]$/.test(entry.path))).toBe(true);
  });

  it('treats a junction or directory link leaving the root as outside-root', () => {
    write('target.md', 'outside content', outside);
    symlinkSync(outside, join(root.realPath, 'link'), 'junction');
    const collection = collectEvidence({ roots: [root], requests: [request('link/target.md')] });
    expect(collection.entry('orchestrator:link/target.md')).toMatchObject({ status: 'outside-root', sha256: null });
    expect(collection.bytes('orchestrator:link/target.md')).toBeUndefined();
  });

  it('records forbidden files as forbidden and never reads them', () => {
    write('.env', 'X=1');
    write('.github/workflow-state/audit.log', '{}');
    write('tokenomics/data/telemetry/spans.json', '{}');
    const collection = collectEvidence({
      roots: [root],
      requests: [request('.env'), request('.github/workflow-state/audit.log'), request('tokenomics/data/telemetry/spans.json')],
    });
    for (const entry of collection.entries) {
      expect(entry).toMatchObject({ status: 'forbidden', sha256: null, bytes: null });
      expect(collection.bytes(entry.id)).toBeUndefined();
    }
  });

  it('collects supplied inputs as declared evidence by file name only, including a Tokenomics evidence path', () => {
    const evidence = write('evidence.json', '{}', outside);
    const snapshot = write('tokenomics/data/evidence/jira/current.json', '{"normalized":{}}', outside);
    const collection = collectEvidence({
      roots: [root],
      requests: [],
      inputs: [{ filePath: evidence, kind: 'evidence-input' }, { filePath: snapshot, kind: 'jira-snapshot' }],
    });
    expect(collection.entries).toEqual([
      expect.objectContaining({ id: 'input:current.json', root: 'input', path: 'current.json', kind: 'jira-snapshot', basis: 'declared', status: 'present' }),
      expect.objectContaining({ id: 'input:evidence.json', root: 'input', path: 'evidence.json', kind: 'evidence-input', basis: 'declared', status: 'present' }),
    ]);
  });

  it('rejects forbidden, missing or colliding supplied input files', () => {
    const env = write('.env', 'X=1', outside);
    const telemetry = write('tokenomics/data/telemetry/run/agent-host.json', '{}', outside);
    const log = write('spans.jsonl', '{}', outside);
    const first = write('a/evidence.json', '{}', outside);
    const second = write('b/evidence.json', '{}', outside);
    for (const filePath of [env, telemetry, log]) {
      expect(() => collectEvidence({ roots: [root], requests: [], inputs: [{ filePath, kind: 'evidence-input' }] })).toThrow(ForbiddenEvidenceError);
    }
    expect(() => collectEvidence({ roots: [root], requests: [], inputs: [{ filePath: join(outside, 'none.json'), kind: 'evidence-input' }] }))
      .toThrow('does not exist');
    expect(() => collectEvidence({
      roots: [root],
      requests: [],
      inputs: [{ filePath: first, kind: 'evidence-input' }, { filePath: second, kind: 'jira-snapshot' }],
    })).toThrow('share the name "evidence.json"');
  });

  it('refuses requests for a root that was not supplied', () => {
    expect(() => collectEvidence({ roots: [root], requests: [{ root: 'product', path: 'src/a.ts', kind: 'product-file' }] }))
      .toThrow('product root, which was not supplied');
  });

  it('deduplicates repeated requests and keeps the first kind', () => {
    write('docs/requirements.md', '# R');
    const collection = collectEvidence({
      roots: [root],
      requests: [request('docs/requirements.md', 'requirements'), request('./docs/requirements.md', 'docs-markdown')],
    });
    expect(collection.entries).toHaveLength(1);
    expect(collection.entries[0].kind).toBe('requirements');
  });

  it('computes an order-independent manifest digest that changes with content', () => {
    write('docs/a.md', 'A');
    write('docs/b.md', 'B');
    const forward = collectEvidence({ roots: [root], requests: [request('docs/a.md'), request('docs/b.md')] });
    const reverse = collectEvidence({ roots: [root], requests: [request('docs/b.md'), request('docs/a.md')] });
    expect(forward.digest()).toBe(reverse.digest());
    write('docs/b.md', 'B2');
    const changed = collectEvidence({ roots: [root], requests: [request('docs/a.md'), request('docs/b.md')] });
    expect(changed.digest()).not.toBe(forward.digest());
    expect(computeManifestDigest(forward.entries)).toBe(forward.digest());
  });

  it('marks parsed evidence as parse-failed only when it was present', () => {
    write('docs/a.md', 'A');
    const collection = collectEvidence({ roots: [root], requests: [request('docs/a.md'), request('docs/none.md')] });
    collection.markParseFailed('orchestrator:docs/a.md');
    expect(collection.entry('orchestrator:docs/a.md')?.status).toBe('parse-failed');
    expect(() => collection.markParseFailed('orchestrator:docs/none.md')).toThrow('Cannot mark evidence');
  });
});
