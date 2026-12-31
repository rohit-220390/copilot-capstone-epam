import { assertSnapshotName } from '../execution-store.js';
import type { BaselineAnnotation, RunManifest } from './model.js';
import { bool, createJson, modelConfiguration, nullableString, object, readJson, recordPath, string, stringArray } from './json-store.js';

function integer(value: unknown, label: string, nonnegative = true): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || (nonnegative && value < 0)) throw new Error(`${label} must be ${nonnegative ? 'a non-negative ' : 'an '}integer.`);
  return value;
}
function nullableInteger(value: unknown, label: string): void { if (value !== null) integer(value, label); }
function sha256(value: unknown, label: string): void {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error(`${label} must be a lowercase SHA-256 digest.`);
}
function nullableSha256(value: unknown, label: string): void { if (value !== null) sha256(value, label); }
function timestamp(value: unknown, label: string): number {
  const text = string(value, label);
  // Require an explicit timezone rather than letting Date.parse use local time.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(text)) throw new Error(`${label} must be an ISO timestamp.`);
  const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)!;
  const year = Number(date[1]); const month = Number(date[2]); const day = Number(date[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1]!) throw new Error(`${label} must be an ISO timestamp.`);
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) throw new Error(`${label} must be an ISO timestamp.`);
  return parsed;
}
function repositories(value: unknown, label: string): void {
  const state = object(value, label, ['repositories']);
  if (!Array.isArray(state.repositories)) throw new Error(`${label}.repositories must be an array.`);
  const names = new Set<string>();
  for (const value of state.repositories) {
    const repository = object(value, 'repository', ['name', 'commit', 'dirty']);
    const name = string(repository.name, 'repository.name'); string(repository.commit, 'repository.commit'); bool(repository.dirty, 'repository.dirty');
    if (names.has(name)) throw new Error('Duplicate repository name.');
    names.add(name);
  }
}
function validateReproducibility(value: unknown): void {
  const item = object(value, 'reproducibility', ['baselineId', 'launchSnapshotId', 'completionSnapshotId', 'launchSnapshotSha256', 'completionSnapshotSha256', 'startedAt', 'endedAt', 'finalState', 'agentMappingSha256', 'modelNormalizationSha256', 'telemetryFile', 'testEvidence', 'acceptance', 'codeReview', 'delivery', 'approvals', 'externalBlockers']);
  if (item.baselineId !== null) assertSnapshotName(string(item.baselineId, 'baselineId'));
  assertSnapshotName(string(item.launchSnapshotId, 'launchSnapshotId'));
  assertSnapshotName(string(item.completionSnapshotId, 'completionSnapshotId'));
  sha256(item.launchSnapshotSha256, 'launchSnapshotSha256'); sha256(item.completionSnapshotSha256, 'completionSnapshotSha256');
  if (timestamp(item.endedAt, 'endedAt') < timestamp(item.startedAt, 'startedAt')) throw new Error('endedAt must not precede startedAt.');
  repositories(item.finalState, 'finalState');
  nullableSha256(item.agentMappingSha256, 'agentMappingSha256'); nullableSha256(item.modelNormalizationSha256, 'modelNormalizationSha256');
  const telemetry = object(item.telemetryFile, 'telemetryFile', ['name', 'sha256']);
  const name = string(telemetry.name, 'telemetryFile.name');
  if (name === '.' || name === '..' || /[\\/:\x00-\x1f]/.test(name)) throw new Error('telemetryFile.name must be a file name only.');
  sha256(telemetry.sha256, 'telemetryFile.sha256');
  if (!Array.isArray(item.testEvidence)) throw new Error('testEvidence must be an array.');
  for (const value of item.testEvidence) {
    const test = object(value, 'testEvidence item', ['command', 'exitCode', 'passed', 'failed']);
    string(test.command, 'testEvidence.command'); integer(test.exitCode, 'testEvidence.exitCode', false);
    nullableInteger(test.passed, 'testEvidence.passed'); nullableInteger(test.failed, 'testEvidence.failed');
  }
  if (item.acceptance !== null) {
    const acceptance = object(item.acceptance, 'acceptance', ['met', 'total']);
    if (integer(acceptance.met, 'acceptance.met') > integer(acceptance.total, 'acceptance.total')) throw new Error('acceptance.met exceeds total.');
  }
  if (item.codeReview !== null) {
    const review = object(item.codeReview, 'codeReview', ['verdict', 'blockingFindings']);
    string(review.verdict, 'codeReview.verdict'); integer(review.blockingFindings, 'codeReview.blockingFindings');
  }
  const delivery = object(item.delivery, 'delivery', ['draftPr', 'humanReview', 'merge']);
  for (const [key, choices] of Object.entries({ draftPr: ['created', 'not-created', 'unknown'], humanReview: ['pending', 'approved', 'rejected'], merge: ['not-merged', 'merged'] })) {
    if (typeof delivery[key] !== 'string' || !choices.includes(delivery[key] as string)) throw new Error(`Invalid delivery.${key}.`);
  }
  if (!Array.isArray(item.approvals)) throw new Error('approvals must be an array.');
  for (const value of item.approvals) {
    const approval = object(value, 'approval', ['gate', 'decision', 'waitMs']);
    string(approval.gate, 'approval.gate'); string(approval.decision, 'approval.decision'); nullableInteger(approval.waitMs, 'approval.waitMs');
  }
  stringArray(item.externalBlockers, 'externalBlockers');
}

export function validateRunManifest(value: unknown): RunManifest {
  const item = object(value, 'manifest', ['executionId', 'jiraKey', 'workflowStages', 'completedThrough', 'acceptanceCriteria', 'agentScope', 'startingState', 'configurationFingerprint', 'fileManifestAvailable', 'modelConfiguration', 'quality'], ['approvedEquivalentTask', 'reproducibility']);
  assertSnapshotName(string(item.executionId, 'executionId')); string(item.jiraKey, 'jiraKey');
  if (item.approvedEquivalentTask !== undefined) {
    const approval = object(item.approvedEquivalentTask, 'approvedEquivalentTask', ['approvedBy', 'reason']);
    string(approval.approvedBy, 'approvedBy'); string(approval.reason, 'reason');
  }
  stringArray(item.workflowStages, 'workflowStages'); nullableString(item.completedThrough, 'completedThrough');
  stringArray(item.acceptanceCriteria, 'acceptanceCriteria'); stringArray(item.agentScope, 'agentScope');
  repositories(item.startingState, 'startingState');
  if (item.reproducibility !== undefined) validateReproducibility(item.reproducibility);
  nullableString(item.configurationFingerprint, 'configurationFingerprint'); bool(item.fileManifestAvailable, 'fileManifestAvailable');
  modelConfiguration(item.modelConfiguration);
  if (item.quality !== null) {
    const quality = object(item.quality, 'quality', ['acceptanceCriteriaCompletion', 'testResults', 'codeReviewOutcome', 'workflowCompletion', 'humanReviewStatus']);
    for (const [key, value] of Object.entries(quality)) nullableString(value, `quality.${key}`);
  }
  return value as RunManifest;
}

export function validateBaselineAnnotation(value: unknown): BaselineAnnotation {
  const item = object(value, 'baseline annotation', ['baselineId', 'provisional', 'limitations']);
  assertSnapshotName(string(item.baselineId, 'baselineId'));
  bool(item.provisional, 'provisional'); stringArray(item.limitations, 'limitations');
  return value as BaselineAnnotation;
}

export function createRunManifest(dataDir: string, manifest: RunManifest): string {
  validateRunManifest(manifest);
  const path = recordPath(dataDir, 'manifests', manifest.executionId);
  createJson(path, manifest);
  return path;
}
export function loadRunManifest(dataDir: string, executionId: string): RunManifest {
  const manifest = validateRunManifest(readJson(recordPath(dataDir, 'manifests', executionId)));
  if (manifest.executionId !== executionId) throw new Error(`Manifest ID does not match file name: ${executionId}.`);
  return manifest;
}
export function createBaselineAnnotation(dataDir: string, annotation: BaselineAnnotation): string {
  validateBaselineAnnotation(annotation);
  const path = recordPath(dataDir, 'baseline-annotations', annotation.baselineId);
  createJson(path, annotation);
  return path;
}
export function loadBaselineAnnotation(dataDir: string, baselineId: string): BaselineAnnotation {
  const annotation = validateBaselineAnnotation(readJson(recordPath(dataDir, 'baseline-annotations', baselineId)));
  if (annotation.baselineId !== baselineId) throw new Error(`Baseline annotation ID does not match file name: ${baselineId}.`);
  return annotation;
}
