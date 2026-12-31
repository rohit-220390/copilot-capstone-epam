import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExperimentStore } from '../../../src/tokenomics/optimization/experiment-store.js';
import type { Experiment } from '../../../src/tokenomics/optimization/model.js';

// Synthetic metadata only.
function experiment(): Experiment {
  return { experimentId: 'synthetic', comparisonMode: 'v2', name: 'Synthetic', description: 'Synthetic test', baselineId: 'baseline',
    target: { type: 'workflow', name: 'sample' }, category: 'context-handoff',
    configurationFingerprints: { before: 'a', after: null }, executionIds: { before: ['run-a'], after: [] },
    modelConfiguration: [{ provider: null, model: 'model-a' }], workflowScope: ['sample'], status: 'draft',
    createdAt: '2026-01-01T00:00:00Z', results: [] };
}

describe('ExperimentStore', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'experiment-synthetic-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('creates, lists and atomically updates without losing results', () => {
    const store = new ExperimentStore(dir);
    expect(store.list()).toEqual([]);
    const path = store.create(experiment());
    store.addResult('synthetic', { resultId: 'result-a', reportId: 'report-a', createdAt: 'now' });
    store.addRun('synthetic', 'after', 'run-b');
    store.setStatus('synthetic', 'running');
    expect(store.list()).toEqual([store.load('synthetic')]);
    expect(store.load('synthetic')).toMatchObject({ status: 'running', executionIds: { before: ['run-a'], after: ['run-b'] }, results: [{ resultId: 'result-a' }] });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(store.load('synthetic'));
    expect(readdirSync(join(dir, 'experiments'))).toEqual(['synthetic.json']);
  });

  it('rejects duplicate creation, unsafe IDs, overlapping runs and duplicate results without modifying the record', () => {
    const store = new ExperimentStore(dir);
    const path = store.create(experiment());
    const original = readFileSync(path, 'utf8');
    expect(() => store.create(experiment())).toThrow();
    expect(() => store.load('../escape')).toThrow(/Invalid name/);
    expect(() => store.addRun('synthetic', 'after', 'run-a')).toThrow(/overlapping/);
    expect(readFileSync(path, 'utf8')).toBe(original);
    store.addResult('synthetic', { resultId: 'one', reportId: 'report', createdAt: 'now' });
    expect(() => store.addResult('synthetic', { resultId: 'one', reportId: 'report', createdAt: 'now' })).toThrow(/Duplicate result/);
    expect(store.load('synthetic').results).toHaveLength(1);
    expect(readdirSync(join(dir, 'experiments'))).toEqual(['synthetic.json']);
  });

  it('requires v2 for new experiments while loading historical mode-less records', () => {
    const store = new ExperimentStore(dir);
    const current = experiment();
    const { comparisonMode: _comparisonMode, ...historical } = current;
    expect(() => store.create({ ...current, comparisonMode: 'legacy' })).toThrow(/reserved for historical comparisons/);
    expect(() => store.create(historical)).toThrow(/must declare comparisonMode/);
    const path = store.create(current);
    const historicalWithLegacyChange = { ...historical, intendedConfigurationChanges: ['tooling:tool.md'] };
    writeFileSync(path, JSON.stringify(historicalWithLegacyChange));
    expect(store.load('synthetic')).toEqual(historicalWithLegacyChange);
  });

  it('rejects corrupt, duplicate-key, mismatched and locked records', () => {
    const store = new ExperimentStore(dir);
    const path = store.create(experiment());
    writeFileSync(path, '{');
    expect(() => store.load('synthetic')).toThrow(/Invalid JSON/);
    writeFileSync(path, '{"experimentId":"synthetic","experiment\\u0049d":"other"}');
    expect(() => store.load('synthetic')).toThrow(/Duplicate JSON key/);
    writeFileSync(path, JSON.stringify({ ...experiment(), experimentId: 'other' }));
    expect(() => store.load('synthetic')).toThrow(/does not match/);
    writeFileSync(path, JSON.stringify(experiment()));
    writeFileSync(`${path}.lock`, '');
    expect(() => store.setStatus('synthetic', 'running')).toThrow();
    expect(store.load('synthetic').status).toBe('draft');
    expect(existsSync(`${path}.lock`)).toBe(true);
  });
});
