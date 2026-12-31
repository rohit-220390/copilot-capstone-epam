import { readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { assertSnapshotName } from '../execution-store.js';
import type { Experiment, ExperimentResult } from './model.js';
import { createJson, modelConfiguration, nullableString, object, readJson, recordPath, string, stringArray, updateJson } from './json-store.js';
import { loadSnapshot } from './config-snapshot.js';
import { loadRunManifest } from './run-manifest.js';

const categories = ['orchestrator-context', 'agent-instruction', 'prompt', 'skill-loading', 'context-handoff', 'agent-delegation', 'redundant-model-calls'];
const statuses = ['draft', 'running', 'completed', 'abandoned'];

export interface ExperimentValidationOptions { requireComparisonMode?: boolean; rootRoles?: ReadonlyMap<string, string> }
export function validateExperiment(value: unknown, options: ExperimentValidationOptions = {}): Experiment {
  const item = object(value, 'experiment', ['experimentId', 'name', 'description', 'baselineId', 'target', 'category', 'configurationFingerprints', 'executionIds', 'modelConfiguration', 'workflowScope', 'status', 'createdAt', 'results'], ['comparisonMode', 'intendedConfigurationChanges']);
  assertSnapshotName(string(item.experimentId, 'experimentId'));
  assertSnapshotName(string(item.baselineId, 'baselineId'));
  if (options.requireComparisonMode && item.comparisonMode === undefined) throw new Error('New experiments must declare comparisonMode.');
  if (item.comparisonMode !== undefined && item.comparisonMode !== 'legacy' && item.comparisonMode !== 'v2') throw new Error('comparisonMode must be legacy or v2.');
  string(item.name, 'name'); string(item.description, 'description'); string(item.createdAt, 'createdAt');
  const target = object(item.target, 'target', ['type', 'name']);
  if (target.type !== 'agent' && target.type !== 'workflow') throw new Error('target.type must be agent or workflow.');
  string(target.name, 'target.name');
  if (typeof item.category !== 'string' || !categories.includes(item.category)) throw new Error('Invalid experiment category.');
  if (typeof item.status !== 'string' || !statuses.includes(item.status)) throw new Error('Invalid experiment status.');
  const fingerprints = object(item.configurationFingerprints, 'configurationFingerprints', ['before', 'after']);
  nullableString(fingerprints.before, 'configurationFingerprints.before'); nullableString(fingerprints.after, 'configurationFingerprints.after');
  const ids = object(item.executionIds, 'executionIds', ['before', 'after']);
  stringArray(ids.before, 'executionIds.before'); stringArray(ids.after, 'executionIds.after');
  const before = ids.before as string[]; const after = ids.after as string[];
  for (const id of [...before, ...after]) assertSnapshotName(id);
  if (new Set([...before, ...after]).size !== before.length + after.length) throw new Error('Duplicate or overlapping execution IDs.');
  modelConfiguration(item.modelConfiguration); stringArray(item.workflowScope, 'workflowScope');
  if (item.intendedConfigurationChanges !== undefined) {
    stringArray(item.intendedConfigurationChanges, 'intendedConfigurationChanges');
    const changes = item.intendedConfigurationChanges as string[];
    for (const change of changes) {
      const match = /^([A-Za-z0-9_-]+):(.+)$/.exec(change);
      if (!match || match[2]!.includes('\\') || match[2]!.split('/').some((part) => !part || part === '.' || part === '..') || /[\x00-\x1f]/.test(match[2]!)) throw new Error('Invalid intended configuration change.');
      const root = match[1]!;
      if (root !== 'settings' && root !== 'declared' && options.rootRoles && options.rootRoles.get(root) !== 'orchestrator') throw new Error(`Intended changes are limited to orchestrator configuration; "${root}" is not an orchestrator root.`);
    }
    if (new Set(changes).size !== changes.length) throw new Error('Duplicate intended configuration change.');
  }
  if (!Array.isArray(item.results)) throw new Error('results must be an array.');
  const seen = new Set<string>();
  for (const result of item.results) {
    const entry = object(result, 'result', ['resultId', 'reportId', 'createdAt'], ['integrityState']);
    const resultId = string(entry.resultId, 'resultId'); assertSnapshotName(resultId);
    assertSnapshotName(string(entry.reportId, 'reportId')); string(entry.createdAt, 'result.createdAt');
    if (entry.integrityState !== undefined && (typeof entry.integrityState !== 'string' || !['comparable', 'comparable-with-caveats', 'not-comparable'].includes(entry.integrityState))) throw new Error('Invalid result integrityState.');
    if (seen.has(resultId)) throw new Error('Duplicate result ID.');
    seen.add(resultId);
  }
  return value as Experiment;
}

export class ExperimentStore {
  constructor(private readonly dataDir: string) {}

  private validateStored(value: unknown, requireComparisonMode = false): Experiment {
    const experiment = validateExperiment(value, { requireComparisonMode });
    if (experiment.comparisonMode !== 'v2') return experiment;
    const changes = experiment.intendedConfigurationChanges ?? [];
    if (!changes.some((change) => !change.startsWith('settings:') && !change.startsWith('declared:'))) return experiment;
    const roles = new Map<string, string>();
    for (const id of [...experiment.executionIds.before, ...experiment.executionIds.after]) {
      const manifest = loadRunManifest(this.dataDir, id);
      if (!manifest.reproducibility) throw new Error(`Cannot validate intended-change roles without reproducibility evidence for ${id}.`);
      const snapshot = loadSnapshot(this.dataDir, manifest.reproducibility.launchSnapshotId);
      for (const root of snapshot.roots) {
        const existing = roles.get(root.name);
        if (existing !== undefined && existing !== root.role) throw new Error(`Conflicting roles for snapshot root "${root.name}".`);
        roles.set(root.name, root.role);
      }
    }
    return validateExperiment(experiment, { requireComparisonMode, rootRoles: roles });
  }

  create(experiment: Experiment): string {
    const validated = this.validateStored(experiment, true);
    if (validated.comparisonMode !== 'v2') throw new Error('New experiments must use v2 comparison mode; legacy mode is reserved for historical comparisons.');
    const path = recordPath(this.dataDir, 'experiments', experiment.experimentId);
    createJson(path, experiment);
    return path;
  }

  load(id: string): Experiment {
    const experiment = this.validateStored(readJson(recordPath(this.dataDir, 'experiments', id)));
    if (experiment.experimentId !== id) throw new Error(`Experiment ID does not match file name: ${id}.`);
    return experiment;
  }

  list(): Experiment[] {
    let names: string[];
    try { names = readdirSync(dirname(recordPath(this.dataDir, 'experiments', 'placeholder'))); }
    catch (error: unknown) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
    return names.filter((name) => name.endsWith('.json')).sort().map((name) => this.load(name.slice(0, -5)));
  }

  private change(id: string, change: (experiment: Experiment) => Experiment): Experiment {
    return updateJson(recordPath(this.dataDir, 'experiments', id), (value) => {
      const experiment = this.validateStored(value);
      if (experiment.experimentId !== id) throw new Error(`Experiment ID does not match file name: ${id}.`);
      return experiment;
    }, (experiment) => this.validateStored(change(experiment)));
  }

  addRun(id: string, side: 'before' | 'after', executionId: string): Experiment {
    if (side !== 'before' && side !== 'after') throw new Error('Side must be before or after.');
    return this.change(id, (experiment) => ({ ...experiment, executionIds: { ...experiment.executionIds, [side]: [...experiment.executionIds[side], executionId] } }));
  }

  setStatus(id: string, status: Experiment['status']): Experiment {
    return this.change(id, (experiment) => ({ ...experiment, status }));
  }

  addResult(id: string, result: ExperimentResult): Experiment {
    return this.change(id, (experiment) => ({ ...experiment, results: [...experiment.results, result] }));
  }
}
