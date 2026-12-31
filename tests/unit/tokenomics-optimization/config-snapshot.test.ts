import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureSnapshot, diffSnapshots, loadSnapshot, verifySnapshot } from '../../../src/tokenomics/optimization/config-snapshot.js';

function repository(path: string): void {
  mkdirSync(path, { recursive: true });
  execFileSync('git', ['init', path], { stdio: 'ignore' });
  execFileSync('git', ['-C', path, 'config', 'user.email', 'snapshot-test@example.invalid'], { stdio: 'ignore' });
  execFileSync('git', ['-C', path, 'config', 'user.name', 'Snapshot Test'], { stdio: 'ignore' });
  writeFileSync(join(path, 'AGENTS.md'), 'synthetic guidance\n');
  mkdirSync(join(path, '.github', 'agents'), { recursive: true });
  writeFileSync(join(path, '.github', 'agents', 'test.agent.md'), 'synthetic agent\n');
  execFileSync('git', ['-C', path, 'add', '-f', 'AGENTS.md', '.github/agents/test.agent.md'], { stdio: 'ignore' });
  execFileSync('git', ['-C', path, 'commit', '-m', 'synthetic snapshot fixture'], { stdio: 'ignore' });
}
describe('configuration snapshots', () => {
  let temp: string; let data: string; let root: string; let specFile: string;
  beforeEach(() => {
    temp = mkdtempSync(join(tmpdir(), 'config-snapshot-')); data = join(temp, 'data'); root = join(temp, 'repo'); repository(root);
    specFile = join(temp, 'spec.json'); writeSpec();
  });
  afterEach(() => rmSync(temp, { recursive: true, force: true }));
  function writeSpec(overrides: Record<string, unknown> = {}): void {
    const spec = { roots: [{ name: 'product', role: 'product', path: 'repo', files: ['AGENTS.md', '.github/agents/**'] }],
      settings: { path: 'settings.json', keys: ['github.copilot.chat.otel.enabled', 'missing.value', 'extension.object'] }, declared: { model: 'synthetic' }, ...overrides };
    writeFileSync(specFile, JSON.stringify(spec));
    writeFileSync(join(temp, 'settings.json'), '{\n // comments are supported\n "github": { "copilot": { "chat": { "otel": { "enabled": true } } } },\n "extension": {"object": {"b": 2, "a": 1}},\n "unlisted": "not retained",\n}\n');
  }
  function capture(id = 'baseline') { return captureSnapshot(specFile, data, id); }
  it('round trips, retains exact bytes and verifies the live allow-list', () => {
    const snapshot = capture(); expect(loadSnapshot(data, 'baseline')).toEqual(snapshot);
    expect(snapshot.entries.map((entry) => entry.path)).toEqual(['.github/agents/test.agent.md', 'AGENTS.md']);
    expect(snapshot.settings).toEqual({ 'extension.object': '{"a":1,"b":2}', 'github.copilot.chat.otel.enabled': true, 'missing.value': '(absent)' });
    expect(verifySnapshot(data, 'baseline').ok).toBe(true);
    expect(verifySnapshot(data, 'baseline', { product: root })).toMatchObject({ ok: true, problems: [] });
    const retained = join(data, 'snapshots', 'baseline', 'files', 'product', 'AGENTS.md');
    expect(readFileSync(retained, 'utf8')).toBe('synthetic guidance\n');
    expect(existsSync(join(data, 'snapshots', 'baseline', 'files', 'product', 'settings.json'))).toBe(false);
  });
  it('uses a content-only fingerprint across worktrees and exposes deterministic diff', () => {
    const one = capture('one'); const otherRoot = join(temp, 'other'); repository(otherRoot);
    const otherSpec = join(temp, 'spec-other.json');
    writeFileSync(otherSpec, JSON.stringify({ roots: [{ name: 'product', role: 'product', path: 'other', files: ['AGENTS.md', '.github/agents/**'] }], settings: { path: 'settings.json', keys: ['github.copilot.chat.otel.enabled', 'missing.value', 'extension.object'] }, declared: { model: 'synthetic' } }));
    const two = captureSnapshot(otherSpec, data, 'two'); expect(two.fingerprint).toBe(one.fingerprint);
    writeFileSync(join(otherRoot, 'AGENTS.md'), 'changed\n');
    execFileSync('git', ['-C', otherRoot, 'add', 'AGENTS.md']); execFileSync('git', ['-C', otherRoot, 'commit', '-m', 'change'], { stdio: 'ignore' });
    const three = captureSnapshot(otherSpec, data, 'three');
    expect(diffSnapshots(one, three)).toEqual([
      { root: 'product', role: 'snapshot-root', path: '@path', change: 'changed' },
      { root: 'product', role: 'product', path: 'AGENTS.md', change: 'changed' },
    ]);
    expect(diffSnapshots(one, three, { ignoreRootPaths: true })).toEqual([{ root: 'product', role: 'product', path: 'AGENTS.md', change: 'changed' }]);
  });
  it('reports root identity, role, location and allow-list changes even when captured files are identical', () => {
    const original = capture('original');
    writeSpec({ roots: [{ name: 'product', role: 'product', path: 'repo', files: ['AGENTS.md', '.github/**'] }] });
    const broader = capture('broader');
    expect(broader.entries.map((entry) => entry.path)).toEqual(original.entries.map((entry) => entry.path));
    expect(diffSnapshots(original, broader)).toContainEqual({ root: 'product', role: 'snapshot-root', path: '@files/.github/agents/**', change: 'removed' });
    expect(diffSnapshots(original, broader)).toContainEqual({ root: 'product', role: 'snapshot-root', path: '@files/.github/**', change: 'added' });

    writeSpec({ roots: [{ name: 'renamed-product', role: 'product', path: 'repo', files: ['AGENTS.md', '.github/agents/**'] }] });
    const renamed = capture('renamed');
    expect(diffSnapshots(original, renamed)).toContainEqual({ root: 'product', role: 'snapshot-root', path: '@root', change: 'removed' });
    expect(diffSnapshots(original, renamed)).toContainEqual({ root: 'renamed-product', role: 'snapshot-root', path: '@root', change: 'added' });

    writeSpec({ roots: [{ name: 'product', role: 'tooling', path: 'repo', files: ['AGENTS.md', '.github/agents/**'] }] });
    const changedRole = capture('changed-role');
    expect(diffSnapshots(original, changedRole)).toContainEqual({ root: 'product', role: 'snapshot-root', path: '@role', change: 'changed' });
  });
  it('detects modified copies and live added, removed and changed files', () => {
    capture(); const copy = join(data, 'snapshots', 'baseline', 'files', 'product', 'AGENTS.md'); writeFileSync(copy, 'tampered');
    writeFileSync(join(root, 'AGENTS.md'), 'changed live');
    writeFileSync(join(root, '.github', 'agents', 'new.md'), 'new file');
    const result = verifySnapshot(data, 'baseline', { product: root });
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual(expect.arrayContaining([
      { path: 'product/AGENTS.md', problem: 'modified' }, { path: 'product/AGENTS.md', problem: 'changed' },
      { path: 'product/.github/agents/new.md', problem: 'added' },
    ]));
    rmSync(join(root, '.github', 'agents', 'test.agent.md'));
    expect(verifySnapshot(data, 'baseline', { product: root }).problems).toEqual(expect.arrayContaining([{ path: 'product/.github/agents/test.agent.md', problem: 'removed' }]));
  });
  it('is create-only and leaves the original snapshot unchanged', () => {
    capture(); const path = join(data, 'snapshots', 'baseline', 'snapshot.json'); const original = readFileSync(path, 'utf8');
    expect(() => capture()).toThrow(/already exists/); expect(readFileSync(path, 'utf8')).toBe(original);
  });
  it('rejects denied files and traversal without producing a snapshot', () => {
    const spec = JSON.parse(readFileSync(specFile, 'utf8')) as { roots: Array<{ files: string[] }> };
    for (const name of ['.env', '.env.local', 'credentials.log', 'dump.jsonl', 'private.pem', 'secret.key', 'bundle.pfx', '.git/config', 'node_modules/pkg/file', 'workflow-state/state.json']) {
      spec.roots[0]!.files = [name]; writeFileSync(specFile, JSON.stringify(spec));
      expect(() => captureSnapshot(specFile, data, `denied-${Math.random().toString(36).slice(2, 8)}`)).toThrow();
    }
    spec.roots[0]!.files = ['../outside']; writeFileSync(specFile, JSON.stringify(spec));
    expect(() => captureSnapshot(specFile, data, 'traversal')).toThrow(/Unsafe/);
    expect(existsSync(join(data, 'snapshots'))).toBe(false);
  });
  it('rejects symlinks and does not follow links in a selected directory', () => {
    mkdirSync(join(temp, 'outside'), { recursive: true }); writeFileSync(join(temp, 'outside', 'escape.md'), 'external');
    try { symlinkSync(join(temp, 'outside'), join(root, 'linked'), 'junction'); } catch { return; }
    const spec = JSON.parse(readFileSync(specFile, 'utf8')) as { roots: Array<{ files: string[] }> };
    spec.roots[0]!.files = ['linked/escape.md']; writeFileSync(specFile, JSON.stringify(spec));
    expect(() => captureSnapshot(specFile, data, 'symlink')).toThrow();
    expect(existsSync(join(data, 'snapshots'))).toBe(false);
  });
  it('aborts on secret content without revealing it or leaving output', () => {
    const value = 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'; writeFileSync(join(root, 'AGENTS.md'), `token: "${value}"`);
    let message = ''; try { capture(); } catch (error: unknown) { message = error instanceof Error ? error.message : ''; }
    expect(message).toContain('AGENTS.md'); expect(message).not.toContain(value);
    expect(existsSync(join(data, 'snapshots'))).toBe(false);
  });
  it('accepts environment-variable names without mistaking them for secret assignments', () => {
    writeFileSync(join(root, 'AGENTS.md'), 'JIRA_AUTH_TOKEN=environment-variable-name-only');
    expect(capture().entries).toHaveLength(2);
  });
  it('exposes capture and failing live verification through the CLI', () => {
    const cli = ['node_modules/tsx/dist/cli.mjs', 'src/tokenomics/optimization/optimization-cli.ts'];
    const captureResult = spawnSync(process.execPath, [...cli, 'snapshot', 'capture', '--spec', specFile, '--id', 'cli-snapshot', '--data-dir', data], { encoding: 'utf8' });
    expect(captureResult.status).toBe(0); expect(captureResult.stdout).toContain('Snapshot: cli-snapshot'); expect(captureResult.stdout).toContain('Fingerprint:'); expect(captureResult.stdout).toContain('Repository product:');
    const verifyResult = spawnSync(process.execPath, [...cli, 'snapshot', 'verify', '--id', 'cli-snapshot', '--root', `product=${root}`, '--data-dir', data], { encoding: 'utf8' });
    expect(verifyResult.status).toBe(0); expect(verifyResult.stdout).toContain('verified');
    writeFileSync(join(root, '.github', 'agents', 'new.md'), 'new live file');
    const driftResult = spawnSync(process.execPath, [...cli, 'snapshot', 'verify', '--id', 'cli-snapshot', '--root', `product=${root}`, '--data-dir', data], { encoding: 'utf8' });
    expect(driftResult.status).toBe(1); expect(driftResult.stdout).toContain('added: product/.github/agents/new.md');
  });
  it('binds roots and verifies independently supplied manifest digests', () => {
    const original = capture('original');
    const manifest = join(data, 'snapshots', 'original', 'snapshot.json');
    const sha256 = createHash('sha256').update(readFileSync(manifest)).digest('hex');
    expect(verifySnapshot(data, 'original', { fingerprint: original.fingerprint, sha256 }).ok).toBe(true);
    expect(verifySnapshot(data, 'original', { product: root }, { fingerprint: 'bad', sha256: 'bad' }).problems).toEqual(expect.arrayContaining([
      { path: 'snapshot.json', problem: 'fingerprint mismatch' }, { path: 'snapshot.json', problem: 'sha256 mismatch' },
    ]));
    const modified = JSON.parse(readFileSync(manifest, 'utf8')) as typeof original;
    modified.repositories[0]!.dirty = !modified.repositories[0]!.dirty;
    writeFileSync(manifest, JSON.stringify(modified));
    expect(verifySnapshot(data, 'original', { fingerprint: original.fingerprint }).ok).toBe(true);
    expect(verifySnapshot(data, 'original', { sha256 }).ok).toBe(false);
    modified.roots[0]!.files.push('another/**'); writeFileSync(manifest, JSON.stringify(modified));
    expect(() => verifySnapshot(data, 'original')).toThrow(/fingerprint/);
    writeSpec({ roots: [{ name: 'product', role: 'product', path: 'repo', files: ['AGENTS.md'] }] });
    expect(capture('narrow').fingerprint).not.toBe(original.fingerprint);
    writeSpec({ roots: [{ name: 'product', role: 'tooling', path: 'repo', files: ['AGENTS.md'] }] });
    expect(capture('role').fingerprint).not.toBe(loadSnapshot(data, 'narrow').fingerprint);
  });
  it('denies case variants, settings files and denied real path ancestors', () => {
    for (const name of ['.ENV', '.Env.local', '.ENV/nested', 'Workflow-State/item', 'NODE_MODULES/a', 'error.LOG', 'settings.json', '.vscode/SETTINGS.JSON']) {
      writeSpec({ roots: [{ name: 'product', role: 'product', path: 'repo', files: [name] }] });
      expect(() => capture('denied')).toThrow(/Denied/i);
    }
    const nested = join(temp, 'NODE_MODULES', 'repo'); repository(nested);
    writeSpec({ roots: [{ name: 'product', role: 'product', path: nested, files: ['AGENTS.md'] }] });
    expect(() => capture('realpath')).toThrow(/Denied resolved path/);
    mkdirSync(join(root, 'selected'), { recursive: true }); writeFileSync(join(root, 'selected', 'Settings.json'), '{}');
    writeSpec({ roots: [{ name: 'product', role: 'product', path: 'repo', files: ['selected/**'] }] });
    expect(() => capture('directory')).toThrow(/Denied/);
  });
  it('detects unquoted secrets without flagging placeholders or code', () => {
    for (const text of ['API_TOKEN=abcd123456789', 'password: hunter2longvalue', '"api_key": "mixed12345678901"']) {
      writeFileSync(join(root, 'AGENTS.md'), text);
      let message = ''; try { capture('bad'); } catch (error: unknown) { message = error instanceof Error ? error.message : ''; }
      expect(message).toContain('AGENTS.md'); expect(message).not.toContain(text); expect(existsSync(join(data, 'snapshots', 'bad'))).toBe(false);
    }
    writeFileSync(join(root, 'AGENTS.md'), ['API_TOKEN=<placeholder>', 'API_TOKEN=${TOKEN}', 'API_TOKEN=${{ secrets.X }}', 'API_TOKEN=process.env.TOKEN', 'API_TOKEN=', 'API_TOKEN="[REDACTED]"', 'token: string', 'const token = tokens[index]', 'JIRA_AUTH_TOKEN'].join('\n'));
    expect(capture('safe').entries).toHaveLength(2);
  });
  it('looks up literal dotted keys first and distinguishes null from missing', () => {
    writeSpec({ settings: { path: 'settings.json', keys: ['a.b', 'a.c', 'a.d'] } });
    writeFileSync(join(temp, 'settings.json'), JSON.stringify({ 'a.b': true, a: { b: false, c: null } }));
    expect(capture().settings).toEqual({ 'a.b': true, 'a.c': null, 'a.d': '(absent)' });
  });
  it('scans nested settings and declared values for secrets and email addresses', () => {
    writeSpec({ settings: { path: 'settings.json', keys: ['selected'] } });
    for (const value of [{ nested: ['API_TOKEN=abcd123456'] }, { nested: ['person@example.invalid'] }, { password: 'hunter2longvalue' }]) {
      writeFileSync(join(temp, 'settings.json'), JSON.stringify({ selected: value }));
      expect(() => capture('sensitive')).toThrow(/Secret-like/);
    }
    writeFileSync(join(temp, 'settings.json'), JSON.stringify({ selected: { password: '<placeholder>', token: '[REDACTED]', maxTokens: 2000 } }));
    expect(capture('safe-settings').settings).toHaveProperty('selected');
    writeSpec({ declared: { model: 'person@example.invalid' } }); expect(() => capture('email')).toThrow(/Secret-like/);
  });
  it('allows missing product files and directories only for completion', () => {
    const before = capture('before'); rmSync(join(root, 'AGENTS.md')); rmSync(join(root, '.github', 'agents'), { recursive: true });
    expect(() => capture('launch')).toThrow();
    const after = captureSnapshot(specFile, data, 'after', { completion: true });
    expect(diffSnapshots(before, after)).toEqual(expect.arrayContaining([
      { root: 'product', role: 'product', path: 'AGENTS.md', change: 'removed' },
      { root: 'product', role: 'product', path: '.github/agents/test.agent.md', change: 'removed' },
    ]));
    writeSpec({ roots: [{ name: 'tool', role: 'tooling', path: 'repo', files: ['AGENTS.md'] }] });
    expect(() => captureSnapshot(specFile, data, 'tool', { completion: true })).toThrow();
  });
  it('supports CLI completion and externally expected digests', () => {
    const cli = ['node_modules/tsx/dist/cli.mjs', 'src/tokenomics/optimization/optimization-cli.ts'];
    rmSync(join(root, 'AGENTS.md'));
    const result = spawnSync(process.execPath, [...cli, 'snapshot', 'capture', '--spec', specFile, '--id', 'complete', '--data-dir', data, '--completion', 'true'], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    const fp = /Fingerprint: ([a-f0-9]{64})/.exec(result.stdout)![1]!;
    const sha = /Snapshot SHA256: ([a-f0-9]{64})/.exec(result.stdout)![1]!;
    const verify = (hash: string) => spawnSync(process.execPath, [...cli, 'snapshot', 'verify', '--id', 'complete', '--data-dir', data, '--expect-fingerprint', fp, '--expect-sha256', hash], { encoding: 'utf8' });
    expect(verify(sha).status).toBe(0); expect(verify('bad').status).toBe(1);
    expect(spawnSync(process.execPath, [...cli, 'snapshot', 'capture', '--spec', specFile, '--id', 'invalid', '--data-dir', data, '--completion', 'yes'], { encoding: 'utf8' }).status).toBe(1);
  });
  it('records only listed settings, rejects outfile and secret-like settings keys', () => {
    capture(); const snapshot = loadSnapshot(data, 'baseline'); expect(Object.keys(snapshot.settings)).toEqual(['extension.object', 'github.copilot.chat.otel.enabled', 'missing.value']);
    writeSpec({ settings: { path: 'settings.json', keys: ['telemetry.outfile'] } });
    expect(() => capture('bad-outfile')).toThrow(/outfile/i);
    writeSpec({ settings: { path: 'settings.json', keys: ['github.token'] } });
    expect(() => capture('bad-secret-key')).toThrow(/Disallowed/);
  });
});