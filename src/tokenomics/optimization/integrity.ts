import type { RunManifest, Experiment, BaselineAnnotation } from './model.js';
import type { AnalysisResult } from './analysis.js';
import type { ModelNormalization } from './model-normalization.js';
import { reproducibilityChecks, type ReproducibilityEvidence, type ConfigurationChangeRecord } from './reproducibility.js';

export type IntegrityState = 'comparable' | 'comparable-with-caveats' | 'not-comparable';
export type CheckStatus = 'pass' | 'fail' | 'unverifiable';
export interface IntegrityCheck { name: string; status: CheckStatus; reason: string }
export interface IntegrityResult { state: IntegrityState; checks: IntegrityCheck[]; reasons: string[]; caveats: string[]; configurationDrift?: ConfigurationChangeRecord[]; configurationDifferences?: ConfigurationChangeRecord[] }
export interface CoverageThresholds { input: number; output: number }
const MINIMUM_COVERAGE_THRESHOLD = 0.8;
/** Changes greater than five percentage points are material. */
export const MODEL_SHARE_SHIFT_THRESHOLD_PP = 5;
// Avoid classifying a mathematically exact boundary as a shift due to floating-point rounding.
const SHARE_ROUNDING_TOLERANCE_PP = 1e-10;
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);
function check(name: string, pass: boolean | null, ok: string, failed: string, unverifiable: string): IntegrityCheck {
  return { name, status: pass === null ? 'unverifiable' : pass ? 'pass' : 'fail', reason: pass === null ? unverifiable : pass ? ok : failed };
}
function repoState(manifest: RunManifest): unknown { return [...manifest.startingState.repositories].sort((a, b) => a.name.localeCompare(b.name)); }
function modelSet(manifests: readonly RunManifest[], normalization?: ModelNormalization): string[] {
  return [...new Set(manifests.flatMap((manifest) => manifest.modelConfiguration.map((item) => {
    const normalized = normalization?.rules.find((rule) => rule.alias === item.model)?.canonical ?? item.model;
    return JSON.stringify([item.provider, normalized]);
  })))].sort();
}
export interface ModelShare { key: string; baselineCallPct: number | null; optimizedCallPct: number | null; baselineTokenPct: number | null; optimizedTokenPct: number | null }
/** Shares use observed calls and measured total tokens; originals remain in the analysis. */
export function modelShares(baseline: AnalysisResult, optimized: AnalysisResult): ModelShare[] {
  const keys = [...new Set([...baseline.models, ...optimized.models].map((row) => row.key))].sort();
  const percent = (numerator: number, denominator: number | null): number | null =>
    denominator === null || denominator === 0 ? null : numerator / denominator * 100;
  return keys.map((key) => {
    const before = baseline.models.find((row) => row.key === key);
    const after = optimized.models.find((row) => row.key === key);
    return { key,
      baselineCallPct: percent(before?.modelCalls ?? 0, baseline.total.modelCalls),
      optimizedCallPct: percent(after?.modelCalls ?? 0, optimized.total.modelCalls),
      baselineTokenPct: before && before.total.sum === null ? null : percent(before?.total.sum ?? 0, baseline.total.total.sum),
      optimizedTokenPct: after && after.total.sum === null ? null : percent(after?.total.sum ?? 0, optimized.total.total.sum),
    };
  });
}

/** Defaults are 80%; policy overrides may raise, but never lower, the threshold. */
export function coverageThresholds(value?: Partial<CoverageThresholds>): CoverageThresholds {
  const thresholds = { input: value?.input ?? MINIMUM_COVERAGE_THRESHOLD, output: value?.output ?? MINIMUM_COVERAGE_THRESHOLD };
  for (const [name, threshold] of Object.entries(thresholds)) {
    if (!Number.isFinite(threshold) || threshold < MINIMUM_COVERAGE_THRESHOLD || threshold > 1) {
      throw new Error(`Coverage threshold ${name} must meet the mandatory minimum of 80% (0.8) and cannot exceed 100% (1).`);
    }
  }
  return thresholds;
}
export function assessIntegrity(experiment: Experiment, baselineManifests: readonly (RunManifest | null)[], afterManifests: readonly (RunManifest | null)[], baseline: AnalysisResult, optimized: AnalysisResult, thresholds: CoverageThresholds = coverageThresholds(), normalization?: ModelNormalization, baselineAnnotation?: BaselineAnnotation | null, evidence?: ReproducibilityEvidence): IntegrityResult {
  const configuredThresholds = coverageThresholds(thresholds);
  const checks: IntegrityCheck[] = [];
  const before = baselineManifests.filter((item): item is RunManifest => item !== null);
  const after = afterManifests.filter((item): item is RunManifest => item !== null);
  const haveAllManifests = before.length === baselineManifests.length && before.length > 0 && after.length === afterManifests.length && after.length > 0;
  checks.push(check('manifest-availability', haveAllManifests, 'All required before/after run manifests are present.', 'One or more manifests are missing.', 'No before or optimized run manifest is available.'));
  const reproducibility = [...before, ...after].some((item) => item.reproducibility !== undefined)
    ? reproducibilityChecks(experiment, baselineManifests, afterManifests, evidence) : undefined;
  if (reproducibility) checks.push(...reproducibility.checks);
  const annotationMatches = !baselineAnnotation || baselineAnnotation.baselineId === experiment.baselineId;
  checks.push(check('baseline-annotation-id', annotationMatches, 'Baseline annotation matches the experiment or is absent.', 'Baseline annotation ID differs from the experiment.', 'Baseline annotation identity is unavailable.'));
  checks.push(check('baseline-provisional', !baselineAnnotation?.provisional, 'Baseline is not marked provisional.', 'Baseline annotation marks this baseline provisional.', 'Baseline provisional status is unavailable.'));
  const fileManifestsAvailable = haveAllManifests ? [...before, ...after].every((item) => item.fileManifestAvailable) : null;
  checks.push(check('file-manifest-availability', fileManifestsAvailable, 'Full file manifests are available for all runs.', 'One or more before/after runs are missing a full file manifest.', 'Full file manifest availability cannot be verified.'));
  const expectedBefore = [...experiment.executionIds.before].sort(); const actualBefore = [...baseline.executionIds].sort();
  const expectedAfter = [...experiment.executionIds.after].sort(); const actualAfter = [...optimized.executionIds].sort();
  const declared = [...experiment.executionIds.before, ...experiment.executionIds.after];
  const overlap = declared.length !== new Set(declared).size || baseline.executionIds.some((id) => optimized.executionIds.includes(id));
  const exactScope = !overlap && expectedBefore.length > 0 && expectedAfter.length > 0 && same(expectedBefore, actualBefore) && same(expectedAfter, actualAfter);
  checks.push(check('execution-id-scope', exactScope, 'Both execution ID sets exactly match the experiment.', 'Before/after execution IDs overlap, are missing, or differ from the experiment.', 'Execution IDs are unavailable to verify scope.'));
  const matchManifests = (ids: readonly string[], manifests: readonly (RunManifest | null)[]): boolean =>
    ids.length === manifests.length && ids.every((id, index) => manifests[index]?.executionId === id);
  const manifestIdsMatch = matchManifests(baseline.executionIds, baselineManifests) && matchManifests(experiment.executionIds.after, afterManifests);
  checks.push(check('manifest-execution-ids', manifestIdsMatch, 'Each manifest belongs to its run.', 'A manifest is missing or its execution ID does not match its run.', 'Manifest execution IDs are unavailable.'));
  const afterTelemetry = optimized.recordCount > 0 && experiment.executionIds.after.every((id) => optimized.workflows.some((row) => row.key === id));
  checks.push(check('after-telemetry', afterTelemetry, 'Telemetry exists for every after run.', 'After-run telemetry is missing.', 'After-run telemetry cannot be verified.'));
  const jiraPass = before.length && after.length ? before.every((item) => item.jiraKey === before[0]!.jiraKey) && after.every((item) => item.jiraKey === before[0]!.jiraKey || item.approvedEquivalentTask !== undefined) : null;
  checks.push(check('jira-or-approved-equivalent', jiraPass, 'Same Jira or explicitly approved equivalent.', 'Jira scope differs without approved equivalence.', 'Manifest data is required to establish Jira equivalence.'));
  const workflowPass = before.length && after.length && [...before, ...after].every((item) => item.completedThrough !== null) ? [...before, ...after].every((item) => same(item.workflowStages, before[0]!.workflowStages) && item.completedThrough === before[0]!.completedThrough) && same(experiment.workflowScope, before[0]!.workflowStages) : null;
  checks.push(check('workflow-stages', workflowPass, 'Workflow stages and completion boundary match the baseline and experiment scope.', 'Workflow stage scope or completedThrough differs.', 'Workflow-stage data is missing.'));
  const acceptancePass = before.length && after.length ? [...before, ...after].every((item) => same(item.acceptanceCriteria, before[0]!.acceptanceCriteria)) : null;
  checks.push(check('acceptance-criteria', acceptancePass, 'Acceptance criteria match.', 'Acceptance criteria differ.', 'Acceptance-criteria data is missing.'));
  const scopePass = before.length && after.length ? [...before, ...after].every((item) => same(item.agentScope, before[0]!.agentScope)) : null;
  checks.push(check('agent-scope', scopePass, 'Agent scope matches.', 'Agent scope differs.', 'Agent-scope data is missing.'));
  const repoPass = before.length && after.length ? [...before, ...after].every((item) => same(repoState(item), repoState(before[0]!))) : null;
  checks.push(check('starting-repository-state', repoPass, 'Starting repository commits and dirty states match.', 'Starting repository state differs.', 'Repository state is missing.'));
  const configPass = before.length && after.length ? before.every((item) => item.configurationFingerprint !== null && item.configurationFingerprint === experiment.configurationFingerprints.before) && after.every((item) => item.configurationFingerprint !== null && item.configurationFingerprint === experiment.configurationFingerprints.after) : null;
  checks.push(check('configuration-snapshots', configPass, 'Run configuration fingerprints match the experiment declarations.', 'Configuration fingerprints are absent or inconsistent.', 'Configuration snapshot evidence is unavailable.'));
  const modelsKnown = haveAllManifests;
  const beforeModels = modelSet(before, normalization); const afterModels = modelSet(after, normalization);
  const shares = modelShares(baseline, optimized);
  const v2 = reproducibility !== undefined;
  const incompleteTotal = !baseline.total.total.complete || !optimized.total.total.complete;
  const shifted = shares.some((share) =>
    (share.baselineCallPct !== null && share.optimizedCallPct !== null && Math.abs(share.baselineCallPct - share.optimizedCallPct) > MODEL_SHARE_SHIFT_THRESHOLD_PP + SHARE_ROUNDING_TOLERANCE_PP) ||
    ((!v2 || !incompleteTotal) && share.baselineTokenPct !== null && share.optimizedTokenPct !== null && Math.abs(share.baselineTokenPct - share.optimizedTokenPct) > MODEL_SHARE_SHIFT_THRESHOLD_PP + SHARE_ROUNDING_TOLERANCE_PP));
  // With no measured token distribution, attribution cannot be established; both measured-zero totals are the sole exception.
  const tokenSharesUnverifiable = shares.some((share) => share.baselineTokenPct === null || share.optimizedTokenPct === null) &&
    !(baseline.total.total.sum === 0 && optimized.total.total.sum === 0);
  const modelSame = modelsKnown && same(beforeModels, afterModels) && same(baseline.models.map((row) => row.key).sort(), optimized.models.map((row) => row.key).sort()) && !shifted;
  checks.push(check('model-distribution', modelsKnown ? modelSame : null, 'Model configuration and observed distributions match after explicit normalization.', 'Model configuration differs or call/token share shifted by more than five percentage points; differences are not attributable.', 'Model configuration or observed distribution is unavailable.'));
  checks.push(check('model-token-share-coverage', !tokenSharesUnverifiable, 'Model token shares are available.', 'Model token shares cannot be verified; attribution is not supported.', 'Model token share coverage is unavailable.'));
  const callsExist = baseline.total.modelCalls > 0 && optimized.total.modelCalls > 0;
  const inputCoverage = callsExist ? [baseline.total.input.measuredCount / baseline.total.modelCalls, optimized.total.input.measuredCount / optimized.total.modelCalls] : null;
  const outputCoverage = callsExist ? [baseline.total.output.measuredCount / baseline.total.modelCalls, optimized.total.output.measuredCount / optimized.total.modelCalls] : null;
  const coveragePass = inputCoverage && outputCoverage ? inputCoverage.every((value) => value >= configuredThresholds.input) && outputCoverage.every((value) => value >= configuredThresholds.output) : null;
  checks.push(check('telemetry-coverage', coveragePass, `Input/output coverage meets configured thresholds (${configuredThresholds.input}/${configuredThresholds.output}).`, `Input/output coverage falls below configured thresholds (${configuredThresholds.input}/${configuredThresholds.output}).`, 'Measured token coverage cannot be calculated.'));
  const measuredFields = ['input', 'output', 'total', 'cacheRead', 'cacheWrite', 'reasoning'] as const;
  const partial = [baseline, optimized].some((analysis) => [analysis.total, ...analysis.agents, ...analysis.models].some((row) =>
    measuredFields.some((field) => row[field].measuredCount > 0 && row[field].unavailableCount > 0)));
  checks.push(check('measurement-completeness', !partial, 'Available metrics are completely measured.', 'Partial measurements permit observed differences only.', 'Measurement completeness is unavailable.'));
  const reasons = checks.filter((item) => item.status !== 'pass').map((item) => `${item.name}: ${item.reason}`);
  const caveats: string[] = [];
  if (checks.some((item) => item.status === 'fail' && !['model-distribution', 'model-token-share-coverage', 'telemetry-coverage', 'measurement-completeness', 'baseline-provisional', 'file-manifest-availability', 'quality-evidence'].includes(item.name))) caveats.push(...checks.filter((item) => item.status === 'fail' && !['model-distribution', 'model-token-share-coverage', 'telemetry-coverage', 'measurement-completeness', 'baseline-provisional', 'file-manifest-availability', 'quality-evidence'].includes(item.name)).map((item) => item.reason));
  if (checks.find((item) => item.name === 'quality-evidence')?.status === 'fail') caveats.push('Quality evidence indicates a regression.');
  if (baselineAnnotation?.provisional) caveats.push('Baseline annotation marks this baseline provisional.');
  if (fileManifestsAvailable === false) caveats.push('One or more before/after runs are missing a full file manifest.');
  if (tokenSharesUnverifiable) caveats.push('Model token shares cannot be verified.');
  if (partial) caveats.push('Partial measurement coverage: differences are not attributable to optimization.');
  if (checks.find((item) => item.name === 'telemetry-coverage')?.status === 'fail') caveats.push('Input/output coverage is below configured thresholds.');
  if (checks.find((item) => item.name === 'model-distribution')?.status === 'fail') caveats.push('Material model difference: observed token difference is not solely attributable to prompt/context changes.');
  if (before.some((item) => item.startingState.repositories.some((repository) => repository.dirty))) caveats.push('Baseline started from a dirty worktree; repository-state reproducibility is limited.');
  const unverifiable = checks.some((item) => item.status === 'unverifiable');
  const hardFailure = checks.some((item) => item.status === 'fail' && !['model-distribution', 'model-token-share-coverage', 'telemetry-coverage', 'measurement-completeness', 'baseline-provisional', 'file-manifest-availability', 'quality-evidence'].includes(item.name));
  const hasCaveat = checks.some((item) => item.status === 'fail') || caveats.length > 0;
  const state: IntegrityState = unverifiable || hardFailure ? 'not-comparable' : hasCaveat ? 'comparable-with-caveats' : 'comparable';
  return { state, checks, reasons, caveats, ...(reproducibility ? { configurationDrift: reproducibility.configurationDrift, configurationDifferences: reproducibility.configurationDifferences } : {}) };
}
