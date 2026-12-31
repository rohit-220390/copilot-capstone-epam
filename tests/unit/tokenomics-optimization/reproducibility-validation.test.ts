import { validateRunManifest } from '../../../src/tokenomics/optimization/run-manifest.js';
import { validateExperiment } from '../../../src/tokenomics/optimization/experiment-store.js';
import type { Experiment, Reproducibility, RunManifest } from '../../../src/tokenomics/optimization/model.js';

const block = (): Reproducibility => ({
  baselineId: null, launchSnapshotId: 'launch', completionSnapshotId: 'completion', launchSnapshotSha256: 'b'.repeat(64), completionSnapshotSha256: 'c'.repeat(64),
  startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T01:00:00Z',
  finalState: { repositories: [{ name: 'repo', commit: 'abc', dirty: false }] },
  agentMappingSha256: null, modelNormalizationSha256: null,
  telemetryFile: { name: 'telemetry.jsonl', sha256: 'a'.repeat(64) },
  testEvidence: [{ command: 'test', exitCode: 0, passed: 1, failed: 0 }],
  acceptance: { met: 1, total: 1 }, codeReview: { verdict: 'approved', blockingFindings: 0 },
  delivery: { draftPr: 'created', humanReview: 'pending', merge: 'not-merged' },
  approvals: [{ gate: 'test', decision: 'approved', waitMs: null }], externalBlockers: [],
});
const manifest = (): RunManifest => ({
  executionId: 'run', jiraKey: 'TEST-1', workflowStages: ['plan'], completedThrough: 'plan',
  acceptanceCriteria: [], agentScope: [], startingState: { repositories: [] }, configurationFingerprint: null,
  fileManifestAvailable: true, modelConfiguration: [], quality: null,
});
const experiment = (): Experiment => ({
  experimentId: 'experiment', name: 'name', description: 'description', baselineId: 'base',
  target: { type: 'workflow', name: 'workflow' }, category: 'prompt',
  configurationFingerprints: { before: null, after: null }, executionIds: { before: [], after: [] },
  modelConfiguration: [], workflowScope: [], status: 'draft', createdAt: '2026-01-01T00:00:00Z', results: [],
});
describe('reproducibility validation', () => {
  it('accepts legacy manifests and complete optional evidence', () => {
    expect(validateRunManifest(manifest())).toEqual(manifest());
    const value = { ...manifest(), reproducibility: block() };
    expect(validateRunManifest(value)).toEqual(value);
  });
  it.each([
    ['missing field', (v: any) => { delete v.delivery; }],
    ['unknown field', (v: any) => { v.extra = true; }],
    ['reversed window', (v: any) => { v.endedAt = '2025-01-01T00:00:00Z'; }],
    ['invalid date', (v: any) => { v.startedAt = '2026-02-30T00:00:00Z'; }],
    ['missing timezone', (v: any) => { v.startedAt = '2026-01-01T00:00:00'; }],
    ['unsafe snapshot', (v: any) => { v.launchSnapshotId = '../launch'; }],
    ['unsafe telemetry path', (v: any) => { v.telemetryFile.name = 'dir/file'; }],
    ['missing snapshot hash', (v: any) => { delete v.launchSnapshotSha256; }],
    ['bad snapshot hash', (v: any) => { v.completionSnapshotSha256 = 'bad'; }],
    ['bad telemetry hash', (v: any) => { v.telemetryFile.sha256 = 'hash'; }],
    ['bad mapping hash', (v: any) => { v.agentMappingSha256 = 'hash'; }],
    ['fractional count', (v: any) => { v.testEvidence[0].failed = 0.5; }],
    ['negative count', (v: any) => { v.codeReview.blockingFindings = -1; }],
    ['invalid acceptance', (v: any) => { v.acceptance.met = 2; }],
    ['invalid delivery', (v: any) => { v.delivery.merge = 'unknown'; }],
    ['duplicate repositories', (v: any) => { v.finalState.repositories.push(v.finalState.repositories[0]); }],
    ['invalid approval', (v: any) => { v.approvals[0].waitMs = -1; }],
  ])('rejects %s', (_name, mutate) => {
    const evidence = block(); mutate(evidence);
    expect(() => validateRunManifest({ ...manifest(), reproducibility: evidence })).toThrow();
  });
  it('validates intended change identifiers without changing legacy experiments', () => {
    expect(validateExperiment(experiment())).toEqual(experiment());
    expect(validateExperiment({ ...experiment(), intendedConfigurationChanges: ['root:dir/file', 'settings:key', 'declared:key'] }).intendedConfigurationChanges).toHaveLength(3);
    expect(() => validateExperiment({ ...experiment(), intendedConfigurationChanges: ['tooling:src/tokenomics/comparison.ts'] }, { rootRoles: new Map([['tooling', 'tooling']]) })).toThrow(/orchestrator configuration/);
    expect(validateExperiment({ ...experiment(), intendedConfigurationChanges: ['sdlc:.github/agents/example.md'] }, { rootRoles: new Map([['sdlc', 'orchestrator']]) }).intendedConfigurationChanges).toEqual(['sdlc:.github/agents/example.md']);
    for (const change of ['plain', 'root:../file', 'root:/absolute', 'root:a\\b', 'root:', ':file']) {
      expect(() => validateExperiment({ ...experiment(), intendedConfigurationChanges: [change] })).toThrow();
    }
    expect(() => validateExperiment(experiment(), { requireComparisonMode: true })).toThrow(/comparisonMode/);
    expect(validateExperiment({ ...experiment(), comparisonMode: 'v2' }, { requireComparisonMode: true }).comparisonMode).toBe('v2');
  });
});
