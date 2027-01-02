import type { AnalysisResult, DimensionMetrics, TokenMetricName } from './analysis.js';
import type { BaselineAnnotation, ComparisonMode, Experiment, RunManifest } from './model.js';
import { assessIntegrity, coverageThresholds, modelShares, type CoverageThresholds, type IntegrityResult, type ModelShare } from './integrity.js';
import type { ModelNormalization } from './model-normalization.js';
import type { ReproducibilityEvidence } from './reproducibility.js';
import type { TokenTotal } from '../baseline-report.js';

export const CAVEATED_LABEL = 'Observed difference — not attributable to optimization' as const;
export interface MetricCoverage { measuredCount: number; unavailableCount: number; complete: boolean }
export const SUCCESSFUL_CALL_LABEL = 'Measured successful-call token savings' as const;
export const MINIMUM_DISTINCT_RUNS_PER_SIDE = 3;
export const FAILED_CALL_SHARE_DIFFERENCE_LIMIT_PP = 2;
export const MISSING_MEASUREMENT_SHARE_DIFFERENCE_LIMIT_PP = 2;
export interface CallCoverage { successfulCalls: number; failedCalls: number; measuredSuccessful: number; missingSuccessful: number; measuredFailed: number; missingFailed: number; coveragePct: number | null }
export interface MetricComparison {
  eligibility?: { eligible: boolean; reasons: string[] };
  successfulCallSavings?: number | null; successfulCallSavingsPct?: number | null;
  callCoverage?: { before: CallCoverage; after: CallCoverage }; 
  baseline: number | null; optimized: number | null; savings?: number | null; savingsPct?: number | null;
  difference: number | null; differencePct: number | null; partial: boolean;
  baselineCoverage: MetricCoverage | null; optimizedCoverage: MetricCoverage | null;
  label: 'savings' | typeof CAVEATED_LABEL | typeof SUCCESSFUL_CALL_LABEL | 'unavailable';
}
export type MetricName = 'input' | 'output' | 'total' | 'cacheRead' | 'cacheWrite' | 'reasoning' | 'modelCalls' | 'failedCalls' | 'toolCalls';
export type MetricComparisons = Record<MetricName, MetricComparison>;
export interface SideSummary { totalInput: number | null; totalOutput: number | null; totalTokens: number | null; perExecutionMean: { input: number | null; output: number | null; total: number | null }; executions: number; unattributedCalls: number; delegations: number }
export interface AgentComparison {
  agent: string; nameSource: 'mapping' | 'telemetry'; runtimeIds: string[]; metrics: MetricComparisons;
  baselineTokens: number | null; optimizedTokens: number | null; savings?: number | null;
  baselineCalls: number | null; optimizedCalls: number | null; baselineCache: number | null; optimizedCache: number | null;
}
export interface RunMetric { sum: number | null; measuredCount: number; unavailableCount: number }
export type ComparisonRun = { side: 'before' | 'after'; executionId: string; modelCalls: number | null; failedCalls: number | null; toolCalls: number | null } & Record<TokenMetricName, RunMetric>;
export interface MetricStatistics { n: number; mean: number | null; min: number | null; max: number | null; sampleStdDev: number | null; partial: boolean }
export interface ComparisonResult {
  mode: ComparisonMode; coverageThresholds: CoverageThresholds;
  runs: ComparisonRun[]; statistics: { before: Record<MetricName, MetricStatistics>; after: Record<MetricName, MetricStatistics> };
  experimentId: string; integrity: IntegrityResult; baseline: SideSummary; optimized: SideSummary;
  input: MetricComparison; output: MetricComparison; total: MetricComparison; workflowMetrics: MetricComparisons;
  modelDifferences: { baseline: string[]; optimized: string[]; changed: boolean; shares: ModelShare[] };
  noOptimizedRuns: boolean; baselineId: string; quality: Array<{ side: 'before' | 'after'; executionId: string; quality: RunManifest['quality'] }>;
  runEvidence?: Array<{ side: 'before' | 'after'; executionId: string; evidence: Pick<NonNullable<RunManifest['reproducibility']>, 'testEvidence' | 'acceptance' | 'codeReview' | 'delivery' | 'approvals' | 'externalBlockers'> | null }>;
  evidencePins?: Array<{ executionId: string; launchSnapshotId: string; completionSnapshotId: string; launchSnapshotSha256: string; completionSnapshotSha256: string; telemetryFile: { name: string; sha256: string } }>;
  agentBreakdown: AgentComparison[];
  modelBreakdown: Array<{ model: string; originalModels: string[]; metrics: MetricComparisons }>;
}
function side(a: AnalysisResult): SideSummary {
  const executions = a.workflows.length;
  const mean = (key: 'input' | 'output' | 'total'): number | null => {
    const values = a.workflows.map((row) => row[key]);
    return values.length && values.every((item) => item.complete && item.sum !== null)
      ? values.reduce((sum, item) => sum + item.sum!, 0) / values.length : null;
  };
  return { totalInput: a.total.input.sum, totalOutput: a.total.output.sum, totalTokens: a.total.total.sum,
    perExecutionMean: { input: mean('input'), output: mean('output'), total: mean('total') }, executions, unattributedCalls: a.total.unattributedCalls, delegations: a.total.delegations };
}
interface MeasuredValue { value: number | null; coverage: MetricCoverage | null }
function token(value: TokenTotal | undefined): MeasuredValue {
  return value ? { value: value.sum, coverage: { measuredCount: value.measuredCount, unavailableCount: value.unavailableCount, complete: value.complete } } : { value: null, coverage: null };
}
function count(value: number | null | undefined): MeasuredValue {
  return value == null ? { value: null, coverage: null } : { value, coverage: { measuredCount: 1, unavailableCount: 0, complete: true } };
}
function compareMetric(before: MeasuredValue, after: MeasuredValue, integrity: IntegrityResult): MetricComparison {
  const partial = [before.coverage, after.coverage].some((coverage) => coverage !== null && coverage.measuredCount > 0 && coverage.unavailableCount > 0);
  const available = before.value !== null && after.value !== null;
  const valid = integrity.state !== 'not-comparable' && available;
  const complete = before.coverage?.complete === true && after.coverage?.complete === true;
  const savingsAllowed = valid && integrity.state === 'comparable' && complete;
  const observed = valid && !savingsAllowed;
  const delta = valid ? before.value! - after.value! : null;
  const percentage = delta !== null && before.value !== 0 ? delta / before.value! * 100 : null;
  return { baseline: before.value, optimized: after.value,
    savings: savingsAllowed ? delta : null, savingsPct: savingsAllowed ? percentage : null,
    difference: observed ? delta : null, differencePct: observed ? percentage : null, partial,
    baselineCoverage: before.coverage, optimizedCoverage: after.coverage,
    label: savingsAllowed ? 'savings' : observed ? CAVEATED_LABEL : 'unavailable' };
}
function metrics(before: DimensionMetrics | undefined, after: DimensionMetrics | undefined, integrity: IntegrityResult, modelLevel = false): MetricComparisons {
  const t = (field: 'input' | 'output' | 'total' | 'cacheRead' | 'cacheWrite' | 'reasoning') => compareMetric(token(before?.[field]), token(after?.[field]), integrity);
  const c = (field: 'modelCalls' | 'failedCalls' | 'toolCalls') => compareMetric(count(modelLevel && field === 'toolCalls' ? undefined : before?.[field]), count(modelLevel && field === 'toolCalls' ? undefined : after?.[field]), integrity);
  return { input: t('input'), output: t('output'), total: t('total'), cacheRead: t('cacheRead'), cacheWrite: t('cacheWrite'), reasoning: t('reasoning'), modelCalls: c('modelCalls'), failedCalls: c('failedCalls'), toolCalls: c('toolCalls') };
}

const tokenNames: readonly TokenMetricName[] = ['input', 'output', 'total', 'cacheRead', 'cacheWrite', 'reasoning'];
const metricNames: readonly MetricName[] = [...tokenNames, 'modelCalls', 'failedCalls', 'toolCalls'];
function makeRuns(analysis: AnalysisResult, ids: readonly string[], side: 'before' | 'after'): ComparisonRun[] {
  const allIds = [...new Set([...ids, ...analysis.workflows.map((row) => row.key)])];
  return allIds.map((executionId) => {
    const row = analysis.workflows.find((item) => item.key === executionId);
    const empty = { sum: null, measuredCount: 0, unavailableCount: 0 };
    const field = (name: TokenMetricName): RunMetric => row ? { sum: row[name].sum, measuredCount: row[name].measuredCount, unavailableCount: row[name].unavailableCount } : { ...empty };
    return { side, executionId, input: field('input'), output: field('output'), total: field('total'), cacheRead: field('cacheRead'), cacheWrite: field('cacheWrite'), reasoning: field('reasoning'), modelCalls: row?.modelCalls ?? null, failedCalls: row?.failedCalls ?? null, toolCalls: row?.toolCalls ?? null };
  });
}
function statistics(runs: ComparisonRun[]): Record<MetricName, MetricStatistics> {
  return Object.fromEntries(metricNames.map((name) => {
    const entries = runs.map((run) => run[name]);
    const values = entries.map((item) => typeof item === 'number' ? item : item?.sum ?? null).filter((item): item is number => item !== null);
    const n = values.length; const mean = n ? values.reduce((a, b) => a + b, 0) / n : null;
    return [name, { n, mean, min: n ? Math.min(...values) : null, max: n ? Math.max(...values) : null,
      sampleStdDev: n >= 2 ? Math.sqrt(values.reduce((sum, item) => sum + (item - mean!) ** 2, 0) / (n - 1)) : null,
      partial: entries.length === 0 || entries.some((item) => item === null || (typeof item !== 'number' && (item.sum === null || item.unavailableCount > 0))) }];
  })) as Record<MetricName, MetricStatistics>;
}
function callCoverage(analysis: AnalysisResult, name: TokenMetricName): CallCoverage {
  const rows = analysis.callMeasurements ?? [];
  const sum = (fn: (row: NonNullable<AnalysisResult['callMeasurements']>[number]) => number): number => rows.reduce((a, row) => a + fn(row), 0);
  const successfulCalls = sum((r) => r.successfulCalls); const failedCalls = sum((r) => r.failedCalls);
  const measuredSuccessful = sum((r) => r.successful[name].measuredCount); const missingSuccessful = sum((r) => r.successful[name].unavailableCount);
  const measuredFailed = sum((r) => r.failed[name].measuredCount); const missingFailed = sum((r) => r.failed[name].unavailableCount);
  return { successfulCalls, failedCalls, measuredSuccessful, missingSuccessful, measuredFailed, missingFailed,
    coveragePct: successfulCalls + failedCalls ? (measuredSuccessful + measuredFailed) / (successfulCalls + failedCalls) * 100 : null };
}
function addEligibility(values: MetricComparisons, baseline: AnalysisResult, optimized: AnalysisResult, integrity: IntegrityResult, evidence: ReproducibilityEvidence | undefined, beforeIds: readonly string[], afterIds: readonly string[], v2: boolean, thresholds: CoverageThresholds): void {
  for (const name of tokenNames) {
    const before = callCoverage(baseline, name); const after = callCoverage(optimized, name);
    const reasons: string[] = [];
    if (!evidence || !integrity.checks.some((item) => item.name === 'snapshot-verification')) reasons.push('Reproducibility evidence is unavailable.');
    for (const item of integrity.checks) if (item.name !== 'measurement-completeness' && (!v2 || !['telemetry-coverage', 'model-token-share-coverage'].includes(item.name)) && item.status !== 'pass') reasons.push(`${item.name}: ${item.status}`);
    if (v2 && (new Set(beforeIds).size < MINIMUM_DISTINCT_RUNS_PER_SIDE || new Set(afterIds).size < MINIMUM_DISTINCT_RUNS_PER_SIDE)) reasons.push(`At least ${MINIMUM_DISTINCT_RUNS_PER_SIDE} distinct runs are required per side.`);
    if (v2) {
      const threshold = name === 'output' || name === 'reasoning' ? thresholds.output : name === 'total' ? Math.max(thresholds.input, thresholds.output) : thresholds.input;
      if ([before, after].some((c) => c.coveragePct === null || c.coveragePct / 100 < threshold)) reasons.push(`Metric coverage is below ${threshold} on one or both sides.`);
    }
    if (!baseline.callMeasurements || !optimized.callMeasurements) reasons.push('Per-record call measurements are unavailable.');
    if (!before.measuredSuccessful || !after.measuredSuccessful) reasons.push('Both sides require measured successful-call values.');
    if (before.missingSuccessful || after.missingSuccessful) reasons.push('Successful calls have missing measurements.');
    const total = (c: CallCoverage): number => c.successfulCalls + c.failedCalls;
    const share = (n: number, d: number): number => d ? n / d * 100 : 0;
    if (Math.abs(share(before.failedCalls, total(before)) - share(after.failedCalls, total(after))) > FAILED_CALL_SHARE_DIFFERENCE_LIMIT_PP + 1e-10) reasons.push('Failed-call share difference exceeds the limit.');
    if (Math.abs(share(before.missingSuccessful + before.missingFailed, total(before)) - share(after.missingSuccessful + after.missingFailed, total(after))) > MISSING_MEASUREMENT_SHARE_DIFFERENCE_LIMIT_PP + 1e-10) reasons.push('Missing-measurement share difference exceeds the limit.');
    if (name === 'total' && (!values.input.eligibility?.eligible || !values.output.eligibility?.eligible)) reasons.push('Total requires eligible input and output.');
    const eligible = reasons.length === 0;
    // These are means of per-run successful-call sums, not sums across runs.
    const mean = (a: AnalysisResult, ids: readonly string[]): number | null => ids.length && a.callMeasurements ? ids.reduce((sum, id) => sum + (a.callMeasurements!.find((r) => r.executionId === id)?.successful[name].sum ?? 0), 0) / ids.length : null;
    const b = eligible ? mean(baseline, beforeIds) : null; const o = eligible ? mean(optimized, afterIds) : null;
    const saving = b !== null && o !== null ? b - o : null;
    const m = values[name]; m.eligibility = { eligible, reasons }; m.callCoverage = { before, after };
    if (!v2 || eligible) { m.successfulCallSavings = saving; m.successfulCallSavingsPct = saving !== null && b !== 0 ? saving / b! * 100 : null; }
    if (v2) {
      delete m.savings; delete m.savingsPct;
      if (eligible) { m.label = SUCCESSFUL_CALL_LABEL; m.difference = null; m.differencePct = null; }
      else if (integrity.state !== 'not-comparable' && m.baseline !== null && m.optimized !== null) {
        m.difference = m.baseline - m.optimized; m.differencePct = m.baseline !== 0 ? m.difference / m.baseline * 100 : null; m.label = CAVEATED_LABEL;
      } else { m.difference = null; m.differencePct = null; m.label = 'unavailable'; }
    } else if (eligible && integrity.state === 'comparable-with-caveats') { m.label = SUCCESSFUL_CALL_LABEL; m.savings = null; m.savingsPct = null; m.difference = null; m.differencePct = null; }
  }
}
function withoutSavings(values: MetricComparisons, integrity: IntegrityResult): void {
  for (const metric of Object.values(values)) {
    delete metric.savings; delete metric.savingsPct;
    if (integrity.state !== 'not-comparable' && metric.baseline !== null && metric.optimized !== null) {
      metric.difference = metric.baseline - metric.optimized;
      metric.differencePct = metric.baseline !== 0 ? metric.difference / metric.baseline * 100 : null;
      metric.label = CAVEATED_LABEL;
    } else { metric.difference = null; metric.differencePct = null; metric.label = 'unavailable'; }
  }
}
function rowsByAgent(result: AnalysisResult): Map<string, DimensionMetrics> { return new Map(result.agents.map((row) => [row.identityKey ?? row.key, row])); }
export function compareExperiment(experiment: Experiment, baseline: AnalysisResult, optimized: AnalysisResult, baselineManifests: readonly (RunManifest | null)[], afterManifests: readonly (RunManifest | null)[], thresholds?: Partial<CoverageThresholds>, normalization?: ModelNormalization, baselineAnnotation?: BaselineAnnotation | null, evidence?: ReproducibilityEvidence, requestedMode: ComparisonMode = experiment.comparisonMode ?? 'v2'): ComparisonResult {
  const configuredThresholds = coverageThresholds(thresholds);
  if (experiment.comparisonMode === 'v2' && requestedMode !== 'v2') throw new Error('A v2 experiment cannot be compared in legacy mode.');
  if (requestedMode === 'v2' && (![...baselineManifests, ...afterManifests].length || [...baselineManifests, ...afterManifests].some((item) => !item?.reproducibility))) {
    throw new Error('V2 comparison requires reproducibility evidence for every run; use explicit legacy mode only for historical comparisons.');
  }
  const v2 = requestedMode === 'v2';
  const integrity = assessIntegrity(experiment, baselineManifests, afterManifests, baseline, optimized, configuredThresholds, normalization, baselineAnnotation, evidence);
  const workflowMetrics = metrics(baseline.total, optimized.total, integrity);
  addEligibility(workflowMetrics, baseline, optimized, integrity, evidence, experiment.executionIds.before, experiment.executionIds.after, v2, configuredThresholds);
  if (v2) for (const name of ['modelCalls', 'failedCalls', 'toolCalls'] as const) {
    const m = workflowMetrics[name]; delete m.savings; delete m.savingsPct;
    if (integrity.state !== 'not-comparable' && m.baseline !== null && m.optimized !== null) { m.difference = m.baseline - m.optimized; m.differencePct = m.baseline !== 0 ? m.difference / m.baseline * 100 : null; m.label = CAVEATED_LABEL; }
  }
  const beforeRuns = makeRuns(baseline, experiment.executionIds.before, 'before');
  const afterRuns = makeRuns(optimized, experiment.executionIds.after, 'after');
  const baseAgents = rowsByAgent(baseline); const optimizedAgents = rowsByAgent(optimized);
  const agentNames = [...new Set([...baseAgents.keys(), ...optimizedAgents.keys()])].sort();
  const agentBreakdown = agentNames.map((agent): AgentComparison => {
    const before = baseAgents.get(agent); const after = optimizedAgents.get(agent); const values = metrics(before, after, integrity);
    if (v2) withoutSavings(values, integrity);
    return { agent: before?.key ?? after?.key ?? agent, nameSource: before?.nameSource ?? after?.nameSource ?? 'telemetry',
      runtimeIds: [...new Set([...(before?.runtimeIds ?? []), ...(after?.runtimeIds ?? [])])].sort(), metrics: values,
      baselineTokens: values.total.baseline, optimizedTokens: values.total.optimized, ...(!v2 ? { savings: values.total.savings } : {}),
      baselineCalls: values.modelCalls.baseline, optimizedCalls: values.modelCalls.optimized, baselineCache: values.cacheRead.baseline, optimizedCache: values.cacheRead.optimized };
  });
  const baseModels = baseline.models.map((row) => row.key).sort(); const afterModels = optimized.models.map((row) => row.key).sort();
  const modelBreakdown = [...new Set([...baseModels, ...afterModels])].sort().map((model) => {
    const before = baseline.models.find((row) => row.key === model); const after = optimized.models.find((row) => row.key === model);
    const values = metrics(before, after, integrity, true); if (v2) withoutSavings(values, integrity);
    return { model, originalModels: [...new Set([...(before?.originalModels ?? []), ...(after?.originalModels ?? [])])].sort(), metrics: values };
  });
  return {
    mode: requestedMode, coverageThresholds: configuredThresholds,
    ...(v2 ? { runEvidence: ([['before', experiment.executionIds.before, baselineManifests], ['after', experiment.executionIds.after, afterManifests]] as const).flatMap(([side, ids, manifests]) => ids.map((executionId) => {
      const block = manifests.find((manifest) => manifest?.executionId === executionId)?.reproducibility;
      return { side, executionId, evidence: block ? { testEvidence: block.testEvidence, acceptance: block.acceptance, codeReview: block.codeReview, delivery: block.delivery, approvals: block.approvals, externalBlockers: block.externalBlockers } : null };
    })), evidencePins: [...baselineManifests, ...afterManifests].flatMap((m) => m?.reproducibility ? [{ executionId: m.executionId, launchSnapshotId: m.reproducibility.launchSnapshotId, completionSnapshotId: m.reproducibility.completionSnapshotId, launchSnapshotSha256: m.reproducibility.launchSnapshotSha256, completionSnapshotSha256: m.reproducibility.completionSnapshotSha256, telemetryFile: { ...m.reproducibility.telemetryFile } }] : []) } : {}),
    experimentId: experiment.experimentId, integrity, baseline: side(baseline), optimized: side(optimized),
    input: workflowMetrics.input, output: workflowMetrics.output, total: workflowMetrics.total, workflowMetrics,
    modelDifferences: { baseline: baseModels, optimized: afterModels, changed: integrity.checks.find((item) => item.name === 'model-distribution')?.status === 'fail', shares: modelShares(baseline, optimized) },
    noOptimizedRuns: optimized.executionIds.length === 0, baselineId: experiment.baselineId,
    quality: [...baselineManifests.flatMap((manifest) => manifest ? [{ side: 'before' as const, executionId: manifest.executionId, quality: manifest.quality }] : []), ...afterManifests.flatMap((manifest) => manifest ? [{ side: 'after' as const, executionId: manifest.executionId, quality: manifest.quality }] : [])],
    agentBreakdown, modelBreakdown, runs: [...beforeRuns, ...afterRuns], statistics: { before: statistics(beforeRuns), after: statistics(afterRuns) },
  };
}
