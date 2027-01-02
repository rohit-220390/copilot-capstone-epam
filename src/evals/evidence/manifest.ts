import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import type { EvidenceKind, ManifestEntry, ManifestEntryStatus, SubjectRootRole } from '../model.js';
import { canonicalDigest, sha256Hex } from '../util/canonical.js';
import type { EvidenceRoot } from './roots.js';

export interface EvidenceRequest {
  root: SubjectRootRole;
  /** Root-relative path (either separator). */
  path: string;
  kind: EvidenceKind;
}

export interface InputFileRequest {
  filePath: string;
  kind: 'evidence-input' | 'jira-snapshot';
}

export class ForbiddenEvidenceError extends Error {
  constructor(reason: string) {
    super(`Refusing to read a ${reason} as evidence.`);
    this.name = 'ForbiddenEvidenceError';
  }
}

/** Fixed orchestrator artifacts; every other `docs/*.md` file is collected as `docs-markdown`. */
export const ORCHESTRATOR_ARTIFACTS: readonly { path: string; kind: EvidenceKind }[] = [
  { path: 'docs/requirements.md', kind: 'requirements' },
  { path: 'docs/architecture.md', kind: 'architecture' },
  { path: 'docs/design-review.md', kind: 'design-review' },
  { path: 'docs/impl-plan.md', kind: 'impl-plan' },
  { path: 'docs/documentation-map.md', kind: 'documentation-map' },
  { path: 'docs/test-traceability.md', kind: 'test-traceability' },
  { path: 'docs/changelog.md', kind: 'changelog' },
];

const DECLARED_KINDS: ReadonlySet<EvidenceKind> = new Set(['evidence-input', 'jira-snapshot']);
const FORBIDDEN_SEGMENTS: ReadonlySet<string> = new Set(['.git', 'node_modules', 'workflow-state']);

/** Returns why a path must never be read, or null. Applies to root-relative and absolute paths alike. */
export function forbiddenReason(path: string): string | null {
  const segments = path.replaceAll('\\', '/').split('/').filter((segment) => segment.length > 0).map((segment) => segment.toLowerCase());
  const name = segments[segments.length - 1] ?? '';
  if (/^\.env(\..*)?$/.test(name)) return 'environment file';
  if (name === 'credentials.json') return 'credential file';
  if (name === 'audit.log') return 'audit log';
  if (name.endsWith('.jsonl')) return 'telemetry or execution log';
  if (segments.some((segment) => FORBIDDEN_SEGMENTS.has(segment))) return 'protected directory';
  for (let i = 0; i + 2 < segments.length; i++) {
    if (segments[i] === 'tokenomics' && segments[i + 1] === 'data' && segments[i + 2] === 'telemetry') return 'telemetry file';
  }
  return null;
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel.length > 0 && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel);
}

/** Normalizes a root-relative path to POSIX form; returns null when it is absolute or escapes its root. */
export function normalizeRelativePath(path: string): string | null {
  const unified = path.replaceAll('\\', '/');
  if (unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) return null;
  const normalized = posix.normalize(unified).replace(/^\.\//, '');
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../')) return null;
  return normalized;
}

interface ReadOutcome {
  status: ManifestEntryStatus;
  bytes: Buffer | null;
}

/** Confines the path to the root (symlinks and junctions included), refuses protected files, and reads once. */
function readConfined(rootPath: string, relativePath: string | null): ReadOutcome {
  if (relativePath === null) return { status: 'outside-root', bytes: null };
  if (forbiddenReason(relativePath)) return { status: 'forbidden', bytes: null };
  const candidate = resolve(rootPath, relativePath);
  if (!isInside(rootPath, candidate)) return { status: 'outside-root', bytes: null };
  try {
    lstatSync(candidate);
  } catch {
    return { status: 'missing', bytes: null };
  }
  let realPath: string;
  try {
    realPath = realpathSync.native(candidate);
  } catch {
    return { status: 'missing', bytes: null };
  }
  if (!isInside(rootPath, realPath)) return { status: 'outside-root', bytes: null };
  if (forbiddenReason(relative(rootPath, realPath))) return { status: 'forbidden', bytes: null };
  try {
    if (!statSync(realPath).isFile()) return { status: 'unreadable', bytes: null };
    return { status: 'present', bytes: readFileSync(realPath) };
  } catch {
    return { status: 'unreadable', bytes: null };
  }
}

interface CollectedRecord {
  entry: ManifestEntry;
  bytes: Buffer | null;
}

/** Evidence read exactly once; parsers must consume these bytes rather than re-reading files. */
export class EvidenceCollection {
  private readonly records: Map<string, CollectedRecord>;

  constructor(records: readonly CollectedRecord[]) {
    this.records = new Map(records.map((record) => [record.entry.id, record]));
  }

  get entries(): ManifestEntry[] {
    return [...this.records.values()].map((record) => ({ ...record.entry })).sort((a, b) => a.id.localeCompare(b.id));
  }

  entry(id: string): ManifestEntry | undefined {
    const record = this.records.get(id);
    return record ? { ...record.entry } : undefined;
  }

  bytes(id: string): Buffer | undefined {
    return this.records.get(id)?.bytes ?? undefined;
  }

  text(id: string): string | undefined {
    const bytes = this.bytes(id);
    return bytes === undefined ? undefined : bytes.toString('utf-8').replace(/^\uFEFF/, '');
  }

  markParseFailed(id: string): void {
    const record = this.records.get(id);
    if (!record || record.entry.status !== 'present') throw new Error(`Cannot mark evidence ${id} as parse-failed.`);
    record.entry.status = 'parse-failed';
  }

  digest(): string {
    return computeManifestDigest(this.entries);
  }

  /** Adds newly referenced files; entries already collected are never re-read or replaced. */
  extend(roots: readonly EvidenceRoot[], requests: readonly EvidenceRequest[]): void {
    for (const request of requests) {
      if (!this.records.has(requestId(request))) {
        const record = readRequest(roots, request);
        this.records.set(record.entry.id, record);
      }
    }
  }
}

export function computeManifestDigest(entries: readonly ManifestEntry[]): string {
  return canonicalDigest([...entries].sort((a, b) => a.id.localeCompare(b.id)));
}

function manifestEntry(id: string, root: ManifestEntry['root'], path: string, kind: EvidenceKind, outcome: ReadOutcome): CollectedRecord {
  return {
    entry: {
      id,
      root,
      path,
      kind,
      basis: DECLARED_KINDS.has(kind) ? 'declared' : 'observed',
      status: outcome.status,
      sha256: outcome.bytes ? sha256Hex(outcome.bytes) : null,
      bytes: outcome.bytes ? outcome.bytes.length : null,
    },
    bytes: outcome.bytes,
  };
}

/** Escaping relative paths are kept for traceability; absolute paths are never persisted, only a digest label. */
function displayForRejectedPath(path: string): string {
  const unified = path.replaceAll('\\', '/');
  if (unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) return `[absolute-path:${sha256Hex(unified).slice(0, 12)}]`;
  return posix.normalize(unified);
}

/** The fixed orchestrator artifacts plus every other Markdown file directly under `docs/`. */
export function orchestratorRequests(root: EvidenceRoot): EvidenceRequest[] {
  const requests: EvidenceRequest[] = ORCHESTRATOR_ARTIFACTS.map((artifact) => ({ root: 'orchestrator', ...artifact }));
  const fixed = new Set(ORCHESTRATOR_ARTIFACTS.map((artifact) => artifact.path));
  const docs = join(root.realPath, 'docs');
  if (existsSync(docs) && statSync(docs).isDirectory()) {
    for (const entry of readdirSync(docs, { withFileTypes: true })) {
      const path = `docs/${entry.name}`;
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.md') && !fixed.has(path)) {
        requests.push({ root: 'orchestrator', path, kind: 'docs-markdown' });
      }
    }
  }
  return requests.sort((a, b) => a.path.localeCompare(b.path));
}

function readInputFile(request: InputFileRequest): CollectedRecord {
  const absolute = resolve(request.filePath);
  const reason = forbiddenReason(absolute);
  if (reason) throw new ForbiddenEvidenceError(reason);
  if (!existsSync(absolute)) throw new Error(`The supplied ${request.kind} file does not exist.`);
  const realPath = realpathSync.native(absolute);
  const realReason = forbiddenReason(realPath);
  if (realReason) throw new ForbiddenEvidenceError(realReason);
  if (!statSync(realPath).isFile()) throw new Error(`The supplied ${request.kind} path is not a file.`);
  const name = basename(realPath);
  return manifestEntry(`input:${name}`, 'input', name, request.kind, { status: 'present', bytes: readFileSync(realPath) });
}

/** Manifest ID for a root request: `${root}:${normalized path}` (absolute paths are replaced by a digest label). */
export function requestId(request: EvidenceRequest): string {
  const relativePath = normalizeRelativePath(request.path);
  return `${request.root}:${relativePath ?? displayForRejectedPath(request.path)}`;
}

function readRequest(roots: readonly EvidenceRoot[], request: EvidenceRequest): CollectedRecord {
  const root = roots.find((candidate) => candidate.role === request.root);
  if (!root) throw new Error(`Evidence requested from the ${request.root} root, which was not supplied.`);
  const relativePath = normalizeRelativePath(request.path);
  const displayPath = relativePath ?? displayForRejectedPath(request.path);
  const id = `${request.root}:${displayPath}`;
  return manifestEntry(id, request.root, displayPath, request.kind, readConfined(root.realPath, relativePath));
}

/**
 * Collects allow-listed evidence. Root files outside their root or in protected locations are recorded but
 * never read; explicitly supplied input files that are forbidden or missing are rejected.
 */
export function collectEvidence(options: {
  roots: readonly EvidenceRoot[];
  requests: readonly EvidenceRequest[];
  inputs?: readonly InputFileRequest[];
}): EvidenceCollection {
  const records = new Map<string, CollectedRecord>();
  for (const request of options.requests) {
    const id = requestId(request);
    if (!records.has(id)) records.set(id, readRequest(options.roots, request));
  }
  for (const input of options.inputs ?? []) {
    const record = readInputFile(input);
    if (records.has(record.entry.id)) throw new Error(`Two supplied input files share the name "${record.entry.path}".`);
    records.set(record.entry.id, record);
  }
  return new EvidenceCollection([...records.values()]);
}
