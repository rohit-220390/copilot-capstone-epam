import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTelemetryContent } from '../telemetry/telemetry-source.js';
import { normalizeSpan } from '../normalizer.js';
import { ExecutionStore } from '../execution-store.js';
import type { SpanRecord } from '../model.js';
import { diffSnapshots, loadSnapshot, verifySnapshot, type ConfigSnapshot, type SnapshotDiff } from './config-snapshot.js';
import type { IntegrityCheck } from './integrity.js';
import type { Experiment, RunManifest } from './model.js';

export interface ConfigurationChangeRecord { executionId: string; differences: SnapshotDiff[] }
interface SnapshotEvidence { snapshot: ConfigSnapshot | null; status: 'pass' | 'fail' | 'unverifiable' }
export interface ReproducibilityEvidence {
  runs: Record<string, { launch: SnapshotEvidence; completion: SnapshotEvidence; drift: SnapshotDiff[] | null; launchDifferences: SnapshotDiff[] | null; startTimes: (string | null)[] | null; isolation?: 'pass' | 'fail' | 'unverifiable' }>;
  mappingSha256: string | null;
  normalizationSha256: string | null;
}

// Canonicalize objects recursively while preserving array order and every retained field.
function canonical(value: unknown): string {
  const ordered = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(ordered);
    if (item !== null && typeof item === 'object') return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, val]) => [key, ordered(val)]));
    return item;
  };
  return JSON.stringify(ordered(value));
}
function comparableRecord(record: SpanRecord): string {
  const { executionId: _executionId, jiraKey: _jiraKey, telemetry, ...rest } = record;
  const { ingestedAt: _ingestedAt, ...provenance } = telemetry;
  return canonical({ ...rest, telemetry: provenance });
}

/** Collect filesystem evidence outside the pure integrity assessment. */
export function collectReproducibilityEvidence(dataDir: string, before: readonly (RunManifest | null)[], after: readonly (RunManifest | null)[], mappingFile?: string, modelsFile?: string): ReproducibilityEvidence {
  const hash = (file?: string): string | null => file ? createHash('sha256').update(readFileSync(file)).digest('hex') : null;
  const read = new ExecutionStore(dataDir).readAll();
  const snapshot = (id: string, sha256: string): SnapshotEvidence => {
    try { if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Invalid snapshot hash.'); const value = loadSnapshot(dataDir, id); return { snapshot: value, status: verifySnapshot(dataDir, id, { sha256 }).ok ? 'pass' : 'fail' }; }
    catch (error: unknown) {
      const missing = typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
      return { snapshot: null, status: missing ? 'unverifiable' : 'fail' };
    }
  };
  const runs: ReproducibilityEvidence['runs'] = Object.create(null) as ReproducibilityEvidence['runs'];
  for (const manifest of [...before, ...after]) {
    if (!manifest?.reproducibility) continue;
    const launch = snapshot(manifest.reproducibility.launchSnapshotId, manifest.reproducibility.launchSnapshotSha256);
    const completion = snapshot(manifest.reproducibility.completionSnapshotId, manifest.reproducibility.completionSnapshotSha256);
    let isolation: 'pass' | 'fail' | 'unverifiable' = 'unverifiable';
    try {
      const file = manifest.reproducibility.telemetryFile;
      if (file.name === '.' || file.name === '..' || /[\\/:\x00-\x1f]/.test(file.name)) throw new Error('Invalid telemetry filename.');
      const bytes = readFileSync(join(dataDir, 'telemetry', file.name));
      const batch = parseTelemetryContent(file.name, bytes.toString('utf8'));
      const actual = new Map<string, string>();
      for (const span of batch.spans) {
        const record = normalizeSpan(span, { sourceName: file.name, ingestedAt: new Date(0).toISOString(), executionId: manifest.executionId });
        if (!actual.has(record.recordId)) actual.set(record.recordId, comparableRecord(record));
      }
      const stored = new Map(read.records.filter((row) => row.executionId === manifest.executionId).map((row) => [row.recordId, comparableRecord(row)]));
      isolation = createHash('sha256').update(bytes).digest('hex') !== file.sha256 || batch.invalidLines.length > 0 ? 'fail' : read.corruptLines || read.outdatedSchemaLines ? 'unverifiable' : actual.size > 0 && actual.size === stored.size && [...actual].every(([id, value]) => stored.get(id) === value) ? 'pass' : 'fail';
    } catch (error: unknown) {
      isolation = typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT' ? 'unverifiable' : 'fail';
    }
    runs[manifest.executionId] = { launch, completion, isolation, drift: launch.snapshot && completion.snapshot ? diffSnapshots(launch.snapshot, completion.snapshot) : null, launchDifferences: null,
      startTimes: read.corruptLines || read.outdatedSchemaLines ? null : read.records.filter((row) => row.executionId === manifest.executionId).map((row) => row.startTime ?? null) };
  }
  const first = before[0] && runs[before[0].executionId]?.launch.snapshot;
  if (first) for (const run of Object.values(runs)) if (run.launch.snapshot) run.launchDifferences = diffSnapshots(first, run.launch.snapshot, { ignoreRootPaths: true });
  return { runs, mappingSha256: hash(mappingFile), normalizationSha256: hash(modelsFile) };
}

function result(name: string, status: boolean | null, passed: string, failed: string): IntegrityCheck {
  return { name, status: status === null ? 'unverifiable' : status ? 'pass' : 'fail', reason: status === null ? 'Required reproducibility evidence is unavailable.' : status ? passed : failed };
}
function sortedRepositories(repos: RunManifest['startingState']['repositories']): string {
  return JSON.stringify(repos.map(({ name, commit, dirty }) => ({ name, commit, dirty })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
export function reproducibilityChecks(experiment: Experiment, before: readonly (RunManifest | null)[], after: readonly (RunManifest | null)[], evidence?: ReproducibilityEvidence): { checks: IntegrityCheck[]; configurationDrift: ConfigurationChangeRecord[]; configurationDifferences: ConfigurationChangeRecord[] } {
  const all = [...before, ...after];
  const ready = !!evidence && before.length > 0 && after.length > 0 && all.every((m) => m?.reproducibility);
  const manifests = all.filter((m): m is RunManifest => !!m?.reproducibility);
  const runs = manifests.map((m) => evidence?.runs[m.executionId]);
  const available = ready && runs.every((r) => !!r);
  const configurationDrift = manifests.flatMap((m, i) => runs[i]?.drift ? [{ executionId: m.executionId, differences: runs[i]!.drift! }] : []);
  const configurationDifferences = manifests.flatMap((m, i) => runs[i]?.launchDifferences ? [{ executionId: m.executionId, differences: runs[i]!.launchDifferences! }] : []);
  let launch: boolean | null = null; let drift: boolean | null = null; let intended: boolean | null = null; let pinned: boolean | null = null; let telemetry: boolean | null = null; let isolation: boolean | null = null; let quality: boolean | null = null;
  if (available) {
    if (runs.some((r) => r!.launch.status === 'fail')) launch = false;
    else if (runs.every((r) => r!.launch.status === 'pass' && r!.launch.snapshot)) launch = manifests.every((m, i) => {
      const snap = runs[i]!.launch.snapshot!;
      const roots = snap.roots.filter((root) => root.role === 'orchestrator' || root.role === 'product');
      const names = new Set(roots.map((root) => root.name));
      const repositories = snap.repositories.filter((repo) => names.has(repo.name));
      return roots.some((root) => root.role === 'orchestrator') && roots.some((root) => root.role === 'product') && repositories.length === roots.length && snap.snapshotId === m.reproducibility!.launchSnapshotId && snap.fingerprint === m.configurationFingerprint && sortedRepositories(repositories) === sortedRepositories(m.startingState.repositories) && repositories.every((r) => !r.dirty);
    });
    if (runs.some((r) => r!.completion.status === 'fail' || r!.launch.status === 'fail')) drift = false;
    else if (runs.every((r) => r!.completion.status === 'pass' && r!.launch.status === 'pass' && r!.drift && r!.completion.snapshot)) {
      drift = runs.every((r, i) => r!.completion.snapshot!.snapshotId === manifests[i]!.reproducibility!.completionSnapshotId) && runs.every((r) => r!.drift!.every((d) => d.role === 'product' && !d.path.startsWith('@') && !r!.launch.snapshot!.entries.some((e) => e.root === d.root && e.path === d.path && e.role !== 'product')));
    }
    if (runs.every((r) => r!.launch.status === 'pass' && r!.launchDifferences)) {
      const allowed = new Set(experiment.intendedConfigurationChanges ?? []);
      intended = runs.slice(0, before.length).every((r) => r!.launchDifferences!.length === 0) && runs.slice(before.length).every((r) => r!.launchDifferences!.every((d) => (d.role === 'orchestrator' || d.role === 'settings' || d.role === 'declared') && !d.path.startsWith('@') && allowed.has(`${d.root}:${d.path}`)));
    }
    pinned = manifests.every((m) => m.reproducibility!.agentMappingSha256 === evidence!.mappingSha256 && m.reproducibility!.modelNormalizationSha256 === evidence!.normalizationSha256);
    const times = runs.map((r) => r!.startTimes);
    const outside = times.some((ts, i) => ts?.some((t) => t && Number.isFinite(Date.parse(t)) && (Date.parse(t) < Date.parse(manifests[i]!.reproducibility!.startedAt) || Date.parse(t) > Date.parse(manifests[i]!.reproducibility!.endedAt))));
    if (outside) telemetry = false;
    else if (times.every((ts) => ts && ts.length > 0 && ts.every((t) => t && Number.isFinite(Date.parse(t))))) telemetry = true;
    const blocks = manifests.map((m) => m.reproducibility!);
    const names = blocks.map((b) => b.telemetryFile.name); const hashes = blocks.map((b) => b.telemetryFile.sha256);
    if (new Set(names).size !== names.length || new Set(hashes).size !== hashes.length || runs.some((r) => r!.isolation === 'fail')) isolation = false;
    else if (runs.every((r) => r!.isolation === 'pass')) isolation = true;
    if (blocks.every((b) => b.testEvidence.every((t) => t.failed !== null && t.passed !== null) && b.acceptance && b.acceptance.total > 0 && b.codeReview && b.delivery.draftPr === 'created')) {
      const base = blocks.slice(0, before.length); const optimized = blocks.slice(before.length);
      const baseExit = base.some((b) => b.testEvidence.some((t) => t.exitCode !== 0));
      const worstFailed = Math.max(...base.map((b) => b.testEvidence.reduce((sum, t) => sum + t.failed!, 0)));
      const worstAcceptance = Math.min(...base.map((b) => b.acceptance!.met / b.acceptance!.total));
      const worstReview = Math.max(...base.map((b) => b.codeReview!.blockingFindings));
      const common = [...new Set(base[0]!.testEvidence.map((t) => t.command))];
      const identicalBaselineCommands = common.length > 0 && base.every((b) => {
        const commands = new Set(b.testEvidence.map((t) => t.command));
        return commands.size === common.length && common.every((command) => commands.has(command));
      });
      const commandsPass = optimized.every((b) => common.every((command) => {
        const baselinePassed = base.flatMap((run) => run.testEvidence.filter((t) => t.command === command).map((t) => t.passed!));
        const matching = b.testEvidence.filter((t) => t.command === command);
        return matching.length > 0 && matching.every((t) => t.passed! >= Math.min(...baselinePassed));
      }));
      if (identicalBaselineCommands) quality = commandsPass && optimized.every((b) => (baseExit || b.testEvidence.every((t) => t.exitCode === 0)) && b.testEvidence.reduce((sum, t) => sum + t.failed!, 0) <= worstFailed && b.acceptance!.met / b.acceptance!.total >= worstAcceptance && b.codeReview!.blockingFindings <= worstReview);
    }
  }
  return { checks: [
    result('snapshot-verification', launch, 'Launch snapshots verify and match clean starting states.', 'Launch snapshot verification or starting state failed.'),
    result('configuration-drift', drift, 'Completion snapshots verify without non-product drift.', 'Completion snapshot verification or non-product drift failed.'),
    result('intended-configuration-changes', intended, 'Launch differences are declared.', 'Baseline launch snapshots differ or launch changes are undeclared.'),
    result('pinned-mappings', pinned, 'Mapping files match all pins.', 'Mapping or normalization pins differ.'),
    result('telemetry-isolation', isolation, 'Telemetry files are distinct, pinned, and match stored records.', 'Telemetry files are reused, changed, or do not match stored records.'),
    result('telemetry-window', telemetry, 'Telemetry falls within each run window.', 'Telemetry falls outside its run window.'),
    result('quality-evidence', quality, 'Quality evidence is present without regression.', 'Quality evidence indicates a regression.'),
  ], configurationDrift, configurationDifferences };
}
