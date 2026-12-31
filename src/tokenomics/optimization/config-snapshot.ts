import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { assertSnapshotName } from '../execution-store.js';
import { createJson, object, parseJson, string, stringArray } from './json-store.js';

type Role = 'orchestrator' | 'product' | 'tooling';
interface RootSpec { name: string; role: Role; path: string; files: string[] }
interface SnapshotRoot { name: string; role: Role; pathSha256?: string; files: string[] }
interface SnapshotEntry { root: string; role: Role; path: string; sha256: string; bytes: number }
interface Repository { name: string; commit: string; dirty: boolean }
export interface ConfigSnapshot {
  schemaVersion: 1; snapshotId: string; capturedAt: string; fingerprint: string;
  roots: SnapshotRoot[]; entries: SnapshotEntry[]; settings: Record<string, unknown>;
  declared: Record<string, string>; repositories: Repository[];
  environment: { node: string; git: string; platform: string };
}
export interface SnapshotProblem { path: string; problem: string }
export interface SnapshotVerification { ok: boolean; fingerprint: string; problems: SnapshotProblem[] }
export interface SnapshotExpectations { fingerprint?: string; sha256?: string }
export interface SnapshotCaptureOptions { completion?: boolean }
export interface SnapshotDiff { root: string; role: string; path: string; change: 'added' | 'removed' | 'changed' }
export interface SnapshotDiffOptions { ignoreRootPaths?: boolean }
const SECRET_KEY = /token|secret|password|api.?key|authorization|email/i;
const DENIED_SEGMENTS = new Set(['.git', 'node_modules', 'workflow-state']);
const DENIED_EXTENSIONS = /\.(?:log|jsonl|pem|key|pfx)$/i;
function ordinal(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
function sorted<T>(value: Record<string, T>): Record<string, T> { return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]!])) as Record<string, T>; }
function pathExists(path: string): boolean { try { lstatSync(path); return true; } catch (error: unknown) { if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return false; throw error; } }
function digest(bytes: Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
function fingerprint(roots: readonly SnapshotRoot[], entries: readonly SnapshotEntry[], settings: Record<string, unknown>, declared: Record<string, string>): string {
  const stable = [...entries].map(({ root, role, path, sha256 }) => ({ root, role, path, sha256 })).sort((a, b) => ordinal(a.root, b.root) || ordinal(a.path, b.path));
  return createHash('sha256').update(canonical({ roots: roots.map(({ name, role, files }) => ({ name, role, files: [...files].sort(ordinal) })).sort((a, b) => ordinal(a.name, b.name)), entries: stable, settings: sorted(settings), declared: sorted(declared) })).digest('hex');
}
function exactObject(value: unknown, label: string, keys: string[]): Record<string, unknown> {
  const result = object(value, label, keys);
  for (const key of Object.keys(result)) if (!keys.includes(key)) throw new Error(`Unexpected ${label}.${key}.`);
  return result;
}
function containsSecret(text: string): boolean {
  if (/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/i.test(text)
    || /\bgh[pousrf]_[A-Za-z0-9_]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/i.test(text)
    || /\bAKIA[0-9A-Z]{16}\b/.test(text)
    || /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/i.test(text)
    || /\bATATT[A-Za-z0-9_-]{16,}\b/i.test(text)) return true;
  const assignments = /(?:^|[\s{,;])["']?(?:[A-Za-z_][\w.-]*?(?:token|password|api[_-]?key)|token|password|api[_-]?key)["']?\s*[:=]\s*(?:["']([^"'\r\n]*)["']|([^\s,;}]+))/gim;
  for (const match of text.matchAll(assignments)) {
    const value = match[1] ?? match[2] ?? '';
    if (!value || /^(?:<[^>]*>|\$\{|\[REDACTED\]|process\.env\.)/i.test(value)) continue;
    if (match[1] !== undefined && value.length >= 16 && !/\s/.test(value)) return true;
    if (match[2] !== undefined && /^[A-Za-z0-9_!@#%+~-]{8,}$/.test(value) && /\d/.test(value) && /[A-Za-z]/.test(value)) return true;
  }
  return false;
}
function containsSensitiveValue(value: unknown): boolean {
  if (typeof value === 'string') return containsSecret(value) || /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(value);
  if (Array.isArray(value)) return value.some(containsSensitiveValue);
  if (typeof value === 'object' && value !== null) return Object.entries(value).some(([key, item]) => (typeof item === 'string' && containsSecret(`${key}: ${JSON.stringify(item)}`)) || containsSensitiveValue(item));
  return false;
}
function safeKey(key: string, context: string): void {
  if (SECRET_KEY.test(key) || /outfile$/i.test(key)) throw new Error(`Disallowed ${context} key ${key}.`);
}
function denied(path: string): boolean {
  const parts = path.replace(/\\/g, '/').toLowerCase().split('/'); const name = parts[parts.length - 1] ?? '';
  return parts.some((part) => DENIED_SEGMENTS.has(part) || part === '.env' || part.startsWith('.env.') && part !== '.env.example') || name === 'settings.json' || DENIED_EXTENSIONS.test(name);
}
function allowPattern(value: string): string {
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value) || value.includes('\\') || value.split('/').some((part) => part === '..' || part === '.' || part === '')) throw new Error(`Unsafe allow-list path ${value}.`);
  const wildcardPrefix = value.endsWith('/**') ? value.slice(0, -3) : value;
  if (/[?*\[\]]/.test(wildcardPrefix) || value.endsWith('/**') && wildcardPrefix.includes('*')) throw new Error(`Only directory /** allow-list entries are supported: ${value}.`);
  const base = value.endsWith('/**') ? value.slice(0, -3) : value;
  if (!base || denied(base)) throw new Error(`Denied allow-list path ${value}.`);
  return value;
}
function specValue(value: unknown): { roots: RootSpec[]; settings: null | { path: string; keys: string[] }; declared: Record<string, string> } {
  const input = exactObject(value, 'spec', ['roots', 'settings', 'declared']);
  if (!Array.isArray(input.roots) || input.roots.length === 0) throw new Error('spec.roots must be a non-empty array.');
  const names = new Set<string>();
  const roots = input.roots.map((item, index): RootSpec => {
    const row = exactObject(item, `spec.roots[${index}]`, ['name', 'role', 'path', 'files']);
    const name = string(row.name, 'root.name'); const role = string(row.role, 'root.role');
    if (!['orchestrator', 'product', 'tooling'].includes(role)) throw new Error(`Invalid role for root ${name}.`);
    assertSnapshotName(name);
    if (names.has(name)) throw new Error(`Duplicate root name ${name}.`); names.add(name);
    if (!Array.isArray(row.files)) throw new Error(`root ${name}.files must be an array.`);
    const files = row.files.map((item) => allowPattern(string(item, `root ${name}.files`)));
    if (new Set(files).size !== files.length) throw new Error(`Duplicate allow-list entry for ${name}.`);
    return { name, role: role as Role, path: string(row.path, `root ${name}.path`), files };
  });
  let settings: null | { path: string; keys: string[] } = null;
  if (input.settings !== null) {
    const row = exactObject(input.settings, 'spec.settings', ['path', 'keys']);
    if (!Array.isArray(row.keys)) throw new Error('settings.keys must be an array.');
    const keys = row.keys.map((item) => { const key = string(item, 'settings key'); safeKey(key, 'settings'); return key; });
    if (new Set(keys).size !== keys.length) throw new Error('Duplicate settings key.');
    settings = { path: string(row.path, 'settings.path'), keys };
  }
  if (typeof input.declared !== 'object' || input.declared === null || Array.isArray(input.declared)) throw new Error('spec.declared must be an object.');
  const declared: Record<string, string> = {};
  for (const [key, item] of Object.entries(input.declared)) {
    safeKey(key, 'declared'); if (typeof item !== 'string') throw new Error(`declared.${key} must be a string.`);
    if (containsSensitiveValue(item)) throw new Error(`Secret-like content found in declared key ${key}.`); declared[key] = item;
  }
  return { roots, settings, declared };
}
function assertSafePath(root: string, path: string): void {
  const base = resolve(root); const target = resolve(path); const rel = relative(base, target);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('Path escapes its declared root.');
  const realBase = realpathSync(base); const realTarget = realpathSync(target); const realRel = relative(realBase, realTarget);
  if (realRel === '..' || realRel.startsWith(`..${sep}`) || isAbsolute(realRel)) throw new Error('Path escapes its declared root.');
  if (denied(realTarget.split(sep).join('/'))) throw new Error('Denied resolved path.');
  let current = base;
  for (const part of rel.split(sep).filter(Boolean)) { current = join(current, part); noLink(current, part); }
}
function noLink(path: string, label: string): void {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !stat.isDirectory() && !stat.isFile()) throw new Error(`Symlink or unsupported filesystem entry: ${label}.`);
}
function walk(root: string, directory: string, output: string[]): void {
  for (const name of readdirSync(directory).sort(ordinal)) {
    const absolute = join(directory, name); noLink(absolute, name);
    const path = relative(root, absolute).split(sep).join('/');
    if (denied(path)) throw new Error(`Denied file encountered in selected directory: ${path}.`);
    assertSafePath(root, absolute);
    if (lstatSync(absolute).isDirectory()) walk(root, absolute, output); else output.push(path);
  }
}
function expand(root: string, allow: string[], rootName: string, tolerateMissing = false): string[] {
  const found: string[] = [];
  for (const entry of allow) {
    const prefix = entry.endsWith('/**') ? entry.slice(0, -3) : null;
    const path = resolve(root, prefix ?? entry);
    if (tolerateMissing && !pathExists(path)) {
      let ancestor = dirname(path);
      while (!pathExists(ancestor) && ancestor !== root) ancestor = dirname(ancestor);
      noLink(ancestor, rootName); assertSafePath(root, ancestor); continue;
    }
    noLink(path, `${rootName}/${entry}`); assertSafePath(root, path);
    let matches: string[];
    if (prefix !== null) { if (!lstatSync(path).isDirectory()) throw new Error(`Allow-list path is not a directory: ${rootName}/${entry}.`); matches = []; walk(root, path, matches); }
    else { if (!lstatSync(path).isFile()) throw new Error(`Allow-list path is not a file: ${rootName}/${entry}.`); matches = [entry]; }
    if (!matches.length && !tolerateMissing) throw new Error(`Allow-list entry matched nothing: ${rootName}/${entry}.`);
    for (const match of matches) { if (denied(match)) throw new Error(`Denied file: ${rootName}/${match}.`); if (!found.includes(match)) found.push(match); }
  }
  return found.sort(ordinal);
}
function fileBytes(path: string, name: string): Buffer {
  const bytes = readFileSync(path); if (containsSecret(bytes.toString('utf8'))) throw new Error(`Secret-like content found in ${name}.`); return bytes;
}
function jsonc(text: string): string {
  let result = ''; let quoted = false; let escaped = false; let line = false; let block = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!; const next = text[i + 1];
    if (line) { if (c === '\n' || c === '\r') { line = false; result += c; } else result += ' '; continue; }
    if (block) { if (c === '*' && next === '/') { result += '  '; i++; block = false; } else result += c === '\n' || c === '\r' ? c : ' '; continue; }
    if (quoted) { result += c; if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') quoted = false; continue; }
    if (c === '"') { quoted = true; result += c; continue; }
    if (c === '/' && next === '/') { result += '  '; i++; line = true; continue; }
    if (c === '/' && next === '*') { result += '  '; i++; block = true; continue; }
    result += c;
  }
  if (block) throw new Error('Unterminated JSONC block comment.');
  return result.replace(/,\s*([}\]])/g, '$1');
}
function settingsValues(path: string, keys: string[]): Record<string, unknown> {
  const text = readFileSync(path, 'utf8');
  let value: unknown;
  try { value = parseJson(jsonc(text), basename(path)); } catch { throw new Error(`Invalid settings JSONC in ${basename(path)}.`); }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`Settings file ${basename(path)} must contain an object.`);
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    let current: unknown;
    if (Object.hasOwn(value, key)) current = (value as Record<string, unknown>)[key];
    else {
      current = value;
      for (const part of key.split('.')) {
        if (typeof current !== 'object' || current === null || Array.isArray(current) || !Object.hasOwn(current, part)) { current = '(absent)'; break; }
        current = (current as Record<string, unknown>)[part];
      }
    }
    if (containsSensitiveValue(current)) throw new Error(`Secret-like content found in settings key ${key}.`);
    result[key] = current !== null && typeof current === 'object' ? canonical(current) : current;
  }
  return sorted(result);
}
function git(root: string, args: string[]): string { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function validateSnapshot(value: unknown): ConfigSnapshot {
  const row = exactObject(value, 'snapshot', ['schemaVersion', 'snapshotId', 'capturedAt', 'fingerprint', 'roots', 'entries', 'settings', 'declared', 'repositories', 'environment']);
  if (row.schemaVersion !== 1) throw new Error('Unsupported snapshot schemaVersion.');
  const id = string(row.snapshotId, 'snapshot.snapshotId'); assertSnapshotName(id);
  const capturedAt = string(row.capturedAt, 'snapshot.capturedAt'); const savedFingerprint = string(row.fingerprint, 'snapshot.fingerprint');
  if (!Array.isArray(row.roots) || !Array.isArray(row.entries) || !Array.isArray(row.repositories)) throw new Error('Invalid snapshot arrays.');
  const roots = row.roots.map((item): SnapshotRoot => {
    const r = object(item, 'snapshot root', ['name', 'role', 'files'], ['pathSha256']);
    const name = string(r.name, 'root.name'); assertSnapshotName(name); const role = string(r.role, 'root.role');
    if (!['orchestrator', 'product', 'tooling'].includes(role)) throw new Error('Invalid root role.');
    stringArray(r.files, 'root.files');
    if (r.pathSha256 !== undefined && (typeof r.pathSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(r.pathSha256))) throw new Error('Invalid root path digest.');
    return { name, role: role as Role, ...(typeof r.pathSha256 === 'string' ? { pathSha256: r.pathSha256 } : {}), files: (r.files as string[]).map(allowPattern) };
  });
  if (new Set(roots.map((root) => root.name)).size !== roots.length) throw new Error('Duplicate snapshot root name.');
  const entries = row.entries.map((item): SnapshotEntry => { const e = exactObject(item, 'snapshot entry', ['root', 'role', 'path', 'sha256', 'bytes']); const path = allowPattern(string(e.path, 'entry.path')); if (path.includes('*') || path.includes('?') || path.includes('[') || path.includes(']')) throw new Error('Snapshot entry path must be exact.'); if (!/^[a-f0-9]{64}$/.test(string(e.sha256, 'entry.sha256')) || !Number.isSafeInteger(e.bytes) || (e.bytes as number) < 0) throw new Error('Invalid snapshot entry hash/size.'); return { root: string(e.root, 'entry.root'), role: string(e.role, 'entry.role') as Role, path, sha256: e.sha256 as string, bytes: e.bytes as number }; });
  const rootByName = new Map(roots.map((root) => [root.name, root]));
  const uniqueEntries = new Set<string>();
  for (const entry of entries) { const root = rootByName.get(entry.root); if (!root || root.role !== entry.role || !['orchestrator', 'product', 'tooling'].includes(entry.role)) throw new Error('Snapshot entry references an unknown root or role.'); if (!root.files.some((pattern) => pattern.endsWith('/**') ? entry.path.startsWith(pattern.slice(0, -3) + '/') : pattern === entry.path)) throw new Error('Snapshot entry is outside its root allow-list.'); const key = `${entry.root}\0${entry.path}`; if (uniqueEntries.has(key)) throw new Error('Duplicate snapshot entry.'); uniqueEntries.add(key); }
  if (typeof row.settings !== 'object' || row.settings === null || Array.isArray(row.settings)) throw new Error('snapshot.settings must be an object.');
  if (typeof row.declared !== 'object' || row.declared === null || Array.isArray(row.declared)) throw new Error('snapshot.declared must be an object.');
  const settings = row.settings as Record<string, unknown>;
  for (const [key, val] of Object.entries(settings)) { safeKey(key, 'settings'); if (val !== null && typeof val !== 'string' && typeof val !== 'boolean' && typeof val !== 'number') throw new Error('Invalid settings snapshot value.'); if (typeof val === 'string' && containsSensitiveValue(val)) throw new Error('Secret-like settings snapshot value.'); }
  const declared = row.declared as Record<string, string>; for (const [key, val] of Object.entries(declared)) { safeKey(key, 'declared'); if (typeof val !== 'string' || containsSensitiveValue(val)) throw new Error('Invalid declared snapshot value.'); }
  const repositories = row.repositories.map((item): Repository => { const r = exactObject(item, 'repository', ['name', 'commit', 'dirty']); if (typeof r.dirty !== 'boolean') throw new Error('repository.dirty must be boolean.'); return { name: string(r.name, 'repository.name'), commit: string(r.commit, 'repository.commit'), dirty: r.dirty }; });
  const repositoryNames = repositories.map((repo) => repo.name);
  if (repositoryNames.length !== roots.length || new Set(repositoryNames).size !== repositoryNames.length || roots.some((root) => !repositoryNames.includes(root.name))) throw new Error('Snapshot repository list does not match roots.');
  const env = exactObject(row.environment, 'snapshot.environment', ['node', 'git', 'platform']);
  const snapshot: ConfigSnapshot = { schemaVersion: 1, snapshotId: id, capturedAt, fingerprint: savedFingerprint, roots, entries, settings: row.settings as Record<string, unknown>, declared, repositories, environment: { node: string(env.node, 'environment.node'), git: string(env.git, 'environment.git'), platform: string(env.platform, 'environment.platform') } };
  if (fingerprint(roots, entries, snapshot.settings, declared) !== savedFingerprint) throw new Error('Snapshot fingerprint does not match its manifest.');
  return snapshot;
}
export function captureSnapshot(specFile: string, dataDir: string, id: string, options: SnapshotCaptureOptions = {}): ConfigSnapshot {
  assertSnapshotName(id); const specPath = resolve(specFile);
  const spec = specValue(parseJson(readFileSync(specPath, 'utf8').replace(/^\uFEFF/, ''), specPath));
  const base = join(resolve(dataDir), 'snapshots'); const final = join(base, id);
  if (pathExists(final)) throw new Error(`Snapshot "${id}" already exists and is immutable.`);
  const roots = spec.roots.map((root) => ({ ...root, path: resolve(dirname(specPath), root.path) }));
  const retained: { root: RootSpec; path: string; bytes: Buffer }[] = []; const snapshotRoots: SnapshotRoot[] = []; const repositories: Repository[] = [];
  for (const root of roots) {
    noLink(root.path, root.name); if (!lstatSync(root.path).isDirectory()) throw new Error(`Root ${root.name} is not a directory.`);
    const files = expand(root.path, root.files, root.name, options.completion === true && root.role === 'product');
    snapshotRoots.push({ name: root.name, role: root.role, pathSha256: digest(Buffer.from(resolve(root.path).toLowerCase())), files: [...root.files].sort(ordinal) });
    for (const path of files) { const absolute = resolve(root.path, path); noLink(absolute, `${root.name}/${path}`); assertSafePath(root.path, absolute); if (denied(path)) throw new Error(`Denied file: ${root.name}/${path}.`); retained.push({ root, path, bytes: fileBytes(absolute, `${root.name}/${path}`) }); }
    try { repositories.push({ name: root.name, commit: git(root.path, ['rev-parse', 'HEAD']), dirty: git(root.path, ['status', '--porcelain']).length > 0 }); }
    catch { throw new Error(`Root ${root.name} is not a readable git repository.`); }
  }
  const settings = spec.settings ? settingsValues(resolve(dirname(specPath), spec.settings.path), spec.settings.keys) : {};
  const entries = retained.map(({ root, path, bytes }) => ({ root: root.name, role: root.role, path, sha256: digest(bytes), bytes: bytes.length })).sort((a, b) => ordinal(a.root, b.root) || ordinal(a.path, b.path));
  const snapshot: ConfigSnapshot = { schemaVersion: 1, snapshotId: id, capturedAt: new Date().toISOString(), fingerprint: fingerprint(snapshotRoots, entries, settings, spec.declared), roots: snapshotRoots.sort((a, b) => ordinal(a.name, b.name)), entries, settings, declared: sorted(spec.declared), repositories: repositories.sort((a, b) => ordinal(a.name, b.name)), environment: { node: process.version, git: git(roots[0]!.path, ['--version']), platform: process.platform } };
  // All source scanning finishes before reserving the ID; the manifest is the final published file.
  mkdirSync(base, { recursive: true });
  try { mkdirSync(final); } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') throw new Error(`Snapshot "${id}" already exists and is immutable.`);
    throw error;
  }
  try {
    for (const item of retained) { const target = join(final, 'files', item.root.name, ...item.path.split('/')); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, item.bytes, { flag: 'wx' }); }
    createJson(join(final, 'snapshot.json'), snapshot);
  } catch (error: unknown) { rmSync(final, { recursive: true, force: true }); throw error; }
  return snapshot;
}
export function loadSnapshot(dataDir: string, id: string): ConfigSnapshot {
  assertSnapshotName(id); const directory = join(dataDir, 'snapshots', id); const path = join(directory, 'snapshot.json');
  noLink(join(dataDir, 'snapshots'), 'snapshots'); noLink(directory, id); noLink(path, 'snapshot.json');
  const snapshot = validateSnapshot(parseJson(readFileSync(path, 'utf8'), path));
  if (snapshot.snapshotId !== id) throw new Error('Snapshot ID does not match its directory.'); return snapshot;
}
export function verifySnapshot(dataDir: string, id: string, liveRootsOrExpected?: Record<string, string> | SnapshotExpectations, expected?: SnapshotExpectations): SnapshotVerification {
  const isExpected = expected === undefined && liveRootsOrExpected !== undefined && ('fingerprint' in liveRootsOrExpected || 'sha256' in liveRootsOrExpected);
  const liveRoots = isExpected ? undefined : liveRootsOrExpected as Record<string, string> | undefined;
  const expectations = isExpected ? liveRootsOrExpected as SnapshotExpectations : expected;
  const snapshot = loadSnapshot(dataDir, id); const problems: SnapshotProblem[] = [];
  if (expectations?.fingerprint !== undefined && expectations.fingerprint !== snapshot.fingerprint) problems.push({ path: 'snapshot.json', problem: 'fingerprint mismatch' });
  if (expectations?.sha256 !== undefined && expectations.sha256 !== digest(readFileSync(join(dataDir, 'snapshots', id, 'snapshot.json')))) problems.push({ path: 'snapshot.json', problem: 'sha256 mismatch' }); const directory = join(dataDir, 'snapshots', id); const copied = new Set<string>();
  for (const entry of snapshot.entries) {
    const rel = join('files', entry.root, ...entry.path.split('/')); copied.add(join(entry.root, ...entry.path.split('/')).split(sep).join('/')); const path = join(directory, rel);
    try { noLink(path, rel); const bytes = readFileSync(path); if (bytes.length !== entry.bytes || digest(bytes) !== entry.sha256) problems.push({ path: `${entry.root}/${entry.path}`, problem: 'modified' }); }
    catch { problems.push({ path: `${entry.root}/${entry.path}`, problem: 'missing' }); }
    if (liveRoots && Object.hasOwn(liveRoots, entry.root)) {
      const root = resolve(liveRoots[entry.root]!); const live = resolve(root, entry.path);
      try { noLink(root, entry.root); noLink(live, `${entry.root}/${entry.path}`); assertSafePath(root, live); const bytes = readFileSync(live); if (digest(bytes) !== entry.sha256 || bytes.length !== entry.bytes) problems.push({ path: `${entry.root}/${entry.path}`, problem: 'changed' }); }
      catch { problems.push({ path: `${entry.root}/${entry.path}`, problem: 'removed' }); }
    }
  }
  const files = join(directory, 'files');
  if (existsSync(files)) { const actual: string[] = []; walk(files, files, actual); for (const rel of actual) { const key = rel.split(sep).join('/'); if (!copied.has(key)) problems.push({ path: key, problem: 'extra' }); } }
  if (liveRoots) {
    for (const name of Object.keys(liveRoots)) if (!snapshot.roots.some((root) => root.name === name)) problems.push({ path: name, problem: 'unknown root' });
  }
  if (liveRoots) for (const root of snapshot.roots) {
    const liveRoot = liveRoots[root.name]; if (!liveRoot) continue;
    if (root.pathSha256 && root.pathSha256 !== digest(Buffer.from(resolve(liveRoot).toLowerCase()))) problems.push({ path: root.name, problem: 'root path changed' });
    try { const actual = new Set(expand(resolve(liveRoot), root.files, root.name)); const expected = new Set(snapshot.entries.filter((entry) => entry.root === root.name).map((entry) => entry.path)); for (const path of actual) if (!expected.has(path)) problems.push({ path: `${root.name}/${path}`, problem: 'added' }); for (const path of expected) if (!actual.has(path)) problems.push({ path: `${root.name}/${path}`, problem: 'removed' }); }
    catch { problems.push({ path: root.name, problem: 'unreadable root' }); }
  }
  return { ok: problems.length === 0, fingerprint: snapshot.fingerprint, problems };
}
export function diffSnapshots(a: ConfigSnapshot, b: ConfigSnapshot, options: SnapshotDiffOptions = {}): SnapshotDiff[] {
  const left = validateSnapshot(a); const right = validateSnapshot(b); const result: SnapshotDiff[] = [];
  const rootsA = new Map(left.roots.map((root) => [root.name, root])); const rootsB = new Map(right.roots.map((root) => [root.name, root]));
  for (const name of new Set([...rootsA.keys(), ...rootsB.keys()])) {
    const old = rootsA.get(name); const current = rootsB.get(name);
    if (!old) { result.push({ root: name, role: 'snapshot-root', path: '@root', change: 'added' }); continue; }
    if (!current) { result.push({ root: name, role: 'snapshot-root', path: '@root', change: 'removed' }); continue; }
    if (old.role !== current.role) result.push({ root: name, role: 'snapshot-root', path: '@role', change: 'changed' });
    if (!options.ignoreRootPaths && old.pathSha256 !== current.pathSha256) result.push({ root: name, role: 'snapshot-root', path: '@path', change: 'changed' });
    const oldFiles = new Set(old.files); const currentFiles = new Set(current.files);
    for (const pattern of new Set([...oldFiles, ...currentFiles])) {
      if (!oldFiles.has(pattern)) result.push({ root: name, role: 'snapshot-root', path: `@files/${pattern}`, change: 'added' });
      else if (!currentFiles.has(pattern)) result.push({ root: name, role: 'snapshot-root', path: `@files/${pattern}`, change: 'removed' });
    }
  }
  const mapA = new Map(left.entries.map((entry) => [`${entry.root}\0${entry.path}`, entry])); const mapB = new Map(right.entries.map((entry) => [`${entry.root}\0${entry.path}`, entry]));
  for (const key of new Set([...mapA.keys(), ...mapB.keys()])) {
    const old = mapA.get(key); const current = mapB.get(key); const item = current ?? old!;
    if (!old) result.push({ root: item.root, role: item.role, path: item.path, change: 'added' }); else if (!current) result.push({ root: item.root, role: item.role, path: item.path, change: 'removed' }); else if (old.sha256 !== current.sha256 || old.role !== current.role) result.push({ root: item.root, role: item.role, path: item.path, change: 'changed' });
  }
  for (const key of new Set([...Object.keys(left.settings), ...Object.keys(right.settings)])) if (canonical(left.settings[key]) !== canonical(right.settings[key])) result.push({ root: 'settings', role: 'settings', path: key, change: !Object.hasOwn(left.settings, key) ? 'added' : !Object.hasOwn(right.settings, key) ? 'removed' : 'changed' });
  for (const key of new Set([...Object.keys(left.declared), ...Object.keys(right.declared)])) if (left.declared[key] !== right.declared[key]) result.push({ root: 'declared', role: 'declared', path: key, change: !Object.hasOwn(left.declared, key) ? 'added' : !Object.hasOwn(right.declared, key) ? 'removed' : 'changed' });
  return result.sort((x, y) => ordinal(x.root, y.root) || ordinal(x.path, y.path));
}