import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SpanRecord } from '../../../src/tokenomics/model.js';
import { ExecutionStore, writeBaselineSnapshot } from '../../../src/tokenomics/execution-store.js';
import { validateAgentMapping, resolveAgent } from '../../../src/tokenomics/optimization/agent-mapping.js';
import { validateModelNormalization, normalizeModel } from '../../../src/tokenomics/optimization/model-normalization.js';
import { analyze } from '../../../src/tokenomics/optimization/analysis.js';
import { compareExperiment } from '../../../src/tokenomics/optimization/comparison.js';
import { coverageThresholds } from '../../../src/tokenomics/optimization/integrity.js';
import { createOptimizationReport } from '../../../src/tokenomics/optimization/report.js';
import { formatAnalysis, formatComparison } from '../../../src/tokenomics/optimization/report-formatter.js';
import { generateRecommendations, buildOptimizationReport } from '../../../src/tokenomics/optimization/recommendations.js';
import { repeatedPatterns } from '../../../src/tokenomics/optimization/context-efficiency.js';
import type { AnalysisResult } from '../../../src/tokenomics/optimization/analysis.js';
import type { Experiment, RunManifest } from '../../../src/tokenomics/optimization/model.js';
import type { ReproducibilityEvidence } from '../../../src/tokenomics/optimization/reproducibility.js';
import type { MetricValues } from '../../../src/tokenomics/optimization/metrics.js';

// Synthetic telemetry only; no real prompts, responses, arguments, identities, or credentials.
function record(id: string, operation: SpanRecord['operation'], parentSpanId: string | null, agentName: string | null, input: number | null, output: number | null, model: string | null = 'synthetic-model', status: SpanRecord['statusCode'] = 'ok'): SpanRecord {
  const measurement = (value: number | null, attribute: string) => value === null ? { status: 'unavailable' as const, value: null, reason: 'missing' as const, attribute } : { status: 'measured' as const, value, attribute };
  const inputTokens = measurement(input, 'input'); const outputTokens = measurement(output, 'output');
  return { schemaVersion: 2, recordId: `trace:${id}`, executionId: 'synthetic-run', jiraKey: 'SYNTHETIC-1', traceId: 'trace', spanId: id, parentSpanId, operation,
    spanName: operation, agentName, agentType: null, agentDisplayName: null, agentDisplayNameSource: null, conversationId: null, provider: 'synthetic-provider', requestModel: model, responseModel: model,
    toolName: operation === 'execute_tool' ? 'synthetic-tool' : null, startTime: `2026-01-01T00:00:0${id.length}Z`, endTime: null, durationMs: null, statusCode: status,
    usage: { inputTokens, outputTokens, cacheReadInputTokens: measurement(input === null ? null : Math.floor(input / 2), 'cache-read'), cacheCreationInputTokens: measurement(null, 'cache-create'), cacheWriteInputTokens: measurement(input === null ? null : 1, 'cache-write'), reasoningOutputTokens: measurement(null, 'reasoning'),
      totalTokens: input !== null && output !== null ? { status: 'derived', value: input + output, derivedFrom: ['input', 'output'] } : { status: 'unavailable', value: null, reason: 'missing-inputs' } },
    observedAttributeKeys: [], droppedAttributeCount: 0, telemetry: { format: 'typed-span', sourceFile: 'synthetic.jsonl', serviceName: null, scopeName: null, ingestedAt: '2026-01-01T00:00:00Z' } };
}
function metrics(input: number | null, output: number | null, total: number | null, calls = 1): MetricValues {
  const count = (value: number | null) => ({ sum: value, measuredCount: value === null ? 0 : calls, unavailableCount: value === null ? calls : 0, complete: value !== null });
  return { input: count(input), output: count(output), total: count(total), cacheRead: count(input === null ? null : input / 2), cacheWrite: count(input === null ? null : 1), cacheCreation: count(null), reasoning: count(null), modelCalls: calls, failedCalls: 0, toolCalls: 0, invocations: 1, unattributedCalls: 0, delegations: 0, inputPerMeasuredCall: input, inputPerInvocation: input, invocationRatioPartial: input === null };
}
function analysis(input: number | null, output: number | null, total: number | null, calls = 1): AnalysisResult {
  const value = metrics(input, output, total, calls); const row = { key: 'synthetic-agent', ...value, runtimeIds: ['opaque-runtime-1'], nameSource: 'mapping' as const, originalModels: ['synthetic-model'], requestResponseDisagreement: 0 };
  const model = { key: '["synthetic-provider","synthetic-model"]', ...value, originalModels: ['synthetic-model'], requestResponseDisagreement: 0 };
  return { side: 'executions', baselineId: null, executionIds: ['synthetic-run'], duplicateExecutionLines: 0, duplicateBaselineRecordIds: 0, recordCount: calls, workflows: [{ key: 'synthetic-run', ...value }], agents: [row], models: [model], agentModels: [], unattributedCalls: 0, ancestryIssues: {}, total: { key: 'all workflows', ...value }, patterns: { consecutiveFailedCalls: 0, repeatedInvocationGroups: 0 }, mappingSource: 'synthetic', modelNormalization: null };
}
const experiment: Experiment = { experimentId: 'synthetic-experiment', comparisonMode: 'legacy', name: 'Synthetic comparison', description: 'Synthetic only', baselineId: 'synthetic-baseline', target: { type: 'workflow', name: 'synthetic-workflow' }, category: 'context-handoff', configurationFingerprints: { before: 'before-hash', after: 'after-hash' }, executionIds: { before: ['synthetic-baseline-run'], after: ['synthetic-run'] }, modelConfiguration: [{ provider: 'synthetic-provider', model: 'synthetic-model' }], workflowScope: ['PLAN'], status: 'completed', createdAt: '2026-01-01T00:00:00Z', results: [] };
function manifest(executionId: string, fingerprint: string): RunManifest {
  return { executionId, jiraKey: 'SYNTHETIC-1', workflowStages: ['PLAN'], completedThrough: 'PLAN', acceptanceCriteria: ['synthetic-criterion'], agentScope: ['synthetic-agent'], startingState: { repositories: [{ name: 'synthetic-repo', commit: 'abc', dirty: false }] }, configurationFingerprint: fingerprint, fileManifestAvailable: true, modelConfiguration: [{ provider: 'synthetic-provider', model: 'synthetic-model' }], quality: null };
}

describe('Phase 2 mapping and normalization (synthetic fixtures)', () => {
  it('maps only explicit opaque runtime IDs and preserves unrecognized spellings', () => {
    const mapping = validateAgentMapping(JSON.parse(readFileSync('tests/fixtures/tokenomics/phase2/agent-mapping.synthetic.json', 'utf8').replace(/^\uFEFF/, '')) as unknown);
    expect(resolveAgent('opaque-runtime-1', mapping)).toMatchObject({ logicalAgent: 'synthetic-agent', nameSource: 'mapping' });
    expect(resolveAgent('opaque-unknown', mapping)).toMatchObject({ logicalAgent: 'opaque-unknown', nameSource: 'telemetry' });
    const models = validateModelNormalization(JSON.parse(readFileSync('tests/fixtures/tokenomics/phase2/model-normalization.synthetic.json', 'utf8').replace(/^\uFEFF/, '')) as unknown);
    expect(normalizeModel('model-spelling-a', models)).toEqual({ original: 'model-spelling-a', normalized: 'synthetic-model', recognized: true, status: 'normalized' });
    expect(normalizeModel('different-spelling', models)).toEqual({ original: 'different-spelling', normalized: 'different-spelling', recognized: false, status: 'unmapped' });
    expect(() => validateAgentMapping({ source: 'synthetic', mappings: [{ runtimeId: 'x', logicalAgent: 'one' }, { runtimeId: 'x', logicalAgent: 'two' }] })).toThrow(/Conflicting mapping/);
  });
});

describe('Phase 2 telemetry analysis (synthetic records)', () => {
  let dataDir: string;
  beforeEach(() => { dataDir = mkdtempSync(join(tmpdir(), 'tokenomics-synthetic-')); });
  afterEach(() => { rmSync(dataDir, { recursive: true, force: true }); });
  it('uses exact baseline record IDs, detects duplicate lines, derives ancestry delegation and reports missing/cache metrics', () => {
    const records = [record('a', 'invoke_agent', null, 'opaque-runtime-1', 0, 0), record('b', 'invoke_agent', 'a', 'opaque-runtime-2', 0, 0), record('c', 'chat', 'b', 'opaque-runtime-2', 10, 4), record('d', 'execute_tool', 'a', 'opaque-runtime-1', null, null)];
    new ExecutionStore(dataDir).append(records);
    appendFileSync(join(dataDir, 'executions.jsonl'), `${JSON.stringify(records[2])}\n`);
    writeBaselineSnapshot(dataDir, 'synthetic-baseline', { recordIds: [...records.map((item) => item.recordId), records[2]!.recordId] });
    const baselinePath = join(dataDir, 'baselines', 'synthetic-baseline.json'); const baselineBefore = readFileSync(baselinePath, 'utf8'); const executionsBefore = readFileSync(join(dataDir, 'executions.jsonl'), 'utf8');
    const result = analyze({ dataDir, baselineId: 'synthetic-baseline', mapping: { source: 'fixture', mappings: [{ runtimeId: 'opaque-runtime-1', logicalAgent: 'agent-a' }, { runtimeId: 'opaque-runtime-2', logicalAgent: 'agent-b' }] } });
    expect(result.recordCount).toBe(4);
    expect(result.duplicateBaselineRecordIds).toBe(1);
    expect(result.duplicateExecutionLines).toBe(1);
    expect(result.total.input.sum).toBe(10);
    expect(result.total.unattributedCalls).toBe(0);
    expect(result.total.delegations).toBe(1);
    expect(result.agents.find((item) => item.key === 'agent-b')?.runtimeIds).toEqual(['opaque-runtime-2']);
    expect(result.agents.find((item) => item.key === 'agent-b')?.input.sum).toBe(10);
    expect(result.agents.find((item) => item.key === 'agent-b')?.cacheWrite.sum).toBe(1);
    expect(result.agents.find((item) => item.key === 'agent-b')?.inputPerInvocation).toBe(10);
    expect(readFileSync(baselinePath, 'utf8')).toBe(baselineBefore); expect(readFileSync(join(dataDir, 'executions.jsonl'), 'utf8')).toBe(executionsBefore);
    expect(() => { writeBaselineSnapshot(dataDir, 'missing-baseline', { recordIds: ['not-found'] }); analyze({ dataDir, baselineId: 'missing-baseline' }); }).toThrow(/missing record ID/);
  });

  it('keeps observed workflow and attributed agent tool counts without inventing model attribution', () => {
    new ExecutionStore(dataDir).append([
      record('agent-a', 'invoke_agent', null, 'agent-a', 0, 0),
      record('chat-a', 'chat', 'agent-a', null, 10, 1, 'model-a'),
      record('unattributed-chat', 'chat', null, null, 10, 1, 'model-b'),
      record('unattributed-tool', 'execute_tool', null, null, null, null, 'model-a'),
      { ...record('agent-b', 'invoke_agent', null, 'agent-b', 0, 0), executionId: 'run-with-attribution' },
      { ...record('chat-b', 'chat', 'agent-b', null, 10, 1, 'model-b'), executionId: 'run-with-attribution' },
      { ...record('tool-b', 'execute_tool', 'agent-b', null, null, null, 'model-b'), executionId: 'run-with-attribution' },
      { ...record('no-tools', 'chat', null, null, 10, 1, 'model-c'), executionId: 'run-without-tools' },
    ]);
    const result = analyze({ dataDir, executionIds: ['synthetic-run', 'run-with-attribution', 'run-without-tools'] });
    expect(result.total.toolCalls).toBe(2);
    expect(result.workflows.find((row) => row.key === 'synthetic-run')?.toolCalls).toBe(1);
    expect(result.workflows.find((row) => row.key === 'run-with-attribution')?.toolCalls).toBe(1);
    expect(result.workflows.find((row) => row.key === 'run-without-tools')?.toolCalls).toBe(0);
    expect(result.agents.find((row) => row.key === 'agent-a')?.toolCalls).toBe(0);
    expect(result.agents.find((row) => row.key === 'agent-b')?.toolCalls).toBe(1);
    expect(result.models).toHaveLength(3);
    expect(result.agentModels).toHaveLength(2);
    expect(result.workflowModels).toHaveLength(4);
    for (const rows of [result.models, result.agentModels, result.workflowModels!]) {
      expect(rows.every((row) => row.toolCalls === null)).toBe(true);
    }
    const serialized = JSON.parse(JSON.stringify(result)) as AnalysisResult;
    expect(serialized.models.every((row) => row.toolCalls === null)).toBe(true);
    expect(serialized.agentModels.every((row) => row.toolCalls === null)).toBe(true);
    expect(serialized.workflowModels?.every((row) => row.toolCalls === null)).toBe(true);
    expect(formatAnalysis(result)).toContain('tool calls unavailable');
  });

  it('reconciles unrecognized calls across workflows, models and attributed agents without counting unattributed calls as agent calls', () => {
    const records = [
      record('agent-a', 'invoke_agent', null, 'agent-a', 0, 0),
      record('agent-b', 'invoke_agent', null, 'agent-b', 0, 0),
      record('a-unknown', 'chat', 'agent-a', null, 10, 1, 'unknown-model'),
      record('a-known', 'chat', 'agent-a', null, 10, 1, 'known-model'),
      { ...record('b-mixed', 'chat', 'agent-b', null, 10, 1, 'known-model'), responseModel: 'unknown-model' },
      record('unattributed-unknown', 'chat', null, null, 10, 1, 'unknown-model'),
      record('unattributed-known', 'chat', null, null, 10, 1, 'known-model'),
      record('unattributed-no-model', 'chat', null, null, 10, 1, null),
      record('tool', 'execute_tool', 'agent-a', null, null, null, 'unknown-model'),
      { ...record('other-run', 'chat', null, null, 10, 1, 'unknown-model'), executionId: 'synthetic-run-2' },
    ];
    new ExecutionStore(dataDir).append(records);
    const result = analyze({
      dataDir, executionIds: ['synthetic-run', 'synthetic-run-2'],
      normalization: { rules: [{ alias: 'known-model', canonical: 'canonical-model', source: 'synthetic' }] },
    });
    const count = (rows: typeof result.models): number => rows.reduce((sum, row) => sum + (row.unrecognizedModelCalls ?? 0), 0);

    expect(result.total.modelCalls).toBe(7);
    expect(result.unattributedCalls).toBe(4);
    expect(result.workflows.find((row) => row.key === 'synthetic-run')).toMatchObject({ modelCalls: 6, unattributedCalls: 3, unrecognizedModelCalls: 3 });
    expect(result.workflows.find((row) => row.key === 'synthetic-run-2')).toMatchObject({ modelCalls: 1, unattributedCalls: 1, unrecognizedModelCalls: 1 });
    expect(result.agents.find((row) => row.key === 'agent-a')).toMatchObject({ modelCalls: 2, unrecognizedModelCalls: 1 });
    expect(result.agents.find((row) => row.key === 'agent-b')).toMatchObject({ modelCalls: 1, unrecognizedModelCalls: 1 });
    expect(result.models.find((row) => row.model === '["synthetic-provider","unknown-model"]')).toMatchObject({ modelCalls: 4, unrecognizedModelCalls: 4 });
    expect(result.models.find((row) => row.model === '["synthetic-provider","canonical-model"]')).toMatchObject({ modelCalls: 2, unrecognizedModelCalls: 0 });
    expect(result.models.find((row) => row.model === '["synthetic-provider","(unavailable)"]')).toMatchObject({ modelCalls: 1, unrecognizedModelCalls: 0 });
    expect(count(result.models)).toBe(4);
    expect(count(result.workflows)).toBe(4);
    expect(count(result.agents)).toBe(2);
    expect(count(result.agentModels)).toBe(2);
    expect(count(result.models) - count(result.agents)).toBe(2);
  });

  it('reconciles normalized, canonical, unmapped and missing calls and tokens across model dimensions', () => {
    new ExecutionStore(dataDir).append([
      record('agent', 'invoke_agent', null, 'agent-a', 0, 0),
      record('mapped', 'chat', 'agent', null, 10, 2, 'alias'),
      record('canonical', 'chat', 'agent', null, 20, 3, 'canonical'),
      record('unknown', 'chat', 'agent', null, 30, 4, 'unknown'),
      record('missing', 'chat', null, null, 40, 5, null),
      { ...record('mixed', 'chat', null, null, 50, 6, 'alias'), responseModel: 'unknown', executionId: 'other-run' },
    ]);
    const executionIds = ['synthetic-run', 'other-run'];
    const normalization = validateModelNormalization({ rules: [{ alias: 'alias', canonical: 'canonical', source: 'synthetic' }] });
    const result = analyze({ dataDir, executionIds, normalization });
    const expected = { normalized: 1, canonical: 1, unmapped: 2, unconfigured: 0, missing: 1 };
    expect(result.total).toMatchObject({ modelCalls: 5, unrecognizedModelCalls: 2, modelStatusCounts: expected, total: { sum: 170 } });
    const canonical = result.models.find((row) => row.model === '["synthetic-provider","canonical"]');
    expect(canonical).toMatchObject({ modelCalls: 2, total: { sum: 35 }, originalModels: ['alias', 'canonical'], modelStatusCounts: { normalized: 1, canonical: 1 } });
    expect(result.models.find((row) => row.model === '["synthetic-provider","unknown"]')).toMatchObject({
      modelCalls: 2, unattributedCalls: 1, total: { sum: 90 }, originalModels: ['alias', 'unknown'], modelStatusCounts: { unmapped: 2 },
    });
    for (const rows of [result.workflows, result.models, result.workflowModels!]) {
      expect(rows.reduce((sum, row) => sum + row.modelCalls, 0)).toBe(5);
      expect(rows.reduce((sum, row) => sum + (row.total.sum ?? 0), 0)).toBe(170);
      for (const status of Object.keys(expected) as (keyof typeof expected)[]) {
        expect(rows.reduce((sum, row) => sum + (row.modelStatusCounts?.[status] ?? 0), 0)).toBe(expected[status]);
      }
    }
    for (const rows of [result.agents, result.agentModels]) {
      expect(rows.reduce((sum, row) => sum + row.modelCalls, 0)).toBe(3);
      expect(rows.reduce((sum, row) => sum + (row.total.sum ?? 0), 0)).toBe(69);
    }
    expect(result.agentModels.find((row) => row.model === canonical?.model)).toMatchObject({ modelCalls: 2, total: { sum: 35 } });
    const unconfigured = analyze({ dataDir, executionIds });
    expect(unconfigured.total).toMatchObject({ unrecognizedModelCalls: null, modelStatusCounts: { unconfigured: 4, missing: 1 } });
    expect(unconfigured.models.find((row) => row.model === '["synthetic-provider","alias"]')).toMatchObject({ unrecognizedModelCalls: null, originalModels: ['alias'] });
    const empty = analyze({ dataDir, executionIds, normalization: { rules: [] } });
    expect(empty.total).toMatchObject({ unrecognizedModelCalls: 4, modelStatusCounts: { unmapped: 4, missing: 1 } });
  });

  it('rejects synthetic baseline path traversal before reading data', () => {
    for (const baselineId of ['../synthetic', 'synthetic/other', 'synthetic\\other', '']) {
      expect(() => analyze({ dataDir, baselineId })).toThrow(/Invalid name/);
    }
  });
  it('does not count synthetic cyclic or broken ancestry as delegation', () => {
    const records = [
      record('root', 'invoke_agent', null, 'agent-a', 0, 0),
      record('child', 'invoke_agent', 'root', 'agent-b', 0, 0),
      record('cycle-a', 'invoke_agent', 'cycle-b', 'agent-c', 0, 0),
      record('cycle-b', 'invoke_agent', 'cycle-a', 'agent-d', 0, 0),
      record('orphan', 'invoke_agent', 'missing', 'agent-e', 0, 0),
      record('call', 'chat', 'child', null, 10, 4),
    ];
    new ExecutionStore(dataDir).append(records);
    const result = analyze({ dataDir, executionIds: ['synthetic-run'] });
    expect(result.total.delegations).toBe(1);
    expect(result.ancestryIssues['cyclic-parent-chain']).toBe(2);
    expect(result.ancestryIssues['broken-parent-chain']).toBe(1);
    expect(result.total.input.sum).toBe(10);
    expect(result.agents.find((agent) => agent.key === 'agent-b')?.input.sum).toBe(10);
  });
  it('counts a synthetic delegation established below a broken ancestor while reporting the break', () => {
    const records = [
      record('root', 'invoke_agent', 'missing-parent', 'synthetic-parent-agent', 0, 0),
      record('task', 'execute_tool', 'root', null, null, null),
      record('child', 'invoke_agent', 'task', 'synthetic-child-agent', 0, 0),
    ];
    new ExecutionStore(dataDir).append(records);
    const result = analyze({ dataDir, executionIds: ['synthetic-run'] });
    expect(result.total.delegations).toBe(1);
    expect(result.workflows[0]?.delegations).toBe(1);
    expect(result.agents.find((agent) => agent.key === 'synthetic-child-agent')?.delegations).toBe(1);
    expect(result.ancestryIssues['broken-parent-chain']).toBe(3);
  });
  it('keeps synthetic missing measurements and zero denominators unavailable', () => {
    new ExecutionStore(dataDir).append([record('missing', 'chat', null, null, null, null)]);
    const result = analyze({ dataDir, executionIds: ['synthetic-run'] });
    expect(result.total.input).toMatchObject({ sum: null, measuredCount: 0, unavailableCount: 1 });
    expect(result.total.inputPerMeasuredCall).toBeNull();
    expect(result.total.inputPerInvocation).toBeNull();
    expect(result.unattributedCalls).toBe(1);
    expect(result.agents).toEqual([]);
  });
});

describe('Phase 2 comparison and report (synthetic evidence)', () => {
  it('rejects a v2 comparison missing every reproducibility block instead of falling back to legacy', () => {
    const before = analysis(100, 20, 120); before.executionIds = ['synthetic-baseline-run'];
    const after = analysis(80, 10, 90);
    const v2Experiment = { ...experiment, comparisonMode: 'v2' as const };
    expect(() => compareExperiment(v2Experiment, before, after,
      [manifest('synthetic-baseline-run', 'before-hash')], [manifest('synthetic-run', 'after-hash')]))
      .toThrow(/requires reproducibility evidence for every run/);
    const historical = compareExperiment(experiment, before, after,
      [manifest('synthetic-baseline-run', 'before-hash')], [manifest('synthetic-run', 'after-hash')], undefined, undefined, undefined, undefined, 'legacy');
    expect(historical.mode).toBe('legacy');
    expect(historical.total.savings).toBe(30);
    expect(historical.total.successfulCallSavings).toBeNull();
  });
  it('calculates savings, negative differences, partial measurements and zero-baseline percentages', () => {
    const before = analysis(100, 20, 120); before.executionIds = ['synthetic-baseline-run']; const after = analysis(80, 10, 90);
    const valid = compareExperiment(experiment, before, after, [manifest('synthetic-baseline-run', 'before-hash')], [manifest('synthetic-run', 'after-hash')]);
    expect(valid.integrity.state).toBe('comparable'); expect(valid.total.savings).toBe(30); expect(valid.total.savingsPct).toBe(25);
    const negativeBefore = { ...after, executionIds: ['synthetic-baseline-run'] }; const negativeAfter = { ...before, executionIds: ['synthetic-run'] };
    const negative = compareExperiment(experiment, negativeBefore, negativeAfter, [manifest('synthetic-baseline-run', 'before-hash')], [manifest('synthetic-run', 'after-hash')]);
    expect(negative.total.savings).toBe(-30);
    const partial = compareExperiment(experiment, Object.assign(analysis(100, null, null), { executionIds: ['synthetic-baseline-run'] }), analysis(80, null, null), [manifest('synthetic-baseline-run', 'before-hash')], [manifest('synthetic-run', 'after-hash')]);
    expect(partial.total.label).toBe('unavailable'); expect(partial.total.savings).toBeNull();
    const zero = compareExperiment(experiment, Object.assign(analysis(0, 0, 0), { executionIds: ['synthetic-baseline-run'] }), analysis(0, 1, 1), [manifest('synthetic-baseline-run', 'before-hash')], [manifest('synthetic-run', 'after-hash')]);
    expect(zero.total.savingsPct).toBeNull();
  });
  it('suppresses savings for missing manifests, mismatched scope and model changes; reports no after runs', () => {
    const before = analysis(100, 20, 120); before.executionIds = ['synthetic-baseline-run']; const after = analysis(80, 10, 90);
    const missing = compareExperiment(experiment, before, after, [null], [null]);
    expect(missing.integrity.state).toBe('not-comparable'); expect(missing.total.savings).toBeNull();
    const changedManifest = { ...manifest('synthetic-run', 'after-hash'), modelConfiguration: [{ provider: 'synthetic-provider', model: 'other-model' }] };
    const changed = compareExperiment(experiment, before, after, [manifest('synthetic-baseline-run', 'before-hash')], [changedManifest]);
    expect(changed.integrity.state).toBe('comparable-with-caveats'); expect(changed.total.label).toBe('Observed difference — not attributable to optimization'); expect(changed.total.savings).toBeNull();
    const wrongScope = { ...experiment, workflowScope: ['OTHER'] };
    expect(compareExperiment(wrongScope, before, after, [manifest('synthetic-baseline-run', 'before-hash')], [manifest('synthetic-run', 'after-hash')]).integrity.state).toBe('not-comparable');
    const approved = { ...manifest('synthetic-run', 'after-hash'), jiraKey: 'SYNTHETIC-2', approvedEquivalentTask: { approvedBy: 'synthetic-reviewer', reason: 'Synthetic approved equivalent.' } };
    expect(compareExperiment(experiment, before, after, [manifest('synthetic-baseline-run', 'before-hash')], [approved]).integrity.state).toBe('comparable');
    const overlap = { ...experiment, executionIds: { before: ['synthetic-baseline-run'], after: ['synthetic-baseline-run'] } };
    expect(compareExperiment(overlap, before, after, [manifest('synthetic-baseline-run', 'before-hash')], [manifest('synthetic-run', 'after-hash')]).integrity.state).toBe('not-comparable');
    const emptyAfter = analysis(null, null, null, 0); emptyAfter.executionIds = [];
    expect(compareExperiment(experiment, before, emptyAfter, [manifest('synthetic-baseline-run', 'before-hash')], []).noOptimizedRuns).toBe(true);
  });
  it('writes an exclusive JSON report and keeps CLI text aligned with unavailable semantics', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tokenomics-report-'));
    try {
      const a = analysis(null, null, null); const created = createOptimizationReport(dir, 'synthetic-report', a, null, new Date('2026-01-01T00:00:00Z'));
      expect(readFileSync(created.path, 'utf8')).toContain('"sum": null');
      expect(formatAnalysis(a, created.report)).toContain('Selected execution tokens: unavailable');
      expect(formatAnalysis(analysis(100, 20, 120))).toContain('Selected execution tokens: 120');
      expect(() => createOptimizationReport(dir, 'synthetic-report', a)).toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('Batch A integrity and comparisons (synthetic only)', () => {
  function pair() {
    const before = analysis(100, 20, 120, 10); before.executionIds = ['synthetic-baseline-run'];
    const after = analysis(80, 10, 90, 10);
    return { before, after, beforeManifest: manifest('synthetic-baseline-run', 'before-hash'), afterManifest: manifest('synthetic-run', 'after-hash') };
  }
  it('blocks mismatched execution scopes, missing telemetry, and mismatched manifest IDs', () => {
    const { before, after, beforeManifest, afterManifest } = pair();
    const run = (b: AnalysisResult, a: AnalysisResult, bm: RunManifest, am: RunManifest) => compareExperiment(experiment, b, a, [bm], [am]);
    expect(run({ ...before, executionIds: ['wrong-before'] }, after, beforeManifest, afterManifest).integrity.state).toBe('not-comparable');
    expect(run(before, { ...after, executionIds: ['wrong-after'] }, beforeManifest, afterManifest).integrity.state).toBe('not-comparable');
    expect(run(before, { ...after, workflows: [], recordCount: 0 }, beforeManifest, afterManifest).integrity.state).toBe('not-comparable');
    expect(run(before, after, { ...beforeManifest, executionId: 'wrong' }, afterManifest).integrity.state).toBe('not-comparable');
    expect(run(before, after, beforeManifest, { ...afterManifest, executionId: 'wrong' }).integrity.state).toBe('not-comparable');
    const declaredMore = { ...experiment, executionIds: { ...experiment.executionIds, after: ['synthetic-run', 'synthetic-missing-run'] } };
    expect(compareExperiment(declaredMore, before, after, [beforeManifest], [afterManifest, manifest('synthetic-missing-run', 'after-hash')]).integrity.state).toBe('not-comparable');
  });
  it('blocks synthetic savings for a provisional baseline annotation', () => {
    const { before, after, beforeManifest, afterManifest } = pair();
    const annotation = { baselineId: 'synthetic-baseline', provisional: true, limitations: ['synthetic limitation'] };
    const result = compareExperiment(experiment, before, after, [beforeManifest], [afterManifest], undefined, undefined, annotation);
    expect(result.integrity.state).toBe('comparable-with-caveats');
    expect(result.integrity.caveats.join(' ')).toContain('Baseline annotation marks this baseline provisional.');
    expect(JSON.stringify(result)).not.toMatch(/"savings"\s*:\s*-?\d/i);
    expect(formatComparison(result)).not.toMatch(/savings\s*[:=]?\s*-?\d/i);
    expect(result.total.savings).toBeNull();
    expect(compareExperiment(experiment, before, after, [beforeManifest], [afterManifest], undefined, undefined, { ...annotation, provisional: false }).integrity.state).toBe('comparable');
    expect(compareExperiment(experiment, before, after, [beforeManifest], [afterManifest], undefined, undefined, { ...annotation, baselineId: 'synthetic-other' }).integrity.state).toBe('not-comparable');
  });
  it('blocks synthetic savings for missing file manifests on either run and preserves hard failures', () => {
    const { before, after, beforeManifest, afterManifest } = pair();
    for (const [bm, am] of [[{ ...beforeManifest, fileManifestAvailable: false }, afterManifest], [beforeManifest, { ...afterManifest, fileManifestAvailable: false }]] as const) {
      const result = compareExperiment(experiment, before, after, [bm], [am]);
      expect(result.integrity.state).toBe('comparable-with-caveats');
      expect(result.integrity.caveats.join(' ')).toContain('missing a full file manifest');
      expect(JSON.stringify(result)).not.toMatch(/"savings"\s*:\s*-?\d/i);
      expect(formatComparison(result)).not.toMatch(/savings\s*[:=]?\s*-?\d/i);
      expect(result.total.savings).toBeNull();
    }
    const hard = compareExperiment(experiment, before, after, [{ ...beforeManifest, fileManifestAvailable: false }], [{ ...afterManifest, completedThrough: 'VERIFY' }], undefined, undefined, { baselineId: 'synthetic-baseline', provisional: true, limitations: ['synthetic'] });
    expect(hard.integrity.state).toBe('not-comparable');
    expect(hard.integrity.caveats.join(' ')).toMatch(/provisional.*missing a full file manifest/i);
    expect(hard.total.savings).toBeNull();
  });
  it('rejects different or unknown completedThrough values', () => {
    const { before, after, beforeManifest, afterManifest } = pair();
    const different = compareExperiment(experiment, before, after, [beforeManifest], [{ ...afterManifest, completedThrough: 'VERIFY' }]);
    expect(different.integrity.state).toBe('not-comparable');
    expect(different.integrity.reasons.join(' ')).toContain('completedThrough');
    expect(compareExperiment(experiment, before, after, [beforeManifest], [{ ...afterManifest, completedThrough: null }]).integrity.state).toBe('not-comparable');
  });
  it('detects call and total-token share shifts over five percentage points with the same model set', () => {
    const { beforeManifest, afterManifest } = pair();
    const configured = [{ provider: 'synthetic-provider', model: 'model-a' }, { provider: 'synthetic-provider', model: 'model-b' }];
    const row = (model: string, calls: number, tokens: number) => ({ key: model, ...metrics(tokens, 0, tokens, calls), originalModels: [model] });
    const make = (firstCalls: number, firstTokens: number, id: string): AnalysisResult => {
      const result = analysis(100, 0, 100, 100); result.executionIds = [id]; result.workflows[0]!.key = id;
      result.models = [row('model-a', firstCalls, firstTokens), row('model-b', 100 - firstCalls, 100 - firstTokens)]; return result;
    };
    const b = make(50, 50, 'synthetic-baseline-run');
    const compare = (a: AnalysisResult) => compareExperiment(experiment, b, a, [{ ...beforeManifest, modelConfiguration: configured }], [{ ...afterManifest, modelConfiguration: configured }]);
    expect(compare(make(55, 55, 'synthetic-run')).integrity.state).toBe('comparable');
    const calls = compare(make(56, 50, 'synthetic-run'));
    const tokens = compare(make(50, 56, 'synthetic-run'));
    expect(calls.integrity.state).toBe('comparable-with-caveats'); expect(calls.modelDifferences.changed).toBe(true);
    expect(tokens.integrity.state).toBe('comparable-with-caveats'); expect(tokens.modelDifferences.changed).toBe(true);
    expect(tokens.modelDifferences.shares[0]!.baselineTokenPct).toBeCloseTo(50); expect(tokens.modelDifferences.shares[0]!.optimizedTokenPct).toBeCloseTo(56);
    expect(tokens.total.savings).toBeNull();
    const unknownTokens = make(50, 50, 'synthetic-run');
    unknownTokens.total.total = { sum: null, measuredCount: 0, unavailableCount: 100, complete: false };
    expect(compare(unknownTokens).integrity.state).toBe('comparable-with-caveats');
  });
  it('downgrades partial measured sums and displays both coverage counts without calling them savings', () => {
    const { before, after, beforeManifest, afterManifest } = pair();
    before.total.input = { sum: 100, measuredCount: 9, unavailableCount: 1, complete: false };
    const result = compareExperiment(experiment, before, after, [beforeManifest], [afterManifest]);
    expect(result.integrity.state).toBe('comparable-with-caveats');
    expect(result.input).toMatchObject({ savings: null, savingsPct: null, difference: 20, differencePct: 20, partial: true, label: 'Observed difference — not attributable to optimization', baselineCoverage: { measuredCount: 9, unavailableCount: 1 }, optimizedCoverage: { measuredCount: 10, unavailableCount: 0 } });
    expect(result.total.savings).toBeNull(); expect(result.workflowMetrics.modelCalls.savings).toBeNull();
    expect(formatComparison(result)).toContain('coverage baseline 9/10, optimized 10/10');
  });
  it('compares all requested synthetic dimensions at workflow, agent and model levels safely', () => {
    const { before, after, beforeManifest, afterManifest } = pair();
    for (const row of [before.total, ...before.agents, ...before.models]) { row.reasoning = { sum: 5, measuredCount: 1, unavailableCount: 0, complete: true }; row.toolCalls = 3; }
    for (const row of [after.total, ...after.agents, ...after.models]) { row.reasoning = { sum: 8, measuredCount: 1, unavailableCount: 0, complete: true }; row.toolCalls = 5; }
    const result = compareExperiment(experiment, before, after, [beforeManifest], [afterManifest]);
    const names = ['input', 'output', 'total', 'cacheRead', 'cacheWrite', 'reasoning', 'modelCalls', 'failedCalls', 'toolCalls'];
    for (const values of [result.workflowMetrics, result.agentBreakdown[0]!.metrics, result.modelBreakdown[0]!.metrics]) {
      expect(Object.keys(values).sort()).toEqual([...names].sort());
      expect(values.reasoning.savings).toBe(-3); expect(values.reasoning.savingsPct).toBe(-60);
      expect(values.input.baselineCoverage).not.toBeNull(); expect(values.input.optimizedCoverage).not.toBeNull();
    }
    expect(result.workflowMetrics.toolCalls.savings).toBe(-2); expect(result.agentBreakdown[0]!.metrics.toolCalls.savings).toBe(-2);
    expect(result.modelBreakdown[0]!.metrics.toolCalls.label).toBe('unavailable');
    expect(result.workflowMetrics.failedCalls.savingsPct).toBeNull();
    before.total.toolCalls = null;
    const unavailable = compareExperiment(experiment, before, after, [beforeManifest], [afterManifest]);
    expect(unavailable.workflowMetrics.toolCalls).toMatchObject({ baseline: null, baselineCoverage: null, optimized: 5, label: 'unavailable' });
    before.total.toolCalls = 0;
    const zero = compareExperiment(experiment, before, after, [beforeManifest], [afterManifest]);
    expect(zero.workflowMetrics.toolCalls).toMatchObject({ baseline: 0, optimized: 5, baselineCoverage: { measuredCount: 1, unavailableCount: 0, complete: true } });
  });
  it('uses the exact caveat label and emits no difference for non-comparable runs', () => {
    const { before, after, beforeManifest, afterManifest } = pair();
    const caveated = compareExperiment(experiment, before, after, [beforeManifest], [{ ...afterManifest, modelConfiguration: [{ provider: 'synthetic', model: 'other' }] }]);
    const label = 'Observed difference — not attributable to optimization';
    expect(caveated.total.label).toBe(label); expect(JSON.stringify(caveated)).toContain(label); expect(formatComparison(caveated)).toContain(label);
    expect(caveated.total.difference).toBe(30); expect(caveated.total.differencePct).toBe(25);
    const rejected = compareExperiment(experiment, before, after, [beforeManifest], [{ ...afterManifest, completedThrough: 'VERIFY' }]);
    expect(rejected.integrity.reasons.length).toBeGreaterThan(0);
    for (const metric of Object.values(rejected.workflowMetrics)) { expect(metric.savings).toBeNull(); expect(metric.difference).toBeNull(); expect(metric.differencePct).toBeNull(); }
    expect(formatComparison(rejected)).toContain('Reason:'); expect(formatComparison(rejected)).not.toContain(label);
  });
});

describe('Synthetic evidence-backed recommendations and reports', () => {
  it('includes each explicitly mapped priority target even when it is not a top consumer', () => {
    const result = analysis(100, 20, 120);
    result.mappingSource = 'synthetic mapping source';
    const template = result.agents[0]!;
    result.agents = ['sdlc-orchestrator', 'implementation', 'test-verification'].map((key, index) => ({
      ...template, key, nameSource: 'mapping' as const, runtimeIds: [`synthetic-runtime-${index}`], input: { ...template.input, sum: index + 1 },
    }));
    result.agents.push(...['high-a', 'high-b', 'high-c'].map((key) => ({ ...template, key, input: { ...template.input, sum: 30 } })));
    const recommendations = generateRecommendations(result);
    expect(recommendations.filter((item) => item.type === 'investigation-target')).toHaveLength(3);
    expect(recommendations.filter((item) => item.type === 'mapped-initial-target').map((item) => item.target)).toEqual(['sdlc-orchestrator', 'implementation', 'test-verification']);
    expect(recommendations.every((item) => item.evidence.length > 0 && item.caveat.length > 0)).toBe(true);
    expect(recommendations.find((item) => item.target === 'sdlc-orchestrator')!.evidence).toContain('mappingSource=synthetic mapping source');
    result.agents[0]!.nameSource = 'telemetry';
    expect(generateRecommendations(result).some((item) => item.type === 'mapped-initial-target' && item.target === 'sdlc-orchestrator')).toBe(false);
    result.mappingSource = null;
    expect(generateRecommendations(result).some((item) => item.type === 'mapped-initial-target')).toBe(false);
  });
  it('groups repeated synthetic model calls only by same execution, parent and model metadata', () => {
    const calls = [record('a', 'chat', 'parent', null, 2, 1), record('b', 'chat', 'parent', null, 2, 1),
      { ...record('c', 'chat', 'parent', null, 2, 1), executionId: 'synthetic-other' },
      record('d', 'chat', null, null, 2, 1), record('e', 'chat', null, null, 2, 1),
      record('f', 'chat', 'another-parent', null, 2, 1, null), record('g', 'chat', 'another-parent', null, 2, 1, null)];
    const patterns = repeatedPatterns([], calls); expect(patterns.repeatedModelCallGroups).toBe(1);
    const result = analysis(100, 20, 120); result.patterns = patterns; result.total.delegations = 2;
    const recommendations = generateRecommendations(result);
    expect(recommendations.find((item) => item.type === 'repeated-model-calls')?.evidence).toEqual(['repeatedModelCallGroups=1']);
    expect(recommendations.find((item) => item.type === 'delegation-review')?.evidence).toEqual(['nestedInvokeAgentDelegations=2']);
    expect(recommendations.find((item) => item.type === 'repeated-model-calls')?.caveat).toMatch(/does not establish/);
  });
  it('renders synthetic non-comparable reports with measured breakdowns and recommendations but no comparison figures', () => {
    const before = analysis(100, 20, 120); before.executionIds = ['synthetic-baseline-run'];
    const after = analysis(80, 10, 90);
    const comparison = compareExperiment(experiment, before, after, [manifest('synthetic-baseline-run', 'before-hash')], [{ ...manifest('synthetic-run', 'after-hash'), completedThrough: 'VERIFY' }]);
    const report = buildOptimizationReport(after, comparison, new Date('2026-01-01T00:00:00Z'));
    const text = formatAnalysis(after, report);
    expect(text).toContain('Executive summary'); expect(text).toContain('Integrity: not-comparable');
    expect(text).toContain('Model breakdown:'); expect(text).toContain('synthetic-model');
    expect(text).toContain('Reason: workflow-stages:'); expect(text).toContain('Baseline tokens: 120'); expect(text).toContain('Optimized tokens: 90');
    expect(text).toContain('Workflow breakdown (measured values)'); expect(text).toContain('workflow input: baseline 100, optimized 80');
    expect(text).toContain('Agent breakdown (measured values)'); expect(text).toContain('agent synthetic-agent input: baseline 100, optimized 80');
    expect(text).toContain('Recommendations (telemetry-derived'); expect(text).toContain('synthetic-agent: Human-investigate');
    expect(text).not.toContain('%'); expect(text).not.toContain('sharePct');
    expect(text).not.toMatch(/(?:savings|difference|percentage)\s*[:=]\s*-?\d/i);
    expect(formatComparison(comparison)).toContain('workflow input: baseline 100, optimized 80');
  });
  it('shows synthetic agent cache-read and cache-write for both sides without inventing missing values', () => {
    const before = analysis(100, 20, 120); before.executionIds = ['synthetic-baseline-run'];
    const after = analysis(80, 10, 90);
    before.agents[0]!.cacheWrite = { sum: 3, measuredCount: 1, unavailableCount: 0, complete: true };
    after.agents[0]!.cacheWrite = { sum: 7, measuredCount: 1, unavailableCount: 0, complete: true };
    const comparison = compareExperiment(experiment, before, after, [manifest('synthetic-baseline-run', 'before-hash')], [manifest('synthetic-run', 'after-hash')]);
    const report = buildOptimizationReport(after, comparison, new Date('2026-01-01T00:00:00Z'));
    expect(formatAnalysis(after, report)).toContain('cache-read: 50/40; cache-write: 3/7');
    expect(formatAnalysis(before)).toContain('cache-read: 50; cache-write: 3');
    after.agents[0]!.cacheWrite = { sum: null, measuredCount: 0, unavailableCount: 1, complete: false };
    const missing = compareExperiment(experiment, before, after, [manifest('synthetic-baseline-run', 'before-hash')], [manifest('synthetic-run', 'after-hash')]);
    expect(formatAnalysis(after, buildOptimizationReport(after, missing))).toContain('cache-write: 3/unavailable');
  });
  it('renders synthetic report runtime IDs, both-side coverage, model shares and quality fields', () => {
    const before = analysis(100, 20, 120); before.executionIds = ['synthetic-baseline-run'];
    const after = analysis(80, 10, 90);
    const beforeManifest = manifest('synthetic-baseline-run', 'before-hash');
    const afterManifest = { ...manifest('synthetic-run', 'after-hash'), quality: { acceptanceCriteriaCompletion: 'synthetic pass', testResults: 'synthetic tests', codeReviewOutcome: 'synthetic review', workflowCompletion: 'synthetic complete', humanReviewStatus: 'synthetic pending' } };
    const comparison = compareExperiment(experiment, before, after, [beforeManifest], [afterManifest]);
    const report = buildOptimizationReport(after, comparison, new Date('2026-01-01T00:00:00Z'));
    const text = formatComparison(comparison);
    expect(text).toContain('runtime IDs: opaque-runtime-1');
    expect(text).toContain('coverage baseline 1/1, optimized 1/1');
    expect(text).toContain('baseline 120, optimized 90; savings 30 (25.00%)');
    expect(text).toContain('Workflow unattributed calls:'); expect(text).toContain('Model share');
    expect(text).toContain('synthetic tests');
    expect(formatAnalysis(after, report)).toContain('Context efficiency (measured metadata only)');
    expect(JSON.stringify(report)).toContain('synthetic pending');
  });
});


describe('missing reproducibility verification evidence is fail-closed', () => {
  it('suppresses claims when either side supplies reproducibility metadata', () => {
    const before = analysis(100, 20, 120); before.executionIds = ['synthetic-baseline-run'];
    const after = analysis(80, 10, 90);
    const original = manifest('synthetic-baseline-run', 'before-hash');
    const enhanced = { ...original, reproducibility: {
      baselineId: null, launchSnapshotId: 'launch', completionSnapshotId: 'completion', launchSnapshotSha256: 'b'.repeat(64), completionSnapshotSha256: 'c'.repeat(64),
      startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T01:00:00Z', finalState: { repositories: [] },
      agentMappingSha256: null, modelNormalizationSha256: null, telemetryFile: { name: 'data.jsonl', sha256: 'a'.repeat(64) },
      testEvidence: [], acceptance: null, codeReview: null,
      delivery: { draftPr: 'unknown' as const, humanReview: 'pending' as const, merge: 'not-merged' as const }, approvals: [], externalBlockers: [],
    } };
    expect(() => compareExperiment({ ...experiment, comparisonMode: 'v2' }, before, after, [enhanced], [manifest('synthetic-run', 'after-hash')])).toThrow(/reproducibility evidence for every run/);
  });
});


function reproducibilitySetup() {
    const base = manifest('synthetic-baseline-run', 'same'); const opt = manifest('synthetic-run', 'same');
    const block: NonNullable<RunManifest['reproducibility']> = {
      baselineId: null, launchSnapshotId: 'launch', completionSnapshotId: 'completion', launchSnapshotSha256: 'b'.repeat(64), completionSnapshotSha256: 'c'.repeat(64), startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T01:00:00Z',
      finalState: { repositories: [] }, agentMappingSha256: null, modelNormalizationSha256: null, telemetryFile: { name: 'data.jsonl', sha256: 'a'.repeat(64) },
      testEvidence: [{ command: 'test', exitCode: 0, passed: 10, failed: 0 }], acceptance: { met: 10, total: 10 }, codeReview: { verdict: 'approved', blockingFindings: 0 },
      delivery: { draftPr: 'created', humanReview: 'pending', merge: 'not-merged' }, approvals: [], externalBlockers: [],
    };
    base.reproducibility = structuredClone(block); opt.reproducibility = structuredClone(block); opt.reproducibility.telemetryFile = { name: 'other.jsonl', sha256: 'b'.repeat(64) };
    base.startingState.repositories.push({ name: 'product', commit: 'def', dirty: false });
    opt.startingState.repositories.push({ name: 'product', commit: 'def', dirty: false });
    const snap = { schemaVersion: 1 as const, snapshotId: 'launch', capturedAt: '', fingerprint: 'same', roots: [{ name: 'synthetic-repo', role: 'orchestrator' as const, files: [] }, { name: 'product', role: 'product' as const, files: [] }], entries: [], settings: {}, declared: {}, repositories: base.startingState.repositories, environment: { node: '', git: '', platform: '' } };
    const run = { launch: { snapshot: snap, status: 'pass' as const }, completion: { snapshot: { ...snap, snapshotId: 'completion' }, status: 'pass' as const }, drift: [], launchDifferences: [], isolation: 'pass' as const, startTimes: ['2026-01-01T00:00:00Z'] };
    const evidence: ReproducibilityEvidence = { runs: { [base.executionId]: structuredClone(run), [opt.executionId]: structuredClone(run) }, mappingSha256: null, normalizationSha256: null };
    const exp = { ...experiment, comparisonMode: 'v2' as const, configurationFingerprints: { before: 'same', after: 'same' }, intendedConfigurationChanges: ['root:file', 'settings:key', 'declared:key'] };
    const before = analysis(100, 20, 120); before.executionIds = [base.executionId];
    const after = analysis(80, 10, 90);
    return { base, opt, evidence, exp, before, after, run: () => compareExperiment(exp, before, after, [base], [opt], undefined, undefined, undefined, evidence).integrity };
  }
describe('reproducibility integrity checks', () => {
  const setup = reproducibilitySetup;
  const status = (result: ReturnType<ReturnType<typeof setup>['run']>, name: string) => result.checks.find((c) => c.name === name)?.status;
  it('passes all checks and retains exact legacy behavior without the block', () => {
    const f = setup(); const result = f.run(); expect(result.state).toBe('comparable');
    for (const name of ['snapshot-verification', 'configuration-drift', 'intended-configuration-changes', 'pinned-mappings', 'telemetry-window', 'quality-evidence']) expect(status(result, name)).toBe('pass');
    delete f.base.reproducibility; delete f.opt.reproducibility;
    const legacyExperiment = { ...f.exp, comparisonMode: undefined };
    const legacy = compareExperiment(legacyExperiment, f.before, f.after, [f.base], [f.opt], undefined, undefined, undefined, undefined, 'legacy').integrity;
    expect(legacy.configurationDrift).toBeUndefined(); expect(legacy.checks.some((c) => c.name === 'telemetry-window')).toBe(false);
  });
  it.each(['snapshot-verification', 'configuration-drift', 'intended-configuration-changes', 'pinned-mappings', 'telemetry-window', 'quality-evidence'])('%s is unverifiable when evidence or a block is missing', (name) => {
    const f = setup(); delete f.evidence.runs[f.opt.executionId]; expect(status(f.run(), name)).toBe('unverifiable');
    delete f.opt.reproducibility; expect(f.run).toThrow(/reproducibility evidence for every run/);
  });
  it('fails bad, mismatched, dirty and unavailable launch snapshots', () => {
    const f = setup(); const launch = f.evidence.runs[f.opt.executionId]!.launch;
    launch.status = 'fail'; expect(status(f.run(), 'snapshot-verification')).toBe('fail');
    launch.status = 'unverifiable'; expect(status(f.run(), 'snapshot-verification')).toBe('unverifiable');
    launch.status = 'pass'; launch.snapshot!.fingerprint = 'other'; expect(status(f.run(), 'snapshot-verification')).toBe('fail');
    launch.snapshot!.fingerprint = 'same'; launch.snapshot!.repositories[0]!.dirty = true; expect(status(f.run(), 'snapshot-verification')).toBe('fail');
  });
  it('checks clean orchestrator and product roots while retaining dirty tooling metadata', () => {
    const f = setup(); const snap = f.evidence.runs[f.opt.executionId]!.launch.snapshot!;
    snap.roots.push({ name: 'tooling', role: 'tooling', files: [] });
    snap.repositories.push({ name: 'tooling', commit: 'tooling-commit', dirty: true });
    expect(status(f.run(), 'snapshot-verification')).toBe('pass');
    snap.repositories.find((r) => r.name === 'product')!.dirty = true;
    expect(status(f.run(), 'snapshot-verification')).toBe('fail');
    snap.repositories.find((r) => r.name === 'product')!.dirty = false;
    snap.repositories.find((r) => r.name === 'synthetic-repo')!.commit = 'wrong';
    expect(status(f.run(), 'snapshot-verification')).toBe('fail');
    snap.repositories.find((r) => r.name === 'synthetic-repo')!.commit = 'abc';
    const roots = [...snap.roots];
    snap.roots = roots.filter((r) => r.role !== 'product');
    expect(status(f.run(), 'snapshot-verification')).toBe('fail');
    snap.roots = roots.filter((r) => r.role !== 'orchestrator');
    expect(status(f.run(), 'snapshot-verification')).toBe('fail');
  });
  it('reports all v2 structured evidence in JSON and text, including non-comparable runs', () => {
    const f = setup();
    f.opt.reproducibility!.delivery = { draftPr: 'created', humanReview: 'rejected', merge: 'merged' };
    f.opt.reproducibility!.approvals = [{ gate: 'gate', decision: 'rejected', waitMs: 42 }];
    f.opt.reproducibility!.externalBlockers = ['blocked 50%'];
    const compare = () => compareExperiment(f.exp, f.before, f.after, [f.base], [f.opt], undefined, undefined, undefined, f.evidence);
    const result = compare();
    const evidence = { testEvidence: f.opt.reproducibility!.testEvidence, acceptance: f.opt.reproducibility!.acceptance, codeReview: f.opt.reproducibility!.codeReview, delivery: f.opt.reproducibility!.delivery, approvals: f.opt.reproducibility!.approvals, externalBlockers: f.opt.reproducibility!.externalBlockers };
    const report = JSON.parse(JSON.stringify(buildOptimizationReport(f.after, result)));
    expect(report.comparison.runEvidence).toContainEqual({ side: 'after', executionId: f.opt.executionId, evidence });
    for (const text of [formatComparison(result), formatAnalysis(f.after, buildOptimizationReport(f.after, result))]) expect(text).toContain(JSON.stringify(evidence));
    f.evidence.runs[f.opt.executionId]!.launch.status = 'fail';
    const invalid = compare(); expect(invalid.integrity.state).toBe('not-comparable');
    expect(formatComparison(invalid)).toContain(JSON.stringify(evidence));
    delete f.opt.reproducibility;
    expect(compare).toThrow(/reproducibility evidence for every run/);
  });
  it('requires identical baseline command sets and complete after sets', () => {
    const f = setup(); const second = structuredClone(f.base); second.executionId = 'second-before';
    second.reproducibility!.telemetryFile = { name: 'second.jsonl', sha256: 'd'.repeat(64) };
    f.evidence.runs[second.executionId] = structuredClone(f.evidence.runs[f.base.executionId]!);
    const evaluate = () => compareExperiment(f.exp, f.before, f.after, [f.base, second], [f.opt], undefined, undefined, undefined, f.evidence).integrity;
    const lint = { command: 'lint', exitCode: 0, passed: 1, failed: 0 };
    second.reproducibility!.testEvidence.push(lint);
    expect(status(evaluate(), 'quality-evidence')).toBe('unverifiable');
    f.base.reproducibility!.testEvidence.push({ ...lint });
    expect(status(evaluate(), 'quality-evidence')).toBe('fail');
    f.opt.reproducibility!.testEvidence.push({ ...lint });
    expect(status(evaluate(), 'quality-evidence')).toBe('pass');
    f.base.reproducibility!.testEvidence.reverse();
    expect(status(evaluate(), 'quality-evidence')).toBe('pass');
  });
  it('reports product drift but fails configuration drift and failed completion verification', () => {
    const f = setup(); const run = f.evidence.runs[f.opt.executionId]!;
    run.drift = [{ root: 'product', role: 'product', path: 'file', change: 'changed' }];
    expect(status(f.run(), 'configuration-drift')).toBe('pass'); expect(f.run().configurationDrift).toContainEqual({ executionId: f.opt.executionId, differences: run.drift });
    run.drift.push({ root: 'settings', role: 'settings', path: 'key', change: 'changed' }); expect(status(f.run(), 'configuration-drift')).toBe('fail');
    run.drift = []; run.completion.status = 'fail'; expect(status(f.run(), 'configuration-drift')).toBe('fail');
    run.completion.status = 'unverifiable'; expect(status(f.run(), 'configuration-drift')).toBe('unverifiable');
  });
  it('enforces declared launch differences on all after and identical before snapshots', () => {
    const f = setup(); const run = f.evidence.runs[f.opt.executionId]!;
    run.launchDifferences = [{ root: 'settings', role: 'settings', path: 'key', change: 'changed' }];
    expect(status(f.run(), 'intended-configuration-changes')).toBe('pass'); expect(f.run().configurationDifferences).toContainEqual({ executionId: f.opt.executionId, differences: run.launchDifferences });
    run.launchDifferences[0]!.path = 'other'; expect(status(f.run(), 'intended-configuration-changes')).toBe('fail');
    run.launchDifferences = [{ root: 'tooling', role: 'tooling', path: 'src/tokenomics/optimization/comparison.ts', change: 'changed' }];
    f.exp.intendedConfigurationChanges = ['tooling:src/tokenomics/optimization/comparison.ts'];
    expect(status(f.run(), 'intended-configuration-changes')).toBe('fail');
    run.launchDifferences = [{ root: 'sdlc', role: 'snapshot-root', path: '@files/.github/agents/**', change: 'added' }];
    expect(status(f.run(), 'intended-configuration-changes')).toBe('fail');
    run.launchDifferences = null; expect(status(f.run(), 'intended-configuration-changes')).toBe('unverifiable');
    run.launchDifferences = []; f.evidence.runs[f.base.executionId]!.launchDifferences = [{ root: 'root', role: 'tooling', path: 'file', change: 'changed' }]; expect(status(f.run(), 'intended-configuration-changes')).toBe('fail');
  });
  it('uses the worst baseline quality and checks every baseline launch', () => {
    const f = setup(); const second = structuredClone(f.base); second.executionId = 'second-before';
    second.reproducibility!.testEvidence[0]!.failed = 3; second.reproducibility!.acceptance = { met: 8, total: 10 }; second.reproducibility!.codeReview!.blockingFindings = 2;
    f.opt.reproducibility!.testEvidence[0]!.failed = 3; f.opt.reproducibility!.acceptance = { met: 8, total: 10 }; f.opt.reproducibility!.codeReview!.blockingFindings = 2;
    f.evidence.runs[second.executionId] = structuredClone(f.evidence.runs[f.base.executionId]!);
    f.exp.executionIds = { before: [f.base.executionId, second.executionId], after: [f.opt.executionId] };
    f.before.executionIds = [...f.exp.executionIds.before];
    const evaluate = () => compareExperiment(f.exp, f.before, f.after, [f.base, second], [f.opt], undefined, undefined, undefined, f.evidence).integrity;
    expect(status(evaluate(), 'quality-evidence')).toBe('pass');
    f.opt.reproducibility!.testEvidence[0]!.failed = 4; expect(status(evaluate(), 'quality-evidence')).toBe('fail');
    f.evidence.runs[second.executionId]!.launchDifferences = [{ root: 'root', role: 'tooling', path: 'file', change: 'changed' }];
    expect(status(evaluate(), 'intended-configuration-changes')).toBe('fail');
  });
  it('requires common baseline commands and non-regressing passed counts', () => {
    const f = setup(); const test = f.opt.reproducibility!.testEvidence[0]!;
    test.command = 'other'; expect(status(f.run(), 'quality-evidence')).toBe('fail'); expect(f.run().state).toBe('comparable-with-caveats');
    test.command = 'test'; test.passed = 9; expect(status(f.run(), 'quality-evidence')).toBe('fail');
    f.base.reproducibility!.testEvidence.push({ command: 'lint', exitCode: 0, passed: 1, failed: 0 }); expect(status(f.run(), 'quality-evidence')).toBe('fail');
    test.passed = null; expect(status(f.run(), 'quality-evidence')).toBe('unverifiable');
    f.opt.reproducibility!.testEvidence = []; expect(status(f.run(), 'quality-evidence')).toBe('fail');
  });
  it('compares both pinned hashes including null', () => {
    const f = setup(); f.evidence.mappingSha256 = 'a'; expect(status(f.run(), 'pinned-mappings')).toBe('fail');
    f.base.reproducibility!.agentMappingSha256 = 'a'; f.opt.reproducibility!.agentMappingSha256 = 'a'; expect(status(f.run(), 'pinned-mappings')).toBe('pass');
    f.evidence.normalizationSha256 = 'b'; expect(status(f.run(), 'pinned-mappings')).toBe('fail');
  });
  it('handles inclusive windows, missing timestamps, empty runs and out-of-window records', () => {
    const f = setup(); const run = f.evidence.runs[f.opt.executionId]!;
    run.startTimes = ['2026-01-01T00:00:00Z', '2026-01-01T01:00:00Z']; expect(status(f.run(), 'telemetry-window')).toBe('pass');
    run.startTimes = [null]; expect(status(f.run(), 'telemetry-window')).toBe('unverifiable');
    run.startTimes = []; expect(status(f.run(), 'telemetry-window')).toBe('unverifiable');
    run.startTimes = [null, '2026-01-01T01:00:01Z']; expect(status(f.run(), 'telemetry-window')).toBe('fail');
  });
  it.each(['exit', 'failed', 'acceptance', 'review'])('quality regression %s is a soft failure', (kind) => {
    const f = setup(); const b = f.opt.reproducibility!;
    if (kind === 'exit') b.testEvidence[0]!.exitCode = 1;
    if (kind === 'failed') b.testEvidence[0]!.failed = 1;
    if (kind === 'acceptance') b.acceptance!.met = 9;
    if (kind === 'review') b.codeReview!.blockingFindings = 1;
    const result = f.run(); expect(status(result, 'quality-evidence')).toBe('fail'); expect(result.state).toBe('comparable-with-caveats'); expect(result.caveats).toContain('Quality evidence indicates a regression.');
  });
  it.each(['test', 'count', 'acceptance', 'review', 'delivery'])('missing %s quality evidence is unverifiable', (kind) => {
    const f = setup(); const b = f.opt.reproducibility!;
    if (kind === 'test') b.testEvidence[0]!.passed = null;
    if (kind === 'count') b.testEvidence[0]!.failed = null;
    if (kind === 'acceptance') b.acceptance = null;
    if (kind === 'review') b.codeReview = null;
    if (kind === 'delivery') b.delivery.draftPr = 'unknown';
    expect(status(f.run(), 'quality-evidence')).toBe('unverifiable'); expect(f.run().state).toBe('not-comparable');
  });
});


describe('D1 eligibility and run statistics', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'd1-synthetic-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
  function fixture(beforeRuns: SpanRecord[][], afterRuns: SpanRecord[][]) {
    const f = reproducibilitySetup();
    const replicate = (runs: SpanRecord[][]): SpanRecord[][] => runs.length !== 1 ? runs : [runs[0]!, ...[2, 3].map((n) => runs[0]!.map((record) => ({ ...structuredClone(record), executionId: `${record.executionId}-${n}`, recordId: `${record.recordId}-${n}` })))];
    beforeRuns = replicate(beforeRuns); afterRuns = replicate(afterRuns);
    const all = [...beforeRuns, ...afterRuns].flat(); new ExecutionStore(dir).append(all);
    const beforeIds = beforeRuns.map((r) => r[0]!.executionId); const afterIds = afterRuns.map((r) => r[0]!.executionId);
    f.exp.executionIds = { before: beforeIds, after: afterIds };
    const before = analyze({ dataDir: dir, executionIds: beforeIds }); const after = analyze({ dataDir: dir, executionIds: afterIds });
    const manifests = (ids: string[], template: RunManifest) => ids.map((id) => { const m = { ...structuredClone(template), executionId: id }; m.reproducibility!.telemetryFile = { name: `${id}.jsonl`, sha256: id }; return m; });
    const bm = manifests(beforeIds, f.base); const am = manifests(afterIds, f.opt);
    for (const id of [...beforeIds, ...afterIds]) f.evidence.runs[id] = structuredClone(f.evidence.runs[f.base.executionId]!);
    const compare = (provisional = false, thresholds?: { input?: number; output?: number }) => compareExperiment(f.exp, before, after, bm, am, thresholds, undefined, provisional ? { baselineId: f.exp.baselineId, provisional: true, limitations: ['test'] } : null, f.evidence);
    return { compare, before, after, evidence: f.evidence };
  }
  function calls(id: string, count: number, failed: number, missingFailed = false, missingSuccessful = false, input = 10): SpanRecord[] {
    return Array.from({ length: count }, (_, i) => {
      const fail = i < failed; const missing = (fail && missingFailed) || (!fail && missingSuccessful && i === failed);
      const r = record(`${id}-${i}`, 'chat', null, null, missing ? null : input, missing ? null : 5, 'synthetic-model', fail ? 'error' : 'ok');
      r.executionId = id; return r;
    });
  }
  it('allows failed-only gaps and reports successful per-run means, with no claims in breakdowns', () => {
    const f = fixture([calls('before', 100, 1, true)], [calls('after', 100, 1, true, false, 8)]);
    const result = f.compare(); expect(result.integrity.state).toBe('comparable-with-caveats');
    expect(result.input).toMatchObject({ eligibility: { eligible: true }, label: 'Measured successful-call token savings', difference: null, successfulCallSavings: 198, successfulCallSavingsPct: 20, callCoverage: { before: { successfulCalls: 297, failedCalls: 3, missingFailed: 3, missingSuccessful: 0 } } });
    expect(result.total.eligibility?.eligible).toBe(true);
    expect(result.modelBreakdown[0]!.metrics.input.eligibility).toBeUndefined();
    const text = formatComparison(result);
    expect(text).toContain('Successful-call figures are not total workflow token savings: failed calls have unavailable token measurements.');
    for (const section of ['Measured successful-call token savings', 'missing 3', 'coverage', 'Per-run table:', 'Statistics:', 'Configuration differences:', 'Configuration drift:']) expect(text).toContain(section);
    expect(f.compare(true).input.eligibility?.eligible).toBe(false);
  });
  it('requires three distinct runs and never claims pooled, count, agent or model savings', () => {
    const two = fixture([calls('b1', 1, 0), calls('b2', 1, 0)], [calls('a1', 1, 0), calls('a2', 1, 0)]).compare();
    expect(two.input.eligibility?.eligible).toBe(false); expect(two.input.eligibility?.reasons.join(' ')).toContain('3 distinct runs');
    expect(two.input.successfulCallSavings).toBeUndefined();
    const b = calls('before', 2, 0); const a = calls('after', 2, 0, false, false, 8); for (const r of [...b, ...a]) r.agentName = 'agent';
    const f = fixture([b], [a]); const result = f.compare();
    expect(result.integrity.state).toBe('comparable');
    expect(result.input.label).toBe('Measured successful-call token savings'); expect(result.input.successfulCallSavings).toBe(4);
    for (const metric of [...Object.values(result.workflowMetrics), ...result.agentBreakdown.flatMap((r) => Object.values(r.metrics)), ...result.modelBreakdown.flatMap((r) => Object.values(r.metrics))]) {
      expect(metric).not.toHaveProperty('savings'); expect(metric).not.toHaveProperty('savingsPct');
    }
    expect(result.agentBreakdown[0]).not.toHaveProperty('savings');
    expect(result.workflowMetrics.modelCalls.label).not.toBe('savings');
    expect(formatAnalysis(f.after, buildOptimizationReport(f.after, result))).toContain('no savings claim');
  });
  it('applies each coverage threshold independently even when the other metric is absent', () => {
    const b = calls('before', 100, 25); const a = calls('after', 100, 25);
    for (const r of [...b, ...a]) { r.usage.outputTokens = { status: 'unavailable', value: null, reason: 'missing', attribute: 'output' }; r.usage.totalTokens = { status: 'unavailable', value: null, reason: 'missing-inputs' }; }
    for (const r of [...b.slice(0, 25), ...a.slice(0, 25)]) r.usage.inputTokens = { status: 'unavailable', value: null, reason: 'missing', attribute: 'input' };
    const f = fixture([b], [a]);
    expect(f.compare().input.eligibility?.eligible).toBe(false);
    expect(() => f.compare(false, { input: 0.75 })).toThrow(/mandatory minimum of 80%/);
  });
  it('accepts exact and higher coverage thresholds while rejecting lower thresholds', () => {
    expect(coverageThresholds({ input: 0.8, output: 0.8 })).toEqual({ input: 0.8, output: 0.8 });
    expect(coverageThresholds({ input: 0.9, output: 1 })).toEqual({ input: 0.9, output: 1 });
    expect(() => coverageThresholds({ input: 0.79 })).toThrow(/mandatory minimum of 80%/);
    expect(() => coverageThresholds({ output: 0.79 })).toThrow(/mandatory minimum of 80%/);

    for (const [missingFailed, threshold] of [[20, 0.8], [10, 0.9]] as const) {
      const before = calls(`before-${threshold}`, 100, 25);
      const after = calls(`after-${threshold}`, 100, 25);
      for (const record of [...before.slice(0, missingFailed), ...after.slice(0, missingFailed)]) {
        record.usage.inputTokens = { status: 'unavailable', value: null, reason: 'missing', attribute: 'input' };
        record.usage.totalTokens = { status: 'unavailable', value: null, reason: 'missing-inputs' };
      }
      const result = fixture([before], [after]).compare(false, { input: threshold });
      expect(result.input.eligibility?.eligible).toBe(true);
    }
  });
  it('rejects successful gaps independently, including total', () => {
    const f = fixture([calls('before', 100, 0, false, true)], [calls('after', 100, 0, false, true)]);
    const result = f.compare(); expect(result.input.eligibility?.eligible).toBe(false); expect(result.total.eligibility?.eligible).toBe(false); expect(result.input.successfulCallSavings).toBeUndefined();
  });
  it.each([[2, true], [3, false]])('handles failed-call difference of %i percentage points', (difference, expected) => {
    const f = fixture([calls('before', 100, 1)], [calls('after', 100, 1 + difference)]);
    expect(f.compare().input.eligibility?.eligible).toBe(expected);
  });
  it('does not let partial cache coverage disqualify input or output', () => {
    const b = calls('before', 10, 0); const a = calls('after', 10, 0);
    for (const r of [b[0]!, a[0]!]) r.usage.cacheReadInputTokens = { status: 'unavailable', value: null, reason: 'missing', attribute: 'cache' };
    const result = fixture([b], [a]).compare();
    expect(result.input.eligibility?.eligible).toBe(true); expect(result.output.eligibility?.eligible).toBe(true); expect(result.workflowMetrics.cacheRead.eligibility?.eligible).toBe(false);
  });
  it('keeps output eligible when only successful input measurements are absent', () => {
    const b = calls('before', 100, 0); const a = calls('after', 100, 0);
    for (const r of [b[0]!, a[0]!]) { r.usage.inputTokens = { status: 'unavailable', value: null, reason: 'missing', attribute: 'input' }; r.usage.totalTokens = { status: 'unavailable', value: null, reason: 'missing-inputs' }; }
    const result = fixture([b], [a]).compare();
    expect(result.input.eligibility?.eligible).toBe(false); expect(result.output.eligibility?.eligible).toBe(true); expect(result.total.eligibility?.eligible).toBe(false);
  });
  it('keeps output eligible when all input measurements are absent', () => {
    const b = calls('before', 10, 0); const a = calls('after', 10, 0);
    for (const r of [...b, ...a]) { r.usage.inputTokens = { status: 'unavailable', value: null, reason: 'missing', attribute: 'input' }; r.usage.totalTokens = { status: 'unavailable', value: null, reason: 'missing-inputs' }; }
    const result = fixture([b], [a]).compare();
    expect(result.input.eligibility?.eligible).toBe(false); expect(result.output.eligibility?.eligible).toBe(true); expect(result.total.eligibility?.eligible).toBe(false);
    expect(result.output.label).toBe('Measured successful-call token savings');
  });
  it('enforces missing-share boundaries, even when only failed calls are missing', () => {
    for (const [missing, expected] of [[2, true], [3, false]] as const) {
      const b = calls(`b${missing}`, 100, 3); const a = calls(`a${missing}`, 100, 3);
      for (const r of a.slice(0, missing)) { r.usage.inputTokens = { status: 'unavailable', value: null, reason: 'missing', attribute: 'input' }; r.usage.totalTokens = { status: 'unavailable', value: null, reason: 'missing-inputs' }; }
      const result = fixture([b], [a]).compare(); expect(result.input.eligibility?.eligible).toBe(expected);
    }
  });
  it('allows negative values and handles a zero baseline without a percentage', () => {
    const result = fixture([calls('before', 2, 0, false, false, 0)], [calls('after', 2, 0, false, false, 5)]).compare();
    expect(result.input.successfulCallSavings).toBe(-10); expect(result.input.successfulCallSavingsPct).toBeNull();
  });
  it('rejects claims if another integrity check fails', () => {
    const f = fixture([calls('before', 10, 0)], [calls('after', 10, 0)]);
    f.evidence.runs.after!.completion.status = 'fail';
    const result = f.compare(); expect(result.integrity.state).toBe('not-comparable'); expect(result.input.successfulCallSavings).toBeUndefined(); expect(result.input.eligibility?.eligible).toBe(false);
    expect(formatComparison(result)).not.toMatch(/savings\s*[:=]\s*-?\d/i);
  });
  it('includes a declared run without telemetry as unavailable and marks statistics partial', () => {
    const f = fixture([calls('before', 1, 0)], [calls('after', 1, 0)]);
    f.before.workflows = []; // The declared execution remains in the comparison.
    const result = f.compare();
    expect(result.runs[0]).toMatchObject({ executionId: 'before', input: { sum: null }, modelCalls: null });
    expect(result.statistics.before.input).toMatchObject({ n: 0, mean: null, sampleStdDev: null, partial: true });
    expect(result.statistics.before.modelCalls).toMatchObject({ n: 0, partial: true });
  });
  it('reports all six runs and sample variability', () => {
    const f = fixture([calls('b1', 1, 0, false, false, 10), calls('b2', 1, 0, false, false, 20), calls('b3', 1, 0, false, false, 30)], [calls('a1', 1, 0, false, false, 4), calls('a2', 1, 0, false, false, 8), calls('a3', 1, 0, false, false, 12)]);
    const result = f.compare(); expect(result.runs).toHaveLength(6);
    expect(result.statistics.before.input).toEqual({ n: 3, mean: 20, min: 10, max: 30, sampleStdDev: 10, partial: false });
    expect(result.statistics.after.input).toEqual({ n: 3, mean: 8, min: 4, max: 12, sampleStdDev: 4, partial: false });
    expect(result.input.successfulCallSavings).toBe(12);
  });
});

