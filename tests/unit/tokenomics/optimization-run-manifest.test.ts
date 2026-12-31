import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunManifest } from '../../../src/tokenomics/optimization/model.js';
import { createBaselineAnnotation, createRunManifest, loadBaselineAnnotation, loadRunManifest } from '../../../src/tokenomics/optimization/run-manifest.js';

// Synthetic metadata only.
const manifest: RunManifest = { executionId: 'run-a', jiraKey: 'SYN-1', workflowStages: ['verify'], completedThrough: 'verify',
  acceptanceCriteria: ['criterion'], agentScope: ['agent'], startingState: { repositories: [{ name: 'repo', commit: 'abc', dirty: false }] },
  configurationFingerprint: null, fileManifestAvailable: false, modelConfiguration: [], quality: null };

describe('run manifests and baseline annotations', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'manifest-synthetic-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('creates and loads immutable manifests and separate annotations without modifying a baseline', () => {
    mkdirSync(join(dir, 'baselines'));
    const baseline = join(dir, 'baselines', 'baseline.json');
    writeFileSync(baseline, '{"synthetic":true}');
    createRunManifest(dir, manifest);
    const annotation = { baselineId: 'baseline', provisional: true, limitations: ['synthetic'] };
    createBaselineAnnotation(dir, annotation);
    expect(loadRunManifest(dir, 'run-a')).toEqual(manifest);
    expect(loadBaselineAnnotation(dir, 'baseline')).toEqual(annotation);
    expect(() => createRunManifest(dir, manifest)).toThrow();
    expect(() => createBaselineAnnotation(dir, annotation)).toThrow();
    expect(readFileSync(baseline, 'utf8')).toBe('{"synthetic":true}');
  });

  it('rejects invalid manifests, duplicate JSON keys and ID mismatches', () => {
    expect(() => createRunManifest(dir, { ...manifest, startingState: { repositories: [manifest.startingState.repositories[0], manifest.startingState.repositories[0]] } })).toThrow(/Duplicate repository/);
    const path = createRunManifest(dir, manifest);
    writeFileSync(path, '{"quality":null,"quality":null}');
    expect(() => loadRunManifest(dir, 'run-a')).toThrow(/Duplicate JSON key/);
    writeFileSync(path, JSON.stringify({ ...manifest, executionId: 'run-b' }));
    expect(() => loadRunManifest(dir, 'run-a')).toThrow(/does not match/);
    expect(() => createBaselineAnnotation(dir, { baselineId: '../unsafe', provisional: true, limitations: [] })).toThrow(/Invalid name/);
  });
});
