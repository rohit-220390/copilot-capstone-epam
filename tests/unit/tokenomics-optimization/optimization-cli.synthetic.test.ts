import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { ExecutionStore, writeBaselineSnapshot } from '../../../src/tokenomics/execution-store.js';
import { parseTelemetryContent } from '../../../src/tokenomics/telemetry/telemetry-source.js';
import { normalizeSpan } from '../../../src/tokenomics/normalizer.js';
import type { SpanRecord } from '../../../src/tokenomics/model.js';
import { collectReproducibilityEvidence, reproducibilityChecks } from '../../../src/tokenomics/optimization/reproducibility.js';
import { loadRunManifest } from '../../../src/tokenomics/optimization/run-manifest.js';
import { captureSnapshot } from '../../../src/tokenomics/optimization/config-snapshot.js';
import type { Experiment, RunManifest } from '../../../src/tokenomics/optimization/model.js';
import { createConsolidatedReport, formatConsolidatedReport } from '../../../src/tokenomics/consolidated-report.js';

// Synthetic metadata and telemetry only.
function syntheticRecord(executionId: string, input: number): SpanRecord {
  const measurement = (value: number, attribute: string) => ({ status: 'measured' as const, value, attribute });
  const unavailable = (attribute: string) => ({ status: 'unavailable' as const, value: null, reason: 'missing' as const, attribute });
  return { schemaVersion: 2, recordId: `${executionId}:span`, executionId, jiraKey: 'SYNTHETIC-1', traceId: executionId, spanId: 'span', parentSpanId: null, operation: 'chat', spanName: 'chat',
    agentName: 'synthetic-agent', agentType: null, agentDisplayName: null, agentDisplayNameSource: null, conversationId: null, provider: 'synthetic-provider', requestModel: 'synthetic-model', responseModel: 'synthetic-model',
    toolName: null, startTime: '2026-01-01T00:00:00Z', endTime: null, durationMs: null, statusCode: 'ok',
    usage: { inputTokens: measurement(input, 'input'), outputTokens: measurement(10, 'output'), cacheReadInputTokens: measurement(0, 'cache-read'), cacheCreationInputTokens: unavailable('cache-create'), cacheWriteInputTokens: measurement(0, 'cache-write'), reasoningOutputTokens: unavailable('reasoning'), totalTokens: { status: 'derived', value: input + 10, derivedFrom: ['input', 'output'] } },
    observedAttributeKeys: [], droppedAttributeCount: 0, telemetry: { format: 'typed-span', sourceFile: 'synthetic.jsonl', serviceName: null, scopeName: null, ingestedAt: '2026-01-01T00:00:00Z' } };
}
function syntheticManifest(id: string, fingerprint: string): RunManifest {
  return { executionId: id, jiraKey: 'SYNTHETIC-1', workflowStages: ['PLAN'], completedThrough: 'PLAN', acceptanceCriteria: ['synthetic-criterion'], agentScope: ['synthetic-agent'],
    startingState: { repositories: [{ name: 'synthetic-repo', commit: 'synthetic-commit', dirty: false }] }, configurationFingerprint: fingerprint, fileManifestAvailable: true, modelConfiguration: [{ provider: 'synthetic-provider', model: 'synthetic-model' }], quality: null };
}
function syntheticExperiment(id: string, after: string): Experiment {
  return { experimentId: id, comparisonMode: 'legacy', name: 'Synthetic', description: 'Synthetic only', baselineId: 'synthetic-baseline', target: { type: 'workflow', name: 'synthetic-workflow' }, category: 'context-handoff',
    configurationFingerprints: { before: 'before', after: 'after' }, executionIds: { before: ['synthetic-before'], after: [after] }, modelConfiguration: [{ provider: 'synthetic-provider', model: 'synthetic-model' }], workflowScope: ['PLAN'], status: 'completed', createdAt: '2026-01-01T00:00:00Z', results: [] };
}
describe('Synthetic optimization CLI', () => {
  let root: string; let data: string; let reports: string;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'optimization-cli-synthetic-')); data = join(root, 'data'); reports = join(root, 'reports'); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });
  function run(...args: string[]) {
    const command = ['node_modules/tsx/dist/cli.mjs', 'src/tokenomics/optimization/optimization-cli.ts', ...args, '--data-dir', data, '--reports-dir', reports];
    const result = spawnSync(process.execPath, command, { encoding: 'utf8' });
    if (result.error) throw result.error;
    if (process.env.SYNTHETIC_CLI_TRACE === '1') {
      const interesting = result.stdout.split(/\r?\n/).filter((line) => /Created |Integrity:|Baseline limitation:|JSON report:|"state":/.test(line)).slice(0, 4);
      console.info(`$ node ${command.map((arg) => JSON.stringify(arg)).join(' ')}\nexit ${result.status}\n${interesting.join('\n') || result.stderr.trim().split(/\r?\n/)[0] || result.stdout.trim().split(/\r?\n/)[0]}`);
    }
    return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
  }
  function fixture(name: string, value: unknown): string { const path = join(root, name); writeFileSync(path, JSON.stringify(value)); return path; }
  it('creates and reopens a consolidated report without a comparison, preserving unavailable evidence', () => {
    new ExecutionStore(data).append([syntheticRecord('synthetic-run', 100)]);
    const evidence = fixture('evidence.json', {
      executionId: 'synthetic-run',
      tests: [{ id: 'unit', outcome: 'pass', provenance: 'synthetic test result', exitCode: 0, passed: 1, failed: 0 }],
      acceptance: [{ id: 'AC-1', outcome: 'fail', provenance: 'synthetic review' }],
    });
    const pauses = fixture('pauses.json', [{ startedAt: '2026-01-01T00:10:00Z', endedAt: '2026-01-01T00:20:00Z', provenance: 'synthetic pause' }]);
    const result = run('consolidate', '--execution-id', 'synthetic-run', '--report', 'v1', '--evidence', evidence,
      '--started-at', '2026-01-01T00:00:00Z', '--ended-at', '2026-01-01T01:00:00Z', '--pauses', pauses);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Model breakdown:');
    expect(result.stdout).toContain('Overall: failed; unavailable evidence: true');
    const stored = JSON.parse(readFileSync(join(reports, 'v1.json'), 'utf8'));
    expect(stored).toMatchObject({
      comparison: null, analysis: { total: { input: { sum: 100, measuredCount: 1 } } },
      duration: { elapsedMs: 3600000, suppliedPauseMs: 600000, pauseAdjustedMs: 3000000, source: 'explicit' },
      evaluation: { summary: { outcome: 'failed', hasUnavailableEvidence: true, coverage: 'unknown' }, categories: {
        requirements: { status: 'unavailable', evidenceStatus: 'not-supplied', outcome: 'unavailable' },
        tests: { outcome: 'passed' }, acceptance: { outcome: 'failed', items: [{ outcome: 'fail' }] },
      } },
    });
    const reopened = run('report', '--id', 'v1', '--format', 'json');
    expect(reopened.status).toBe(0);
    expect(JSON.parse(reopened.stdout)).toMatchObject({ verificationStatus: 'analysis-only-unverified', comparison: null, duration: stored.duration });
    const text = run('report', '--id', 'v1').stdout;
    expect(text).toContain('No comparison was performed');
    expect(text).toContain('Elapsed duration (ms): 3600000');
    expect(text).toContain('Supplied pauses (ms): 600000; pause-adjusted duration (ms): 3000000');
    expect(text).toContain('Pause-adjusted elapsed duration is not active working time.');
    const before = readFileSync(join(reports, 'v1.json'), 'utf8');
    expect(run('consolidate', '--execution-id', 'synthetic-run', '--report', 'v1').status).toBe(1);
    expect(readFileSync(join(reports, 'v1.json'), 'utf8')).toBe(before);
    const oldAnalysis = run('analyze', '--execution-id', 'synthetic-run', '--report', 'analysis-only');
    expect(oldAnalysis.status).toBe(0);
    expect(JSON.parse(run('report', '--id', 'analysis-only', '--format', 'json').stdout)).toMatchObject({ verificationStatus: 'analysis-only-unverified', comparison: null });
    expect(run('report', '--id', 'analysis-only').stdout).toContain('ANALYSIS ONLY / UNVERIFIED');
    new ExecutionStore(data).append([syntheticRecord('run:sub', 50)]);
    expect(run('consolidate', '--execution-id', 'run:sub', '--report', 'colon-id').status).toBe(0);
  });
  it('applies explicit model rules in consolidated JSON and text reports', () => {
    const chat = syntheticRecord('synthetic-run', 100);
    const tool = { ...syntheticRecord('synthetic-run', 0), recordId: 'synthetic-run:tool', spanId: 'tool', parentSpanId: 'span', operation: 'execute_tool' as const, agentName: null };
    new ExecutionStore(data).append([chat, tool]);
    const models = fixture('models.json', { rules: [{ alias: 'synthetic-model', canonical: 'canonical-model', source: 'synthetic' }] });
    const result = run('consolidate', '--execution-id', 'synthetic-run', '--report', 'normalized', '--models', models);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Workflow/model breakdown:');
    expect(result.stdout).toContain('Agent/model breakdown (attributed calls only):');
    const stored = JSON.parse(readFileSync(join(reports, 'normalized.json'), 'utf8'));
    expect(stored.analysis.total.modelStatusCounts.normalized).toBe(1);
    expect(stored.analysis.total.toolCalls).toBe(1);
    expect(stored.analysis.workflows[0].toolCalls).toBe(1);
    expect(stored.analysis.agents[0].toolCalls).toBe(0);
    for (const rows of [stored.analysis.models, stored.analysis.agentModels, stored.analysis.workflowModels]) {
      expect(rows[0]).toMatchObject({ model: '["synthetic-provider","canonical-model"]', originalModels: ['synthetic-model'], modelStatusCounts: { normalized: 1 }, total: { sum: 110 }, toolCalls: null });
    }
    const reopened = run('report', '--id', 'normalized').stdout;
    expect(reopened).toContain('canonical-model');
    expect(reopened).toContain('tool calls unavailable');
    delete stored.analysis.workflowModels;
    delete stored.analysis.total.modelStatusCounts;
    for (const row of stored.analysis.models) delete row.modelStatusCounts;
    delete stored.evaluation.summary;
    for (const category of Object.values(stored.evaluation.categories) as Array<Record<string, unknown>>) {
      delete category.outcome;
      delete category.evidenceStatus;
      delete category.reason;
    }
    writeFileSync(join(reports, 'legacy.json'), JSON.stringify(stored));
    const legacy = run('report', '--id', 'legacy');
    expect(legacy.status).toBe(0);
    expect(legacy.stdout).toContain('Model status counts: unavailable');
    expect(legacy.stdout).toContain('Overall: unavailable (legacy report has no evaluation summary)');
  });
  it('rejects invalid evidence and reports unavailable timestamps or pauses without losing valid elapsed time', () => {
    new ExecutionStore(data).append([syntheticRecord('synthetic-run', 100)]);
    const base = { dataDir: data, reportsDir: reports, reportName: 'v1', executionId: 'synthetic-run' };
    expect(() => createConsolidatedReport({ ...base, evidence: { executionId: 'another-run' } })).toThrow(/does not match/);
    expect(() => createConsolidatedReport({ ...base, evidence: null })).toThrow(/evidence must be an object/);
    expect(existsSync(join(reports, 'v1.json'))).toBe(false);
    const missing = createConsolidatedReport({ ...base, reportName: 'missing', startedAt: '2026-01-01T00:00:00Z' }).report;
    expect(missing).toMatchObject({ duration: null, durationUnavailableReason: expect.stringContaining('Both execution start and end') });
    expect(formatConsolidatedReport(missing)).toContain(`Duration unavailable: ${missing.durationUnavailableReason}`);
    const overlap = createConsolidatedReport({ ...base, reportName: 'overlap', startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T01:00:00Z', pauses: [
      { startedAt: '2026-01-01T00:10:00Z', endedAt: '2026-01-01T00:30:00Z', provenance: 'first' },
      { startedAt: '2026-01-01T00:20:00Z', endedAt: '2026-01-01T00:40:00Z', provenance: 'second' },
    ] }).report;
    expect(overlap.duration).toMatchObject({ elapsedMs: 3600000, suppliedPauseMs: null, pauseAdjustedMs: null, pauseUnavailableReason: expect.stringContaining('overlap') });
    expect(formatConsolidatedReport(overlap)).toContain(`Pause duration unavailable: ${overlap.duration?.pauseUnavailableReason}`);
    const created = createConsolidatedReport({ ...base, startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T01:00:00Z' });
    expect(created.report.duration).toMatchObject({ elapsedMs: 3600000, suppliedPauseMs: null, pauseAdjustedMs: null, pauseUnavailableReason: 'No pause intervals were supplied.' });
  });
  it('uses explicit or matching manifest timestamps without mixing them', () => {
    new ExecutionStore(data).append([syntheticRecord('synthetic-run', 100)]);
    const base = { dataDir: data, reportsDir: reports, executionId: 'synthetic-run' };
    const noManifest = createConsolidatedReport({ ...base, reportName: 'no-manifest' }).report;
    expect(noManifest).toMatchObject({ duration: null, durationUnavailableReason: expect.stringContaining('matching run manifest') });
    const reproducibility: NonNullable<RunManifest['reproducibility']> = {
      baselineId: null, launchSnapshotId: 'launch', completionSnapshotId: 'completion', launchSnapshotSha256: 'a'.repeat(64), completionSnapshotSha256: 'b'.repeat(64),
      startedAt: '2026-01-01T10:00:00+05:30', endedAt: '2026-01-01T05:30:00Z', finalState: { repositories: [] },
      agentMappingSha256: null, modelNormalizationSha256: null, telemetryFile: { name: 'synthetic.jsonl', sha256: 'c'.repeat(64) },
      testEvidence: [], acceptance: null, codeReview: null, delivery: { draftPr: 'unknown', humanReview: 'pending', merge: 'not-merged' }, approvals: [], externalBlockers: [],
    };
    const path = join(data, 'manifests', 'synthetic-run.json');
    mkdirSync(join(data, 'manifests'), { recursive: true });
    const writeManifest = (repro: unknown) => writeFileSync(path, JSON.stringify({ ...syntheticManifest('synthetic-run', 'synthetic'), reproducibility: repro }));
    writeManifest(reproducibility);
    const fromManifest = createConsolidatedReport({ ...base, reportName: 'manifest', pauses: [] }).report;
    expect(fromManifest.duration).toMatchObject({ source: 'manifest', startedAt: reproducibility.startedAt, endedAt: reproducibility.endedAt, elapsedMs: 3600000, suppliedPauseMs: 0, pauseAdjustedMs: 3600000 });
    const explicit = createConsolidatedReport({ ...base, reportName: 'explicit', startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:00:01Z' }).report;
    expect(explicit.duration).toMatchObject({ source: 'explicit', elapsedMs: 1000 });
    const partial = createConsolidatedReport({ ...base, reportName: 'partial', startedAt: reproducibility.startedAt }).report;
    expect(partial).toMatchObject({ duration: null, durationUnavailableReason: expect.stringContaining('not mixed') });
    writeManifest({ ...reproducibility, startedAt: '2026-02-30T00:00:00Z' });
    expect(createConsolidatedReport({ ...base, reportName: 'bad-manifest' }).report).toMatchObject({ duration: null, durationUnavailableReason: expect.stringContaining('Run manifest timestamps are invalid') });
    const { startedAt: _missingStart, ...withoutStart } = reproducibility;
    writeManifest(withoutStart);
    expect(createConsolidatedReport({ ...base, reportName: 'missing-manifest-time' }).report).toMatchObject({ duration: null, durationUnavailableReason: expect.stringContaining('Run manifest timestamps are invalid') });
    writeManifest({ ...reproducibility, startedAt: '2026-01-02T00:00:00Z' });
    expect(createConsolidatedReport({ ...base, reportName: 'reversed-manifest' }).report).toMatchObject({ duration: null, durationUnavailableReason: expect.stringContaining('must not precede') });
    writeFileSync(path, JSON.stringify(syntheticManifest('synthetic-run', 'synthetic')));
    expect(createConsolidatedReport({ ...base, reportName: 'manifest-no-times' }).report).toMatchObject({ duration: null, durationUnavailableReason: expect.stringContaining('no execution timestamps') });
  });
  it('handles invalid timestamps and pause intervals, timezones and fractional milliseconds', () => {
    new ExecutionStore(data).append([syntheticRecord('synthetic-run', 100)]);
    const base = { dataDir: data, reportsDir: reports, executionId: 'synthetic-run' };
    const window = { startedAt: '2026-01-01T10:00:00+05:30', endedAt: '2026-01-01T05:30:00Z' };
    const pause = { startedAt: '2026-01-01T05:00:00Z', endedAt: '2026-01-01T10:40:00+05:30', provenance: 'synthetic pause' };
    const valid = createConsolidatedReport({ ...base, ...window, pauses: [pause], reportName: 'valid-zone' }).report;
    expect(valid.duration).toMatchObject({ ...window, pauses: [pause], elapsedMs: 3600000, suppliedPauseMs: 600000, pauseAdjustedMs: 3000000 });
    const noPause = createConsolidatedReport({ ...base, ...window, reportName: 'no-pause' }).report;
    expect(noPause.duration).toMatchObject({ suppliedPauseMs: null, pauseAdjustedMs: null, pauseUnavailableReason: 'No pause intervals were supplied.' });
    for (const [index, invalid] of [
      { startedAt: '2026-02-30T00:00:00Z', endedAt: '2026-03-01T00:00:00Z' },
      { startedAt: '2026-01-01T00:00:00', endedAt: '2026-01-01T01:00:00Z' },
      { startedAt: '2026-01-02T00:00:00Z', endedAt: '2026-01-01T00:00:00Z' },
      { startedAt: '2026-01-01T00:00:00.0009Z', endedAt: '2026-01-01T00:00:00.0001Z' },
    ].entries()) {
      const report = createConsolidatedReport({ ...base, ...invalid, reportName: `invalid-${index}` }).report;
      expect(report.duration).toBeNull();
      expect(report.durationUnavailableReason).toBeTruthy();
    }
    const precise = createConsolidatedReport({ ...base, reportName: 'precise', startedAt: '2026-01-01T00:00:00.0001Z', endedAt: '2026-01-01T00:00:00.0009Z' }).report;
    expect(precise.duration?.elapsedMs).toBeCloseTo(0.8, 10);
    for (const [index, pauses] of [
      'not an array',
      [{ ...pause, startedAt: 'invalid' }],
      [{ ...pause, endedAt: '2026-01-01T06:00:00Z' }],
      [{ ...pause, startedAt: '2026-01-01T05:00:00.0009Z', endedAt: '2026-01-01T05:00:00.0001Z' }],
    ].entries()) {
      const report = createConsolidatedReport({ ...base, ...window, pauses, reportName: `invalid-pause-${index}` }).report;
      expect(report.duration).toMatchObject({ elapsedMs: 3600000, suppliedPauseMs: null, pauseAdjustedMs: null });
      expect(report.duration?.pauseUnavailableReason).toBeTruthy();
    }
  });
  it('compares real captured git snapshots and records product drift', () => {
    const repo = join(root, 'repo'); mkdirSync(repo);
    execFileSync('git', ['init', repo], { stdio: 'ignore' });
    execFileSync('git', ['-C', repo, 'config', 'user.email', 'synthetic@example.invalid']);
    execFileSync('git', ['-C', repo, 'config', 'user.name', 'Synthetic']);
    writeFileSync(join(repo, 'guide.md'), 'original'); writeFileSync(join(repo, 'orchestrator.md'), 'unchanged');
    execFileSync('git', ['-C', repo, 'add', 'guide.md', 'orchestrator.md']); execFileSync('git', ['-C', repo, 'commit', '-m', 'fixture'], { stdio: 'ignore' });
    const tooling = join(root, 'tooling'); mkdirSync(tooling);
    execFileSync('git', ['init', tooling], { stdio: 'ignore' });
    execFileSync('git', ['-C', tooling, 'config', 'user.email', 'synthetic@example.invalid']);
    execFileSync('git', ['-C', tooling, 'config', 'user.name', 'Synthetic']);
    writeFileSync(join(tooling, 'tool.md'), 'committed');
    execFileSync('git', ['-C', tooling, 'add', 'tool.md']); execFileSync('git', ['-C', tooling, 'commit', '-m', 'fixture'], { stdio: 'ignore' });
    writeFileSync(join(tooling, 'tool.md'), 'dirty tooling');
    const spec = fixture('spec.json', { roots: [{ name: 'product', role: 'product', path: repo, files: ['guide.md'] }, { name: 'orchestrator', role: 'orchestrator', path: repo, files: ['orchestrator.md'] }, { name: 'tooling', role: 'tooling', path: tooling, files: ['tool.md'] }], settings: null, declared: {} });
    const beforeLaunch = captureSnapshot(spec, data, 'before-launch');
    expect(beforeLaunch.repositories.find((repo) => repo.name === 'tooling')?.dirty).toBe(true);
    captureSnapshot(spec, data, 'before-completion');
    const afterLaunch = captureSnapshot(spec, data, 'after-launch');
    writeFileSync(join(repo, 'guide.md'), 'product change'); captureSnapshot(spec, data, 'after-completion');
    const records: SpanRecord[] = [];
    mkdirSync(join(data, 'telemetry'), { recursive: true });
    for (const [index, executionId] of ['synthetic-before', 'synthetic-after'].entries()) {
      const traceId = String(index + 1).repeat(32); const spanId = String(index + 1).repeat(16);
      const name = `${executionId}.jsonl`;
      const content = JSON.stringify({ type: 'span', traceId, spanId, name: 'chat', startTime: Date.parse('2026-01-01T00:00:00Z'), status: { code: 1 }, attributes: {
        'gen_ai.agent.name': 'synthetic-agent', 'gen_ai.provider.name': 'synthetic-provider', 'gen_ai.request.model': 'synthetic-model', 'gen_ai.response.model': 'synthetic-model',
        'gen_ai.usage.input_tokens': index === 0 ? 100 : 80, 'gen_ai.usage.output_tokens': 10, 'gen_ai.usage.cache_read.input_tokens': 0, 'gen_ai.usage.cache_write.input_tokens': 0,
      } });
      writeFileSync(join(data, 'telemetry', name), content);
      records.push(normalizeSpan(parseTelemetryContent(name, content).spans[0]!, { sourceName: name, ingestedAt: '2026-01-01T00:00:00Z', executionId, jiraKey: 'SYNTHETIC-1' }));
    }
    new ExecutionStore(data).append(records); writeBaselineSnapshot(data, 'synthetic-baseline', { recordIds: [records[0]!.recordId] });
    const mapping = fixture('mapping.json', { source: 'synthetic', mappings: [] });
    const models = fixture('models.json', { rules: [] });
    const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
    const block = (launchSnapshotId: string, completionSnapshotId: string, executionId: string): NonNullable<RunManifest['reproducibility']> => ({
      baselineId: null, launchSnapshotId, completionSnapshotId, launchSnapshotSha256: digest(join(data, 'snapshots', launchSnapshotId, 'snapshot.json')), completionSnapshotSha256: digest(join(data, 'snapshots', completionSnapshotId, 'snapshot.json')), startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T01:00:00Z',
      finalState: { repositories: [] }, agentMappingSha256: digest(mapping), modelNormalizationSha256: digest(models), telemetryFile: { name: `${executionId}.jsonl`, sha256: digest(join(data, 'telemetry', `${executionId}.jsonl`)) },
      testEvidence: [{ command: 'test', exitCode: 0, passed: 1, failed: 0 }], acceptance: { met: 1, total: 1 }, codeReview: { verdict: 'approved', blockingFindings: 0 },
      delivery: { draftPr: 'created', humanReview: 'pending', merge: 'not-merged' }, approvals: [], externalBlockers: [],
    });
    for (const [id, snapshot, launch, completion] of [['synthetic-before', beforeLaunch, 'before-launch', 'before-completion'], ['synthetic-after', afterLaunch, 'after-launch', 'after-completion']] as const) {
      const value = { ...syntheticManifest(id, snapshot.fingerprint), startingState: { repositories: snapshot.repositories.filter((repo) => repo.name !== 'tooling') }, reproducibility: block(launch,completion,id) };
      expect(run('manifest', 'create', '--file', fixture(`${id}.json`, value)).status).toBe(0);
    }
    const exp = { ...syntheticExperiment('repro-experiment', 'synthetic-after'), comparisonMode: 'v2' as const, configurationFingerprints: { before: beforeLaunch.fingerprint, after: afterLaunch.fingerprint } };
    expect(run('experiment', 'create', '--file', fixture('experiment.json', exp)).status).toBe(0);
    const result = run('compare', '--experiment', 'repro-experiment', '--mapping', mapping, '--models', models, '--report', 'repro-report'); expect(result.stderr).toBe(''); expect(result.status).toBe(0);
    const report = JSON.parse(readFileSync(join(reports, 'repro-report.json'), 'utf8')) as { comparison: { integrity: { state: string; checks: { name: string; status: string }[]; configurationDrift: unknown[] } } };
    expect(report.comparison.integrity.state).toBe('comparable');
    expect(report.comparison.integrity.checks).toContainEqual(expect.objectContaining({ name: 'snapshot-verification', status: 'pass' }));
    expect(report.comparison.integrity.configurationDrift).toContainEqual({ executionId: 'synthetic-after', differences: [{ root: 'product', role: 'product', path: 'guide.md', change: 'changed' }] });
    const verifiedReport = run('report', '--id', 'repro-report', '--format', 'json', '--mapping', mapping, '--models', models);
    expect(verifiedReport.status).toBe(0);
    expect(JSON.parse(verifiedReport.stdout)).toMatchObject({ verificationStatus: 'v2-verified', comparison: { mode: 'v2' } });
    const invalidExperiment = { ...exp, experimentId: 'tooling-change-experiment', intendedConfigurationChanges: ['tooling:tool.md'] };
    expect(run('experiment', 'create', '--file', fixture('tooling-change-experiment.json', invalidExperiment)).status).toBe(1);
    const experimentPath = join(data, 'experiments', 'repro-experiment.json');
    const validExperiment = readFileSync(experimentPath, 'utf8');
    writeFileSync(experimentPath, JSON.stringify({ ...exp, intendedConfigurationChanges: ['tooling:tool.md'] }));
    expect(run('experiment', 'set-status', '--id', 'repro-experiment', '--status', 'running').status).toBe(1);
    writeFileSync(experimentPath, validExperiment);

    const baseManifest = loadRunManifest(data, 'synthetic-before'); const afterManifest = loadRunManifest(data, 'synthetic-after');
    const check = (name: string) => reproducibilityChecks(exp, [baseManifest], [afterManifest], collectReproducibilityEvidence(data, [baseManifest], [afterManifest], mapping, models)).checks.find((c) => c.name === name)!.status;
    expect(check('telemetry-isolation')).toBe('pass');
    const telemetry = join(data, 'telemetry', 'synthetic-after.jsonl'); const originalTelemetry = readFileSync(telemetry);
    // A duplicate with different content must be ignored, exactly as in Phase 1.
    const duplicate = JSON.parse(originalTelemetry.toString('utf8')); duplicate.attributes['gen_ai.usage.input_tokens'] = 999;
    writeFileSync(telemetry, `${originalTelemetry.toString('utf8')}\n${JSON.stringify(duplicate)}`);
    afterManifest.reproducibility!.telemetryFile.sha256 = digest(telemetry); expect(check('telemetry-isolation')).toBe('pass');
    // Same ID and a freshly pinned file cannot conceal changed measurements.
    writeFileSync(telemetry, JSON.stringify(duplicate)); afterManifest.reproducibility!.telemetryFile.sha256 = digest(telemetry);
    expect(check('telemetry-isolation')).toBe('fail');
    writeFileSync(telemetry, `${JSON.stringify(duplicate)}\n${originalTelemetry.toString('utf8')}`); afterManifest.reproducibility!.telemetryFile.sha256 = digest(telemetry);
    expect(check('telemetry-isolation')).toBe('fail');
    writeFileSync(telemetry, originalTelemetry); afterManifest.reproducibility!.telemetryFile.sha256 = digest(telemetry);
    // Canonical key ordering and excluded ingestion/correlation fields do not affect equivalence.
    const executionPath = join(data, 'executions.jsonl'); const saved = readFileSync(executionPath, 'utf8');
    const reordered = records.map((record) => ({ ...record, jiraKey: 'OTHER-9', telemetry: { ...record.telemetry, ingestedAt: '2030-01-01T00:00:00Z' }, usage: Object.fromEntries(Object.entries(record.usage).reverse()) }));
    writeFileSync(executionPath, reordered.map((record) => JSON.stringify(record)).join('\n'));
    expect(check('telemetry-isolation')).toBe('pass'); writeFileSync(executionPath, saved);
    writeFileSync(telemetry, 'changed'); expect(check('telemetry-isolation')).toBe('fail');
    rmSync(telemetry); expect(check('telemetry-isolation')).toBe('unverifiable');
    writeFileSync(telemetry, originalTelemetry);
    const originalPin = { ...afterManifest.reproducibility!.telemetryFile };
    afterManifest.reproducibility!.telemetryFile = { ...baseManifest.reproducibility!.telemetryFile }; expect(check('telemetry-isolation')).toBe('fail');
    afterManifest.reproducibility!.telemetryFile = { name: originalPin.name, sha256: baseManifest.reproducibility!.telemetryFile.sha256 };
    writeFileSync(telemetry, readFileSync(join(data, 'telemetry', baseManifest.reproducibility!.telemetryFile.name))); expect(check('telemetry-isolation')).toBe('fail');
    writeFileSync(telemetry, originalTelemetry); afterManifest.reproducibility!.telemetryFile = { ...originalPin };
    const executions = join(data, 'executions.jsonl'); const originalExecutions = readFileSync(executions);
    new ExecutionStore(data).append([{ ...records[1]!, recordId: 'extra:span' }]); expect(check('telemetry-isolation')).toBe('fail'); writeFileSync(executions, originalExecutions);
    const wrongSpan = JSON.stringify({ type: 'span', traceId: 'f'.repeat(32), spanId: 'f'.repeat(16), name: 'chat' });
    writeFileSync(telemetry, wrongSpan); afterManifest.reproducibility!.telemetryFile.sha256 = digest(telemetry); expect(check('telemetry-isolation')).toBe('fail');
    writeFileSync(telemetry, Buffer.concat([originalTelemetry, Buffer.from(`\n${wrongSpan}`)])); afterManifest.reproducibility!.telemetryFile.sha256 = digest(telemetry); expect(check('telemetry-isolation')).toBe('fail');
    writeFileSync(telemetry, originalTelemetry); afterManifest.reproducibility!.telemetryFile = { ...originalPin };
    afterManifest.reproducibility!.launchSnapshotSha256 = 'f'.repeat(64); expect(check('snapshot-verification')).toBe('fail');
    afterManifest.reproducibility!.launchSnapshotSha256 = digest(join(data, 'snapshots', 'after-launch', 'snapshot.json'));
    afterManifest.reproducibility!.completionSnapshotSha256 = 'f'.repeat(64); expect(check('configuration-drift')).toBe('fail');
    afterManifest.reproducibility!.completionSnapshotSha256 = digest(join(data, 'snapshots', 'after-completion', 'snapshot.json'));

    const stored = JSON.parse(readFileSync(join(reports, 'repro-report.json'), 'utf8'));
    const validReport = JSON.stringify(stored);
    stored.comparison.workflowMetrics.input.successfulCallSavings = 20;
    writeFileSync(join(reports, 'claim.json'), JSON.stringify(stored));
    const fabricated = run('report', '--id', 'claim', '--format', 'json', '--mapping', mapping, '--models', models);
    expect(fabricated.status).toBe(1);
    expect(fabricated.stderr).toContain('differs from the revalidated comparison');
    expect(fabricated.stdout).toBe('');
    const lowCoverageThreshold = JSON.parse(validReport);
    lowCoverageThreshold.comparison.coverageThresholds.input = 0.79;
    writeFileSync(join(reports, 'low-coverage-threshold.json'), JSON.stringify(lowCoverageThreshold));
    const rejectedThreshold = run('report', '--id', 'low-coverage-threshold', '--format', 'json', '--mapping', mapping, '--models', models);
    expect(rejectedThreshold.status).toBe(1);
    expect(rejectedThreshold.stderr).toContain('mandatory minimum of 80%');
    const fakeEligibility = JSON.parse(validReport);
    fakeEligibility.comparison.workflowMetrics.input.eligibility = { eligible: true, reasons: [] };
    writeFileSync(join(reports, 'fake-eligibility.json'), JSON.stringify(fakeEligibility));
    expect(run('report', '--id', 'fake-eligibility', '--format', 'json', '--mapping', mapping, '--models', models).status).toBe(1);
    const incompleteRuns = JSON.parse(validReport);
    incompleteRuns.comparison.runs.pop();
    writeFileSync(join(reports, 'incomplete-runs.json'), JSON.stringify(incompleteRuns));
    expect(run('report', '--id', 'incomplete-runs', '--format', 'json', '--mapping', mapping, '--models', models).status).toBe(1);
    writeFileSync(telemetry, 'tampered');
    for (const format of ['text', 'json']) { const denied = run('report', '--id', 'claim', '--format', format, '--mapping', mapping, '--models', models); expect(denied.status).toBe(1); expect(denied.stdout).toBe(''); }
    rmSync(telemetry); expect(run('report', '--id', 'claim').status).toBe(1); writeFileSync(telemetry, originalTelemetry);
    const snapshotPath = join(data, 'snapshots', 'after-launch', 'snapshot.json'); const originalSnapshot = readFileSync(snapshotPath);
    writeFileSync(snapshotPath, Buffer.concat([originalSnapshot, Buffer.from(' ')])); expect(run('report', '--id', 'claim').status).toBe(1);
    rmSync(snapshotPath); expect(run('report', '--id', 'claim').status).toBe(1); writeFileSync(snapshotPath, originalSnapshot);
    writeFileSync(join(data, 'snapshots', 'after-launch', 'files', 'product', 'guide.md'), 'tampered');
    const bad = run('compare', '--experiment', 'repro-experiment', '--mapping', mapping, '--models', models, '--report', 'tampered-report'); expect(bad.status).toBe(0);
    const tampered = JSON.parse(readFileSync(join(reports, 'tampered-report.json'), 'utf8')) as typeof report;
    expect(tampered.comparison.integrity.state).toBe('not-comparable');
    expect(tampered.comparison.integrity.checks).toContainEqual(expect.objectContaining({ name: 'snapshot-verification', status: 'fail' }));
  });
  it('rejects missing, unknown, duplicate and unsafe arguments without writing files', () => {
    const cases = [
      ['analyze'], ['analyze', '--unknown', 'x'], ['analyze', '--baseline', '../escape'],
      ['analyze', '--baseline', 'synthetic', '--baseline', 'synthetic'], ['compare'], ['report'],
      ['report', '--id', '../escape'], ['annotation', 'create'], ['annotation', 'show'],
      ['experiment', 'create'], ['manifest', 'create'], ['analyze', 'unexpected'],
    ];
    for (const args of cases) { const result = run(...args); expect(result.status).toBe(1); expect(result.stderr).toContain('tokenomics:optimize:'); }
    expect(readdirSync(root)).toEqual([]);
  });
  it('creates benchmark experiments in v2 mode and rejects comparisons missing every reproducibility block', () => {
    const records = [syntheticRecord('synthetic-before', 100), syntheticRecord('synthetic-after', 80)];
    new ExecutionStore(data).append(records);
    writeBaselineSnapshot(data, 'synthetic-baseline', { recordIds: [records[0]!.recordId] });
    expect(run('manifest', 'create', '--file', fixture('before.json', syntheticManifest('synthetic-before', 'before'))).status).toBe(0);
    expect(run('manifest', 'create', '--file', fixture('after.json', syntheticManifest('synthetic-after', 'after'))).status).toBe(0);
    const definition = { ...syntheticExperiment('synthetic-v2', 'synthetic-after'), comparisonMode: 'v2' as const, configurationFingerprints: { before: 'before', after: 'after' } };
    expect(run('experiment', 'create', '--file', fixture('v2.json', definition)).status).toBe(0);
    const result = run('compare', '--experiment', 'synthetic-v2', '--report', 'must-not-exist');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('requires reproducibility evidence for every run');
    expect(existsSync(join(reports, 'must-not-exist.json'))).toBe(false);
  });
  it.each([['input-coverage', '0.75'], ['output-coverage', '0.70']])('rejects --%s below the mandatory 80% minimum', (option, value) => {
    const result = run('compare', '--experiment', 'not-created', `--${option}`, value);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('mandatory minimum of 80%');
    expect(readdirSync(root)).toEqual([]);
  });
  it('offers help for commands and rejects unknown options even with help', () => {
    for (const args of [['analyze'], ['compare'], ['report'], ['annotation'], ['annotation', 'create'], ['annotation', 'show'], ['experiment'], ['experiment', 'add-run'], ['manifest'], ['manifest', 'create']]) {
      const result = run(...args, '--help'); expect(result.status).toBe(0); expect(result.stdout).toContain('Usage:');
    }
    expect(run('analyze', '--help', '--unknown', 'x').status).toBe(1); expect(readdirSync(root)).toEqual([]);
  });
  it('keeps historical reports accessible and labels their original claims unverified', () => {
    mkdirSync(reports, { recursive: true }); mkdirSync(join(data, 'baseline-annotations'), { recursive: true });
    writeFileSync(join(data, 'baseline-annotations', 'base.json'), JSON.stringify({ baselineId: 'base', provisional: true, limitations: ['late annotation'] }));
    writeFileSync(join(reports, 'stale.json'), JSON.stringify({ analysis: {}, comparison: {
      baselineId: 'base', integrity: { state: 'comparable-with-caveats', checks: [] },
      workflowMetrics: { input: { successfulCallSavings: 10, successfulCallSavingsPct: 20 } },
    } }));
    for (const format of ['text', 'json']) {
      const result = run('report', '--id', 'stale', '--format', format);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(format === 'json' ? 'historical-unverified' : 'HISTORICAL / UNVERIFIED');
      expect(result.stdout).toContain('successfulCallSavings');
    }
  });
  it('labels historical reports without full snapshot checks as unverified instead of upgrading them', () => {
    mkdirSync(reports, { recursive: true });
    for (const [index, checks] of [[], [{ name: 'snapshot-verification', status: 'pass' }, { name: 'configuration-drift', status: 'fail' }]].entries()) {
      writeFileSync(join(reports, `snapshot-${index}.json`), JSON.stringify({ analysis: {}, comparison: { baselineId: 'base', integrity: { state: 'comparable-with-caveats', checks }, workflowMetrics: { input: { successfulCallSavings: 2 } } } }));
      for (const format of ['text', 'json']) {
        const result = run('report', '--id', `snapshot-${index}`, '--format', format);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(format === 'json' ? 'historical-unverified' : 'HISTORICAL / UNVERIFIED');
        expect(result.stdout).toContain('successfulCallSavings');
      }
    }
  });
  it('creates the documented provisional annotation only once and displays every limitation', () => {
    const id = 'phase1-EPMCDMETST-52015-through-pr-gate';
    writeBaselineSnapshot(data, id, { recordIds: [] });
    const created = run('annotation', 'create', '--baseline', id); expect(created.status).toBe(0);
    const path = join(data, 'baseline-annotations', `${id}.json`); const original = readFileSync(path, 'utf8');
    const annotation = JSON.parse(original) as { provisional: boolean; limitations: string[] };
    expect(annotation.provisional).toBe(true); expect(annotation.limitations).toHaveLength(7);
    expect(annotation.limitations.join(' ')).toMatch(/VERIFY.*COMPLETE.*Nine.*mismatch.*Opaque.*Claude.*uncommitted.*manifest/i);
    expect(run('annotation', 'show', '--baseline', id).stdout).toContain('VERIFY');
    expect(run('annotation', 'create', '--baseline', id).status).toBe(1); expect(readFileSync(path, 'utf8')).toBe(original);
  });
  it('runs synthetic experiment, manifest, comparison and report commands for all three states', () => {
    const records = ['synthetic-before', 'synthetic-good', 'synthetic-caveat', 'synthetic-invalid', 'synthetic-file-manifest'].map((id, index) => syntheticRecord(id, 100 - index * 10));
    new ExecutionStore(data).append(records); writeBaselineSnapshot(data, 'synthetic-baseline', { recordIds: [records[0]!.recordId] });
    writeBaselineSnapshot(data, 'synthetic-unannotated-baseline', { recordIds: [records[0]!.recordId] });
    const annotationFile = fixture('synthetic-annotation.json', { baselineId: 'synthetic-baseline', provisional: true, limitations: ['synthetic limitation'] });
    expect(run('annotation', 'create', '--file', annotationFile).status).toBe(0);
    expect(run('annotation', 'show', '--baseline', 'synthetic-baseline').stdout).toContain('synthetic limitation');
    const analyzed = run('analyze', '--baseline', 'synthetic-baseline', '--report', 'synthetic-analysis');
    expect(analyzed.status).toBe(0); expect(analyzed.stdout).toContain('Baseline limitation: synthetic limitation');
    const manifests = [syntheticManifest('synthetic-before', 'before'), syntheticManifest('synthetic-good', 'after'),
      { ...syntheticManifest('synthetic-caveat', 'after'), modelConfiguration: [{ provider: 'synthetic-provider', model: 'synthetic-other-model' }] },
      { ...syntheticManifest('synthetic-invalid', 'after'), completedThrough: 'VERIFY' },
      { ...syntheticManifest('synthetic-file-manifest', 'after'), fileManifestAvailable: false }];
    for (const item of manifests) expect(run('manifest', 'create', '--file', fixture(`${item.executionId}.json`, item)).status).toBe(0);
    expect(run('manifest', 'create', '--file', join(root, 'synthetic-before.json')).status).toBe(1);
    const states = [['good', 'comparable', 'synthetic-good'], ['provisional', 'comparable-with-caveats', 'synthetic-good'], ['file-manifest', 'comparable-with-caveats', 'synthetic-file-manifest'], ['caveat', 'comparable-with-caveats', 'synthetic-caveat'], ['invalid', 'not-comparable', 'synthetic-invalid']] as const;
    for (const [suffix, expected, afterId] of states) {
      const id = `synthetic-${suffix}-experiment`;
      const definition = syntheticExperiment(id, afterId);
      if (suffix === 'good' || suffix === 'file-manifest') definition.baselineId = 'synthetic-unannotated-baseline';
      const experimentPath = join(data, 'experiments', `${id}.json`);
      mkdirSync(join(data, 'experiments'), { recursive: true });
      writeFileSync(experimentPath, JSON.stringify(definition));
      const beforeFailedWrite = readFileSync(experimentPath, 'utf8');
      const reserved = join(reports, `synthetic-${suffix}-reserved.json`); writeFileSync(reserved, 'synthetic sentinel');
      expect(run('compare', '--experiment', id, '--report', `synthetic-${suffix}-reserved`).status).toBe(1);
      expect(readFileSync(experimentPath, 'utf8')).toBe(beforeFailedWrite);
      expect(readFileSync(reserved, 'utf8')).toBe('synthetic sentinel');
      const compared = run('compare', '--experiment', id, '--mode', 'legacy', '--report', `synthetic-${suffix}-report`);
      expect(compared.status).toBe(0); expect(compared.stdout).toContain(expected);
      if (suffix === 'good' || suffix === 'file-manifest') expect(compared.stdout).toContain('Baseline annotation: unavailable');
      else expect(compared.stdout).toContain('Baseline limitation: synthetic limitation');
      if (suffix === 'provisional') expect(compared.stdout).toContain('Baseline annotation marks this baseline provisional.');
      if (suffix === 'file-manifest') expect(compared.stdout).toContain('missing a full file manifest');
      const path = join(reports, `synthetic-${suffix}-report.json`); const original = readFileSync(path, 'utf8');
      const savedReport = JSON.parse(original) as { generatedAt: string };
      const savedExperiment = JSON.parse(readFileSync(experimentPath, 'utf8')) as Experiment;
      expect(savedExperiment.results).toHaveLength(1);
      expect(savedExperiment.results[0]).toMatchObject({ reportId: `synthetic-${suffix}-report`, integrityState: expected, createdAt: savedReport.generatedAt });
      const text = run('report', '--id', `synthetic-${suffix}-report`, '--format', 'text');
      expect(text.status).toBe(0); expect(text.stdout).toContain(expected);
      if (suffix === 'good' || suffix === 'file-manifest') expect(text.stdout).toContain('Baseline annotation: unavailable');
      else expect(text.stdout).toContain('Baseline limitation: synthetic limitation');
      if (expected !== 'comparable') {
        for (const output of [compared.stdout, text.stdout]) expect(output).not.toMatch(/savings\s*[:=]?\s*-?\d/i);
        expect(original).not.toMatch(/"savings"\s*:\s*-?\d/i);
      }
      if (suffix === 'invalid') {
        for (const output of [compared.stdout, text.stdout]) {
          for (const section of ['Executive summary', 'Reasons:', 'Workflow breakdown (measured values)', 'Agent breakdown (measured values)', 'Recommendations (telemetry-derived']) {
            expect(output.split(section)).toHaveLength(2);
          }
          expect(output.split('Baseline limitation: synthetic limitation')).toHaveLength(2);
          expect(output).not.toContain('%');
          expect(output).not.toMatch(/(?:savings|difference|percentage)\s*[:=]\s*-?\d/i);
        }
        expect(text.stdout).toContain('Executive summary'); expect(text.stdout).toContain('Workflow breakdown (measured values)');
        expect(text.stdout).toContain('Agent breakdown (measured values)'); expect(text.stdout).toContain('Recommendations (telemetry-derived');
        expect(text.stdout).toContain('workflow input: baseline 100, optimized 70');
        expect(text.stdout).toContain('agent synthetic-agent input: baseline 100, optimized 70');
        expect(text.stdout).not.toContain('%'); expect(text.stdout).not.toMatch(/(?:savings|difference|percentage)\s*[:=]\s*-?\d/i);
      }
      const json = run('report', '--id', `synthetic-${suffix}-report`, '--format', 'json');
      expect(json.status).toBe(0);
      expect(JSON.parse(json.stdout)).toMatchObject({ comparison: { integrity: { state: expected } }, baselineAnnotation: suffix === 'good' || suffix === 'file-manifest' ? null : { provisional: true, limitations: ['synthetic limitation'] } });
      expect(run('compare', '--experiment', id, '--mode', 'legacy', '--report', `synthetic-${suffix}-report`).status).toBe(1); expect(readFileSync(path, 'utf8')).toBe(original);
      expect(JSON.parse(readFileSync(experimentPath, 'utf8'))).toEqual(savedExperiment);
      if (suffix === 'good') {
        expect(run('compare', '--experiment', id, '--mode', 'legacy', '--report', 'synthetic-good-second.json').status).toBe(0);
        const again = JSON.parse(readFileSync(experimentPath, 'utf8')) as Experiment;
        expect(again.results).toHaveLength(2); expect(again.results[0]).toEqual(savedExperiment.results[0]);
        expect(again.results[1]).toMatchObject({ reportId: 'synthetic-good-second', integrityState: 'comparable' });
        expect(again.results[1]!.resultId).not.toBe(again.results[0]!.resultId);
      }
    }
    // Historical reports remain accessible, but their stored values are not upgraded.
    const lateAnnotationFile = fixture('synthetic-late-annotation.json', { baselineId: 'synthetic-unannotated-baseline', provisional: true, limitations: ['synthetic late limitation'] });
    expect(run('annotation', 'create', '--file', lateAnnotationFile).status).toBe(0);
    for (const format of ['text', 'json']) {
      const stale = run('report', '--id', 'synthetic-good-report', '--format', format);
      expect(stale.status).toBe(0);
      expect(stale.stdout).toContain(format === 'json' ? 'legacy-unverified' : 'HISTORICAL / UNVERIFIED');
    }
    const rerun = run('compare', '--experiment', 'synthetic-good-experiment', '--mode', 'legacy', '--report', 'synthetic-good-after-provisional');
    expect(rerun.status).toBe(0); expect(rerun.stdout).toContain('Integrity: comparable-with-caveats');
    expect(rerun.stdout).not.toMatch(/savings\s*[:=]?\s*-?\d/i);
    const annotationPath = join(data, 'baseline-annotations', 'synthetic-baseline.json');
    const experimentPath = join(data, 'experiments', 'synthetic-provisional-experiment.json');
    const experimentBefore = readFileSync(experimentPath, 'utf8');
    writeFileSync(annotationPath, '{');
    expect(run('compare', '--experiment', 'synthetic-provisional-experiment', '--mode', 'legacy', '--report', 'synthetic-corrupt-annotation').status).toBe(1);
    expect(existsSync(join(reports, 'synthetic-corrupt-annotation.json'))).toBe(false);
    expect(readFileSync(experimentPath, 'utf8')).toBe(experimentBefore);
    rmSync(annotationPath); mkdirSync(annotationPath);
    expect(run('compare', '--experiment', 'synthetic-provisional-experiment', '--mode', 'legacy', '--report', 'synthetic-unreadable-annotation').status).toBe(1);
    expect(existsSync(join(reports, 'synthetic-unreadable-annotation.json'))).toBe(false);
    expect(readFileSync(experimentPath, 'utf8')).toBe(experimentBefore);
    rmSync(annotationPath, { recursive: true });
    const analysisOnly = run('report', '--id', 'synthetic-analysis');
    expect(analysisOnly.status).toBe(0);
    expect(analysisOnly.stdout).toContain('ANALYSIS ONLY / UNVERIFIED');
    expect(existsSync(join(data, 'baseline-annotations', 'synthetic-baseline.json'))).toBe(false);
  });
});
