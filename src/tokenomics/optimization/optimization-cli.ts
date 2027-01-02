import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertSnapshotName, resolvePaths } from '../execution-store.js';
import { analyze } from './analysis.js';
import { compareExperiment } from './comparison.js';
import { ExperimentStore, validateExperiment } from './experiment-store.js';
import { loadRunManifest, createRunManifest, validateRunManifest, createBaselineAnnotation, loadBaselineAnnotation, validateBaselineAnnotation } from './run-manifest.js';
import type { BaselineAnnotation, Experiment } from './model.js';
import type { OptimizationReport } from './recommendations.js';
import { loadAgentMapping } from './agent-mapping.js';
import { loadModelNormalization } from './model-normalization.js';
import { createOptimizationReport } from './report.js';
import { formatAnalysis, formatComparison } from './report-formatter.js';
import { parseJson, recordPath } from './json-store.js';
import { collectReproducibilityEvidence } from './reproducibility.js';
import { captureSnapshot, verifySnapshot } from './config-snapshot.js';
import { coverageThresholds } from './integrity.js';
import { buildOptimizationReport } from './recommendations.js';
import type { ComparisonMode } from './model.js';
import { createConsolidatedReport, formatConsolidatedReport, type ConsolidatedReport } from '../consolidated-report.js';
import { redact } from '../../security/redactor.js';
import { validateCorrelation } from '../ingest.js';

const REAL_BASELINE = 'phase1-EPMCDMETST-52015-through-pr-gate';
const REAL_LIMITATIONS = [
  'Completed through VERIFY, not COMPLETE.',
  'Nine model calls lack token measurements.',
  'One agent invocation aggregate mismatch.',
  'Opaque runtime agent IDs require explicit mapping.',
  'Two distinct Claude model spellings are not silently merged.',
  'Starting worktrees were uncommitted.',
  'A full launch-time file hash manifest is missing.',
];
const USAGE = [
  'Usage: tokenomics:optimize <command> [options]',
  '  analyze (--baseline ID | --execution-id ID...) [--mapping FILE] [--models FILE] [--report NAME]',
  '  consolidate --execution-id ID --report NAME [--evidence FILE] [--started-at ISO --ended-at ISO] [--pauses FILE] [--mapping FILE] [--models FILE]',
  '  compare --experiment ID [--mode v2|legacy] [--manifest-dir DIR] [--mapping FILE] [--models FILE] [--report NAME]',
  '  report --id NAME [--format text|json]',
  '  annotation create (--file FILE | --baseline ID)',
  '  annotation show --baseline ID',
  '  experiment create --file FILE | list | show --id ID | add-run --id ID --side before|after --execution-id ID | set-status --id ID --status STATUS',
  '  manifest create --file FILE',
  '  snapshot capture --spec FILE --id ID [--completion true|false]',
  '  snapshot verify --id ID [--root name=path ...] [--expect-fingerprint HEX] [--expect-sha256 HEX]',
  '  Common: --data-dir DIR --reports-dir DIR --help',
].join('\n');
interface Args { positional: string[]; values: Map<string, string[]>; help: boolean }
function parseArgs(tokens: string[]): Args {
  const positional: string[] = []; const values = new Map<string, string[]>(); let help = false;
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token === '--') continue;
    if (token === '--help') { if (help) throw new Error('Duplicate --help.'); help = true; continue; }
    if (!token.startsWith('--')) { positional.push(token); continue; }
    const name = token.slice(2); const value = tokens[index + 1];
    if (!name || !value || value.startsWith('--')) throw new Error(`Option --${name} requires a value.`);
    values.set(name, [...(values.get(name) ?? []), value]); index++;
  }
  return { positional, values, help };
}
function option(args: Args, name: string): string | undefined { return args.values.get(name)?.[0]; }
function required(args: Args, name: string): string { const value = option(args, name); if (!value) throw new Error(`Missing required option --${name}.`); return value; }
function validateArgs(args: Args): void {
  const [command, sub] = args.positional;
  if (!command && args.help && args.positional.length === 0 && [...args.values.keys()].every((key) => key === 'data-dir' || key === 'reports-dir') && [...args.values.values()].every((items) => items.length === 1)) return;
  const specifications: Record<string, string[]> = {
    analyze: ['baseline', 'execution-id', 'mapping', 'models', 'report'],
    consolidate: ['execution-id', 'report', 'evidence', 'started-at', 'ended-at', 'pauses', 'mapping', 'models'],
    compare: ['experiment', 'mode', 'manifest-dir', 'mapping', 'models', 'report', 'input-coverage', 'output-coverage'],
    report: ['id', 'format', 'manifest-dir', 'mapping', 'models'],
    'annotation create': ['file', 'baseline'], 'annotation show': ['baseline'],
    'experiment create': ['file', 'mode'], 'experiment list': [], 'experiment show': ['id'],
    'experiment add-run': ['id', 'side', 'execution-id'], 'experiment set-status': ['id', 'status'],
    'manifest create': ['file'],
    'snapshot capture': ['spec', 'id', 'completion'], 'snapshot verify': ['id', 'root', 'expect-fingerprint', 'expect-sha256'],
  };
  const group = command === 'experiment' || command === 'manifest' || command === 'annotation' || command === 'snapshot';
  if (group && !sub && args.help && args.positional.length === 1 && [...args.values.keys()].every((key) => key === 'data-dir' || key === 'reports-dir') && [...args.values.values()].every((items) => items.length === 1)) return;
  const key = group ? `${command} ${sub ?? ''}` : command ?? '';
  const allowed = specifications[key];
  if (!allowed || args.positional.length !== (group ? 2 : 1)) throw new Error(`Unknown or missing command.\n${USAGE}`);
  for (const [name, values] of args.values) {
    if (![...allowed, 'data-dir', 'reports-dir'].includes(name)) throw new Error(`Unknown option --${name}.`);
    if (values.length > 1 && !(key === 'analyze' && name === 'execution-id') && !(key === 'snapshot verify' && name === 'root')) throw new Error(`Duplicate option --${name}.`);
  }
  if (key === 'compare') {
    coverageThresholds({
      input: option(args, 'input-coverage') !== undefined ? Number(option(args, 'input-coverage')) : undefined,
      output: option(args, 'output-coverage') !== undefined ? Number(option(args, 'output-coverage')) : undefined,
    });
  }
  for (const name of ['baseline', 'experiment']) { const id = option(args, name); if (id !== undefined) assertSnapshotName(id); }
  for (const id of args.values.get('execution-id') ?? []) {
    if (key === 'consolidate') validateCorrelation({ executionId: id });
    else assertSnapshotName(id);
  }
  if (option(args, 'id') !== undefined) assertSnapshotName(key === 'report' ? option(args, 'id')!.replace(/\.json$/, '') : option(args, 'id')!);
  if (option(args, 'report') !== undefined) assertSnapshotName(option(args, 'report')!.replace(/\.json$/, ''));
}
function readValue(path: string): unknown { return parseJson(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''), path); }
function paths(args: Args) { return resolvePaths({ dataDir: option(args, 'data-dir'), reportsDir: option(args, 'reports-dir') }); }
function manifest(dataDir: string, directory: string, id: string) {
  assertSnapshotName(id); const path = join(directory, `${id}.json`);
  if (!existsSync(path)) return null;
  if (directory === join(dataDir, 'manifests')) return loadRunManifest(dataDir, id);
  return validateRunManifest(readValue(path));
}
function reportName(args: Args): string { return option(args, 'report') ?? `optimization-${Date.now()}-${randomUUID().slice(0, 8)}`; }
function selectedConfig(args: Args) { return { mapping: option(args, 'mapping') ? loadAgentMapping(option(args, 'mapping')!) : undefined, normalization: option(args, 'models') ? loadModelNormalization(option(args, 'models')!) : undefined }; }
function optionalAnnotation(dataDir: string, baselineId: string | null): BaselineAnnotation | null {
  if (baselineId === null) return null;
  const path = recordPath(dataDir, 'baseline-annotations', baselineId);
  try { lstatSync(path); } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
  return loadBaselineAnnotation(dataDir, baselineId);
}
function printReport(report: ReturnType<typeof createOptimizationReport>): void { console.log(formatAnalysis(report.report.analysis, report.report)); console.log(`JSON report: ${report.path}`); }
function formatComparisonReport(report: OptimizationReport): string {
  if (!report.comparison) throw new Error('Stored report does not contain a comparison.');
  const analysisText = formatAnalysis(report.analysis, report);
  return report.comparison.integrity.state === 'not-comparable'
    ? analysisText
    : `${formatComparison(report.comparison)}\n${analysisText}`;
}
function sameJson(left: unknown, right: unknown): boolean { return JSON.stringify(left) === JSON.stringify(right); }
function revalidateV2Report(report: OptimizationReport, args: Args, dataDir: string, store: ExperimentStore): OptimizationReport {
  const stored = report.comparison;
  if (!stored || stored.mode !== 'v2') throw new Error('Stored comparison is not marked as v2.');
  const experiment = store.load(stored.experimentId);
  if (experiment.comparisonMode !== 'v2' || experiment.baselineId !== stored.baselineId) throw new Error('Stored comparison does not match a v2 experiment.');
  const thresholds = coverageThresholds(stored.coverageThresholds);
  if (!sameJson(thresholds, stored.coverageThresholds)) throw new Error('Stored comparison has invalid coverage thresholds.');
  const config = selectedConfig(args);
  const baseline = analyze({ dataDir, baselineId: experiment.baselineId, ...config });
  const optimized = analyze({ dataDir, executionIds: experiment.executionIds.after, ...config });
  const manifestDir = option(args, 'manifest-dir') ?? join(dataDir, 'manifests');
  const beforeManifests = baseline.executionIds.map((id) => manifest(dataDir, manifestDir, id));
  const afterManifests = experiment.executionIds.after.map((id) => manifest(dataDir, manifestDir, id));
  const evidence = collectReproducibilityEvidence(dataDir, beforeManifests, afterManifests, option(args, 'mapping'), option(args, 'models'));
  const storedAnnotation = report.baselineAnnotation ? validateBaselineAnnotation(report.baselineAnnotation) : null;
  if (storedAnnotation && storedAnnotation.baselineId !== experiment.baselineId) throw new Error('Report annotation baseline ID mismatch.');
  const annotation = optionalAnnotation(dataDir, experiment.baselineId) ?? storedAnnotation;
  const comparison = compareExperiment(experiment, baseline, optimized, beforeManifests, afterManifests, thresholds, config.normalization, annotation, evidence, 'v2');
  const expected = buildOptimizationReport(optimized, comparison, new Date(report.generatedAt), annotation);
  if (!sameJson(expected, report)) throw new Error('Stored v2 report differs from the revalidated comparison; rerun compare.');
  return { ...expected, verificationStatus: 'v2-verified' } as OptimizationReport;
}
function formatHistoricalReport(report: OptimizationReport): string {
  const banner = 'HISTORICAL / UNVERIFIED — original results are not v2-verified.';
  const analysis = report.analysis as unknown as Record<string, unknown>;
  const comparison = report.comparison as unknown as Record<string, unknown>;
  const hasDisplayShape = ['total', 'models', 'agents', 'workflows', 'patterns'].every((key) => Object.hasOwn(analysis, key))
    && ['integrity', 'baseline', 'optimized', 'workflowMetrics', 'modelDifferences', 'agentBreakdown', 'modelBreakdown', 'quality'].every((key) => Object.hasOwn(comparison, key));
  if (!hasDisplayShape) return `${banner}\n${JSON.stringify(report, null, 2)}`;
  const display = { ...report, comparison: { ...report.comparison!, mode: 'legacy' } as NonNullable<OptimizationReport['comparison']> };
  return `${banner}\n${formatComparisonReport(display)}`;
}
export function runOptimizationCli(tokens = process.argv.slice(2)): void {
  try {
    const args = parseArgs(tokens); validateArgs(args);
    if (args.help) { console.log(USAGE); return; }
    const [command, subcommand] = args.positional; const resolved = paths(args); const store = new ExperimentStore(resolved.dataDir);
    if (command === 'snapshot') {
      const id = required(args, 'id'); assertSnapshotName(id);
      if (subcommand === 'capture') {
        const completion = option(args, 'completion');
        if (completion !== undefined && completion !== 'true' && completion !== 'false') throw new Error('--completion must be true or false.');
        const snapshot = captureSnapshot(required(args, 'spec'), resolved.dataDir, id, { completion: completion === 'true' });
        const sha256 = createHash('sha256').update(readFileSync(join(resolved.dataDir, 'snapshots', id, 'snapshot.json'))).digest('hex');
        console.log(`Snapshot: ${snapshot.snapshotId}`); console.log(`Fingerprint: ${snapshot.fingerprint}`); console.log(`Snapshot SHA256: ${sha256}`); console.log(`Files: ${snapshot.entries.length}`);
        for (const repository of snapshot.repositories) console.log(`Repository ${repository.name}: ${repository.commit} (dirty: ${repository.dirty})`);
        return;
      }
      const liveRoots: Record<string, string> = {};
      for (const item of args.values.get('root') ?? []) {
        const separator = item.indexOf('='); const name = item.slice(0, separator); const path = item.slice(separator + 1);
        if (separator < 1 || !path || Object.hasOwn(liveRoots, name)) throw new Error('--root must be a unique name=path pair.');
        liveRoots[name] = path;
      }
      const verification = verifySnapshot(resolved.dataDir, id, liveRoots, { fingerprint: option(args, 'expect-fingerprint'), sha256: option(args, 'expect-sha256') });
      console.log(`Snapshot ${id}: ${verification.ok ? 'verified' : 'problems found'}`); console.log(`Fingerprint: ${verification.fingerprint}`);
      for (const problem of verification.problems) console.log(`${problem.problem}: ${problem.path}`);
      if (!verification.ok) process.exitCode = 1;
      return;
    }
    if (command === 'analyze') {
      const baselineId = option(args, 'baseline'); const executionIds = args.values.get('execution-id');
      if (Boolean(baselineId) === Boolean(executionIds?.length)) throw new Error('Specify exactly one of --baseline or --execution-id.');
      const analysis = analyze({ dataDir: resolved.dataDir, baselineId, executionIds, ...selectedConfig(args) });
      if (analysis.recordCount === 0) throw new Error('No telemetry records were found for the requested selection.');
      const annotation = optionalAnnotation(resolved.dataDir, analysis.baselineId);
      printReport(createOptimizationReport(resolved.reportsDir, reportName(args), analysis, null, new Date(), annotation)); return;
    }
    if (command === 'consolidate') {
      const evidencePath = option(args, 'evidence');
      const pausesPath = option(args, 'pauses');
      const result = createConsolidatedReport({
        dataDir: resolved.dataDir, reportsDir: resolved.reportsDir,
        executionId: required(args, 'execution-id'), reportName: required(args, 'report'),
        evidence: evidencePath ? readValue(evidencePath) : undefined,
        startedAt: option(args, 'started-at'), endedAt: option(args, 'ended-at'),
        pauses: pausesPath ? readValue(pausesPath) : undefined,
        ...selectedConfig(args),
      });
      console.log(formatConsolidatedReport(result.report)); console.log(`JSON report: ${result.path}`); return;
    }
    if (command === 'annotation') {
      if (subcommand === 'show') { console.log(JSON.stringify(loadBaselineAnnotation(resolved.dataDir, required(args, 'baseline')), null, 2)); return; }
      const file = option(args, 'file'); const baselineId = option(args, 'baseline');
      if (Boolean(file) === Boolean(baselineId)) throw new Error('Specify exactly one of --file or --baseline.');
      let annotation: BaselineAnnotation;
      if (file) annotation = validateBaselineAnnotation(readValue(file));
      else { if (baselineId !== REAL_BASELINE) throw new Error('Use --file for annotations other than the documented Phase 1 baseline.'); annotation = { baselineId, provisional: true, limitations: REAL_LIMITATIONS }; }
      if (!annotation.provisional || annotation.limitations.length === 0) throw new Error('Annotation must be provisional and include limitations.');
      if (annotation.baselineId === REAL_BASELINE && !REAL_LIMITATIONS.every((item) => annotation.limitations.includes(item))) throw new Error('The documented baseline requires all listed limitations.');
      if (!existsSync(recordPath(resolved.dataDir, 'baselines', annotation.baselineId))) throw new Error('Baseline snapshot does not exist.');
      console.log(`Created annotation: ${createBaselineAnnotation(resolved.dataDir, annotation)}`); return;
    }
    if (command === 'report') {
      const id = required(args, 'id').replace(/\.json$/, ''); const format = option(args, 'format') ?? 'text';
      if (format !== 'text' && format !== 'json') throw new Error('--format must be text or json.');
      const value = readValue(recordPath(resolved.reportsDir, '', id));
      if (typeof value !== 'object' || value === null || !('analysis' in value) || !('comparison' in value)) throw new Error('Stored report is invalid.');
      if ('kind' in value && value.kind === 'tokenomics-v1') {
        if (value.comparison !== null) throw new Error('Consolidated analysis-only report cannot contain a comparison.');
        const report = value as ConsolidatedReport;
        if (format === 'json') console.log(JSON.stringify({ ...report, verificationStatus: 'analysis-only-unverified' }, null, 2));
        else console.log(formatConsolidatedReport(report));
        return;
      }
      const report = value as OptimizationReport;
      if (report.comparison === null) {
        if (format === 'json') console.log(JSON.stringify({ ...report, verificationStatus: 'analysis-only-unverified' }, null, 2));
        else console.log(`ANALYSIS ONLY / UNVERIFIED\n${formatAnalysis(report.analysis, report)}`);
        return;
      }
      if (report.comparison!.mode === 'v2') {
        const verified = revalidateV2Report(report, args, resolved.dataDir, store);
        if (format === 'json') console.log(JSON.stringify(verified, null, 2));
        else console.log(formatComparisonReport(verified));
        return;
      }
      if (report.comparison!.mode !== undefined && report.comparison!.mode !== 'legacy') throw new Error('Stored comparison has an unsupported mode.');
      const historical = { ...report, verificationStatus: report.comparison!.mode === 'legacy' ? 'legacy-unverified' : 'historical-unverified' };
      if (format === 'json') console.log(JSON.stringify(historical, null, 2));
      else console.log(formatHistoricalReport(report));
      return;
    }
    if (command === 'experiment') {
      if (subcommand === 'create') {
        const value = readValue(required(args, 'file'));
        if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Experiment definition must be an object.');
        const declaredMode = Object.hasOwn(value, 'comparisonMode') ? (value as Record<string, unknown>).comparisonMode : undefined;
        const selectedMode = option(args, 'mode') ?? declaredMode ?? 'v2';
        if (selectedMode !== 'legacy' && selectedMode !== 'v2') throw new Error('--mode must be v2 or legacy.');
        if (selectedMode !== 'v2') throw new Error('New experiments must use v2 comparison mode; legacy mode is reserved for historical comparisons.');
        if (declaredMode !== undefined && declaredMode !== selectedMode) throw new Error('--mode conflicts with comparisonMode in the experiment file.');
        const experiment = validateExperiment({ ...value, comparisonMode: selectedMode }, { requireComparisonMode: true });
        console.log(`Created experiment: ${store.create(experiment)}`); return;
      }
      if (subcommand === 'list') { console.log(JSON.stringify(store.list(), null, 2)); return; }
      if (subcommand === 'show') { console.log(JSON.stringify(store.load(required(args, 'id')), null, 2)); return; }
      if (subcommand === 'add-run') { const side = required(args, 'side'); if (side !== 'before' && side !== 'after') throw new Error('--side must be before or after.'); console.log(JSON.stringify(store.addRun(required(args, 'id'), side, required(args, 'execution-id')), null, 2)); return; }
      if (subcommand === 'set-status') { const status = required(args, 'status'); if (!['draft', 'running', 'completed', 'abandoned'].includes(status)) throw new Error('Invalid --status.'); console.log(JSON.stringify(store.setStatus(required(args, 'id'), status as Experiment['status']), null, 2)); return; }
    }
    if (command === 'manifest' && subcommand === 'create') { console.log(`Created manifest: ${createRunManifest(resolved.dataDir, validateRunManifest(readValue(required(args, 'file'))))}`); return; }
    if (command === 'compare') {
      const experiment = store.load(required(args, 'experiment')); const config = selectedConfig(args);
      const explicitMode = option(args, 'mode');
      if (explicitMode !== undefined && explicitMode !== 'legacy' && explicitMode !== 'v2') throw new Error('--mode must be v2 or legacy.');
      if (!experiment.comparisonMode && explicitMode === undefined) throw new Error('Historical experiment has no comparisonMode; explicitly use --mode legacy or --mode v2.');
      const mode = (explicitMode ?? experiment.comparisonMode) as ComparisonMode;
      if (experiment.comparisonMode && explicitMode && explicitMode !== experiment.comparisonMode) throw new Error('--mode cannot override the experiment comparisonMode.');
      const baseline = analyze({ dataDir: resolved.dataDir, baselineId: experiment.baselineId, ...config });
      const optimized = analyze({ dataDir: resolved.dataDir, executionIds: experiment.executionIds.after, ...config });
      const manifestDir = option(args, 'manifest-dir') ?? join(resolved.dataDir, 'manifests');
      const baseManifests = baseline.executionIds.map((id) => manifest(resolved.dataDir, manifestDir, id));
      const afterManifests = experiment.executionIds.after.map((id) => manifest(resolved.dataDir, manifestDir, id));
      const thresholds = { input: option(args, 'input-coverage') !== undefined ? Number(option(args, 'input-coverage')) : undefined, output: option(args, 'output-coverage') !== undefined ? Number(option(args, 'output-coverage')) : undefined };
      const annotation = optionalAnnotation(resolved.dataDir, experiment.baselineId);
      const evidence = [...baseManifests, ...afterManifests].some((item) => item?.reproducibility) ? collectReproducibilityEvidence(resolved.dataDir, baseManifests, afterManifests, option(args, 'mapping'), option(args, 'models')) : undefined;
      const comparison = compareExperiment(experiment, baseline, optimized, baseManifests, afterManifests, thresholds, config.normalization, annotation, evidence, mode);
      const name = reportName(args);
      const report = createOptimizationReport(resolved.reportsDir, name, optimized, comparison, new Date(), annotation);
      try {
        store.addResult(experiment.experimentId, { resultId: `result-${randomUUID()}`, reportId: name.replace(/\.json$/, ''), createdAt: report.report.generatedAt, integrityState: comparison.integrity.state });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Unexpected failure.';
        throw new Error(`Report created at ${report.path}, but experiment result was not recorded: ${message}`);
      }
      console.log(formatComparisonReport(report.report)); console.log(`JSON report: ${report.path}`); return;
    }
    throw new Error(USAGE);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unexpected failure.';
    console.error(redact(`tokenomics:optimize: ${message}`)); process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) runOptimizationCli();
