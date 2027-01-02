import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { EVAL_STATUSES, type EvalIndexEntry, type EvalResult } from './model.js';
import { IntegrityError, assertResultIntegrity, matchesCurrentRuleset, parseStoredResult, serializeResult } from './integrity.js';
import { canonicalJson, sha256Hex } from './util/canonical.js';
import { CreateOnlyCollisionError, createOnlyWrite } from './util/create-only.js';
import { assertSafeId, isSafeId } from './util/safe-id.js';
import { parseStrictJson } from './util/strict-json.js';
import { parseZonedTimestamp } from './util/timestamp.js';

export const DEFAULT_EVALS_DIR = 'evals';
const FORBIDDEN_STORE_SEGMENTS: ReadonlySet<string> = new Set(['tokenomics', '.git', '.github', 'node_modules', 'workflow-state']);
const SHA256 = /^[0-9a-f]{64}$/;
const INDEX_KEYS = [
  'evalRunId', 'generatedAt', 'sourceId', 'evalVersion', 'rulesetSha256', 'subjectDigest', 'manifestDigest', 'inputDigest',
  'resultSha256', 'status', 'deterministicPassRate', 'evaluationCoverage',
];

export class StoreBusyError extends Error {
  constructor(lockPath: string) {
    super(`The Evals index is locked (${lockPath}); another run may be in progress. Remove the lock only if no run is active.`);
    this.name = 'StoreBusyError';
  }
}

export interface PersistOutcome {
  status: 'created' | 'reused';
  evalRunId: string;
  resultSha256: string;
}

export interface VerifiedResult {
  entry: EvalIndexEntry;
  result: EvalResult;
  resultSha256: string;
  rulesetMatchesCurrent: boolean;
}

export interface StoreInspection {
  entries: EvalIndexEntry[];
  /** Result files with no index entry (e.g. a run interrupted before indexing). */
  orphanResults: string[];
  /** Index entries whose result file is missing (incomplete or removed). */
  missingResults: string[];
}

export function indexEntryFor(result: EvalResult, resultSha256: string): EvalIndexEntry {
  const overall = result.summaries.overall;
  return {
    evalRunId: result.evalRunId,
    generatedAt: result.generatedAt,
    sourceId: result.requirement.sourceId,
    evalVersion: result.tool.evalVersion,
    rulesetSha256: result.tool.rulesetSha256,
    subjectDigest: result.subject.subjectDigest,
    manifestDigest: result.evidenceManifest.manifestDigest,
    inputDigest: result.inputDigest,
    resultSha256,
    status: overall.status,
    deterministicPassRate: overall.deterministicPassRate.value,
    evaluationCoverage: overall.evaluationCoverage.value,
  };
}

function indexEntryProblems(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ['not an object'];
  const entry = value as Record<string, unknown>;
  const keys = Object.keys(entry);
  const problems = [
    ...keys.filter((key) => !INDEX_KEYS.includes(key)).map((key) => `unexpected field ${key}`),
    ...INDEX_KEYS.filter((key) => !keys.includes(key)).map((key) => `missing field ${key}`),
  ];
  if (problems.length > 0) return problems;
  if (typeof entry.evalRunId !== 'string' || !isSafeId(entry.evalRunId)) problems.push('invalid evalRunId');
  for (const key of ['rulesetSha256', 'subjectDigest', 'manifestDigest', 'inputDigest', 'resultSha256']) {
    if (typeof entry[key] !== 'string' || !SHA256.test(entry[key] as string)) problems.push(`invalid ${key}`);
  }
  if (typeof entry.sourceId !== 'string' || typeof entry.evalVersion !== 'string') problems.push('invalid identity');
  if (entry.status !== null && !(EVAL_STATUSES as readonly unknown[]).includes(entry.status)) problems.push('invalid status');
  for (const key of ['deterministicPassRate', 'evaluationCoverage']) {
    const rate = entry[key];
    if (rate !== null && (typeof rate !== 'number' || rate < 0 || rate > 1)) problems.push(`invalid ${key}`);
  }
  try {
    parseZonedTimestamp(entry.generatedAt, 'generatedAt');
  } catch {
    problems.push('invalid generatedAt');
  }
  return problems;
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

/**
 * Create-only persistence under one Evals directory: `results/<id>.json`, `reports/<id>.html` and an append-only
 * `index.jsonl`. Existing files are never overwritten and corrupted records are reported, never repaired.
 */
export class EvalStore {
  readonly dir: string;
  readonly resultsDir: string;
  readonly reportsDir: string;
  readonly indexPath: string;
  readonly lockPath: string;

  constructor(dir: string = DEFAULT_EVALS_DIR) {
    this.dir = resolve(dir);
    const segments = this.dir.split(/[\\/]/).map((segment) => segment.toLowerCase());
    const forbidden = segments.find((segment) => FORBIDDEN_STORE_SEGMENTS.has(segment));
    if (forbidden) throw new Error(`Refusing to use an Evals directory inside a protected location (${forbidden}).`);
    this.resultsDir = join(this.dir, 'results');
    this.reportsDir = join(this.dir, 'reports');
    this.indexPath = join(this.dir, 'index.jsonl');
    this.lockPath = join(this.dir, 'index.jsonl.lock');
  }

  resultPath(id: string): string {
    return join(this.resultsDir, `${assertSafeId(id, 'evalRunId')}.json`);
  }

  reportPath(id: string): string {
    return join(this.reportsDir, `${assertSafeId(id, 'evalRunId')}.html`);
  }

  /** Links or junctions must not redirect Evals output outside its directory. */
  private assertConfined(): void {
    if (!existsSync(this.dir)) return;
    const root = realpathSync.native(this.dir);
    for (const path of [this.resultsDir, this.reportsDir, this.indexPath, this.lockPath]) {
      if (!existsSync(path)) continue;
      if (lstatSync(path).isSymbolicLink() || !isInside(root, realpathSync.native(path))) {
        throw new Error(`Refusing to use ${relative(this.dir, path)}: it resolves outside the Evals directory.`);
      }
    }
  }

  /** Strictly validated index. An incomplete line, invalid entry or duplicate run ID is an integrity error. */
  readIndex(): EvalIndexEntry[] {
    this.assertConfined();
    if (!existsSync(this.indexPath)) return [];
    const text = readFileSync(this.indexPath, 'utf-8');
    if (text === '') return [];
    if (!text.endsWith('\n')) throw new IntegrityError('index.jsonl', ['the last line is incomplete']);
    const entries: EvalIndexEntry[] = [];
    const seen = new Set<string>();
    text.slice(0, -1).split('\n').forEach((line, index) => {
      let value: unknown;
      try {
        value = parseStrictJson(line, `index.jsonl line ${index + 1}`);
      } catch (error: unknown) {
        throw new IntegrityError('index.jsonl', [error instanceof Error ? error.message : `invalid line ${index + 1}`]);
      }
      const problems = indexEntryProblems(value);
      if (problems.length > 0) throw new IntegrityError('index.jsonl', problems.map((problem) => `line ${index + 1}: ${problem}`));
      const entry = value as EvalIndexEntry;
      if (seen.has(entry.evalRunId)) throw new IntegrityError('index.jsonl', [`line ${index + 1}: duplicate evalRunId ${entry.evalRunId}`]);
      seen.add(entry.evalRunId);
      entries.push(entry);
    });
    return entries;
  }

  /** Verifies a stored result against its index entry and recomputes every derivable digest. */
  verify(id: string, index: readonly EvalIndexEntry[] = this.readIndex()): VerifiedResult {
    const path = this.resultPath(id);
    const entry = index.find((candidate) => candidate.evalRunId === id);
    if (!entry) throw new IntegrityError(id, [existsSync(path) ? 'result file has no index entry (orphan)' : 'unknown evaluation run']);
    if (!existsSync(path)) throw new IntegrityError(id, ['result file is missing (incomplete or removed)']);
    const bytes = readFileSync(path);
    const resultSha256 = sha256Hex(bytes);
    if (resultSha256 !== entry.resultSha256) throw new IntegrityError(id, ['result file hash does not match the index (tampered or corrupted)']);
    const text = bytes.toString('utf-8');
    const result = parseStoredResult(text, id);
    if (result.evalRunId !== id) throw new IntegrityError(id, ['evalRunId does not match the file name']);
    if (canonicalJson(indexEntryFor(result, resultSha256)) !== canonicalJson(entry)) throw new IntegrityError(id, ['index entry does not match the result']);
    assertResultIntegrity(result, id, text);
    return { entry, result, resultSha256, rulesetMatchesCurrent: matchesCurrentRuleset(result) };
  }

  /** The latest verified result with the same identity, or null. A corrupted candidate raises an IntegrityError. */
  findReusable(result: EvalResult, index: readonly EvalIndexEntry[] = this.readIndex()): VerifiedResult | null {
    const candidates = index.filter((entry) =>
      entry.sourceId === result.requirement.sourceId
      && entry.evalVersion === result.tool.evalVersion
      && entry.rulesetSha256 === result.tool.rulesetSha256
      && entry.subjectDigest === result.subject.subjectDigest
      && entry.manifestDigest === result.evidenceManifest.manifestDigest
      && entry.inputDigest === result.inputDigest);
    if (candidates.length === 0) return null;
    const latest = [...candidates].sort((a, b) =>
      parseZonedTimestamp(b.generatedAt, 'generatedAt') - parseZonedTimestamp(a.generatedAt, 'generatedAt') || b.evalRunId.localeCompare(a.evalRunId))[0];
    return this.verify(latest.evalRunId, index);
  }

  private acquireLock(): void {
    mkdirSync(this.dir, { recursive: true });
    this.assertConfined();
    try {
      writeFileSync(this.lockPath, `${process.pid}\n`, { flag: 'wx' });
    } catch (error: unknown) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') throw new StoreBusyError(relative(process.cwd(), this.lockPath));
      throw error;
    }
  }

  private releaseLock(): void {
    try {
      unlinkSync(this.lockPath);
    } catch {
      // Already gone; nothing to release.
    }
  }

  /**
   * Reuses an identical verified result, or writes a new one: result JSON (create-only), optional report
   * (create-only), then one appended index line. The whole sequence runs under the index lock.
   */
  persist(result: EvalResult, options: { forceNew?: boolean; report?: string } = {}): PersistOutcome {
    assertResultIntegrity(result, `new result ${result.evalRunId}`);
    const text = serializeResult(result);
    const resultSha256 = sha256Hex(text);
    this.acquireLock();
    try {
      const index = this.readIndex();
      if (!options.forceNew) {
        const reusable = this.findReusable(result, index);
        if (reusable) return { status: 'reused', evalRunId: reusable.entry.evalRunId, resultSha256: reusable.resultSha256 };
      }
      if (index.some((entry) => entry.evalRunId === result.evalRunId)) throw new CreateOnlyCollisionError(`Evaluation run ${result.evalRunId}`);
      createOnlyWrite(this.resultPath(result.evalRunId), text, `Result ${result.evalRunId}`);
      if (options.report !== undefined) createOnlyWrite(this.reportPath(result.evalRunId), options.report, `Report ${result.evalRunId}`);
      appendFileSync(this.indexPath, `${canonicalJson(indexEntryFor(result, resultSha256))}\n`);
      return { status: 'created', evalRunId: result.evalRunId, resultSha256 };
    } finally {
      this.releaseLock();
    }
  }

  /** Writes the report for an existing run create-only; an existing report is never replaced. */
  writeReport(id: string, content: string): string {
    const path = this.reportPath(id);
    mkdirSync(this.dir, { recursive: true });
    this.assertConfined();
    createOnlyWrite(path, content, `Report ${id}`);
    return path;
  }

  /** Index entries plus orphaned and missing result files; reports problems without changing anything. */
  inspect(): StoreInspection {
    const entries = this.readIndex();
    const indexed = new Set(entries.map((entry) => entry.evalRunId));
    const files = existsSync(this.resultsDir)
      ? readdirSync(this.resultsDir).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -'.json'.length)).filter(isSafeId)
      : [];
    return {
      entries,
      orphanResults: files.filter((id) => !indexed.has(id)).sort(),
      missingResults: entries.filter((entry) => !existsSync(this.resultPath(entry.evalRunId))).map((entry) => entry.evalRunId).sort(),
    };
  }
}
