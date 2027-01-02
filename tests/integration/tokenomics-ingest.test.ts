import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBaselineReport } from '../../src/tokenomics/baseline-report.js';
import { ExecutionStore } from '../../src/tokenomics/execution-store.js';
import { ingestTelemetry } from '../../src/tokenomics/ingest.js';
import { analyze } from '../../src/tokenomics/optimization/analysis.js';
import { JsonlFileTelemetrySource } from '../../src/tokenomics/telemetry/telemetry-source.js';
import { BASE_EPOCH_SECONDS, fileExporterSpan, SYNTHETIC_SOURCE, syntheticRecords, syntheticWorkflowLines, traceIdOf } from '../fixtures/tokenomics/synthetic-spans.js';

describe('tokenomics ingestion pipeline (synthetic telemetry file)', () => {
  let workDir: string;
  let telemetryFile: string;

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), 'tokenomics-ingest-'));
    telemetryFile = join(workDir, SYNTHETIC_SOURCE);
    writeFileSync(telemetryFile, syntheticWorkflowLines().join('\n'));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it('ingests a file, reports observed and missing attributes, and is idempotent on re-ingest', async () => {
    const store = new ExecutionStore(join(workDir, 'data'));
    const source = new JsonlFileTelemetrySource(telemetryFile);

    const first = await ingestTelemetry(source, store, { executionId: 'run-1', jiraKey: 'ABC-123' });
    expect(first).toMatchObject({
      sourceName: SYNTHETIC_SOURCE,
      spansParsed: 8,
      appended: 8,
      duplicates: 0,
      agentSpans: 2,
      modelCallSpans: 4,
      modelCallsWithInputAndOutputTokens: 3,
      attributesMissing: ['gen_ai.usage.cache_creation.input_tokens', 'gen_ai.usage.cache_write.input_tokens', 'gen_ai.usage.reasoning.output_tokens'],
    });
    expect(first.invalidLines).toEqual([]);
    expect(first.droppedAttributeCount).toBeGreaterThan(0);

    const second = await ingestTelemetry(source, store, { executionId: 'run-1', jiraKey: 'ABC-123' });
    expect(second).toMatchObject({ appended: 0, duplicates: 8 });

    const { records } = store.readAll();
    expect(records).toHaveLength(8);
    expect(records.every((r) => r.executionId === 'run-1' && r.jiraKey === 'ABC-123')).toBe(true);
    expect(records.every((r) => r.telemetry.sourceFile === SYNTHETIC_SOURCE)).toBe(true);

    const report = buildBaselineReport(records, { filter: { jiraKey: 'ABC-123' } });
    expect(report.executions.observed).toBe(1);
    expect(report.tokens.inputTokens.sum).toBe(950);
  });

  it('rejects malformed correlation identifiers before reading telemetry', async () => {
    const store = new ExecutionStore(join(workDir, 'data'));
    const source = new JsonlFileTelemetrySource(telemetryFile);
    await expect(ingestTelemetry(source, store, { jiraKey: 'not a key' })).rejects.toThrow(/Invalid Jira key/);
    await expect(ingestTelemetry(source, store, { executionId: '../x' })).rejects.toThrow(/Invalid execution id/);
    expect(store.readAll().records).toHaveLength(0);
  });

  it('surfaces a missing telemetry file as an error', async () => {
    const store = new ExecutionStore(join(workDir, 'data'));
    await expect(ingestTelemetry(new JsonlFileTelemetrySource(join(workDir, 'absent.jsonl')), store)).rejects.toThrow(/ENOENT/);
  });

  it('rejects invalid telemetry before appending any spans', async () => {
    writeFileSync(telemetryFile, [...syntheticWorkflowLines(), 'not json'].join('\n'));
    const store = new ExecutionStore(join(workDir, 'data'));
    await expect(ingestTelemetry(new JsonlFileTelemetrySource(telemetryFile), store)).rejects.toThrow(/invalid line/);
    expect(store.readAll().records).toHaveLength(0);
  });

  it('selects an inclusive trace and window while retaining ancestors only for attribution', async () => {
    const missingTime = fileExporterSpan({ trace: 1, span: 9, name: 'chat model' });
    missingTime.startTime = undefined;
    writeFileSync(telemetryFile, [...syntheticWorkflowLines(), JSON.stringify(missingTime)].join('\n'));
    const store = new ExecutionStore(join(workDir, 'data'));
    const instant = new Date((BASE_EPOCH_SECONDS + 1) * 1000).toISOString();
    const summary = await ingestTelemetry(new JsonlFileTelemetrySource(telemetryFile), store, {
      executionId: 'run-1',
      selection: { traceIds: [traceIdOf(1)], startedAt: instant, endedAt: instant },
    });

    expect(summary).toMatchObject({
      spansParsed: 1,
      selection: { scoped: true, excludedTrace: 1, excludedWindow: 6, missingStart: 1, contextOnly: 1, missingAncestors: 0 },
    });
    const records = store.readAll().records;
    expect(records).toHaveLength(2);
    expect(records.filter((record) => record.attributionOnly)).toHaveLength(1);
    const report = buildBaselineReport(records, { filter: { executionId: 'run-1' } });
    expect(report.modelCalls.observed).toBe(1);
    expect(report.tokens.inputTokens.sum).toBe(500);
    expect(report.agentExecutions.observed).toBe(0);
    expect(report.modelCalls.unattributed).toBe(0);
    const analysis = analyze({ dataDir: join(workDir, 'data'), executionIds: ['run-1'] });
    expect(analysis.recordCount).toBe(1);
    expect(analysis.total.invocations).toBe(0);
    expect(analysis.total.unattributedCalls).toBe(0);
  });

  it('reports absent ancestors and rejects invalid selection without writing records', async () => {
    writeFileSync(telemetryFile, syntheticWorkflowLines().join('\n'));
    const store = new ExecutionStore(join(workDir, 'data'));
    const source = new JsonlFileTelemetrySource(telemetryFile);
    const instant = new Date((BASE_EPOCH_SECONDS + 10) * 1000).toISOString();
    await expect(ingestTelemetry(source, store, {
      selection: { traceIds: [traceIdOf(2)], startedAt: '2026-02-30T00:00:00Z', endedAt: instant },
    })).rejects.toThrow(/ISO timestamp/);
    expect(store.readAll().records).toHaveLength(0);
    const summary = await ingestTelemetry(source, store, {
      executionId: 'run-2',
      selection: { traceIds: [traceIdOf(2)], startedAt: instant, endedAt: instant },
    });
    expect(summary.selection).toMatchObject({ missingAncestors: 1, contextOnly: 0, excludedTrace: 7 });
    expect(buildBaselineReport(store.readAll().records).unattributedReasons).toEqual({ 'broken-parent-chain': 1 });
  });

  it('uses the first duplicate consistently for selection and attribution context', async () => {
    const parent = fileExporterSpan({ trace: 1, span: 1, name: 'invoke_agent first', attributes: {
      'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': 'first',
    } });
    const duplicate = fileExporterSpan({ trace: 1, span: 1, name: 'invoke_agent second', attributes: {
      'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': 'second',
    } });
    const child = fileExporterSpan({ trace: 1, span: 2, parent: 1, name: 'chat model', offsetSeconds: 1, attributes: {
      'gen_ai.operation.name': 'chat',
    } });
    writeFileSync(telemetryFile, [parent, duplicate, child].map((span) => JSON.stringify(span)).join('\n'));
    const store = new ExecutionStore(join(workDir, 'data'));
    const instant = new Date((BASE_EPOCH_SECONDS + 1) * 1000).toISOString();
    const summary = await ingestTelemetry(new JsonlFileTelemetrySource(telemetryFile), store, {
      executionId: 'run-1', selection: { traceIds: [traceIdOf(1)], startedAt: instant, endedAt: instant },
    });
    expect(summary.selection).toMatchObject({ duplicateSpans: 1, contextOnly: 1 });
    expect(analyze({ dataDir: join(workDir, 'data'), executionIds: ['run-1'] }).agents.map((row) => row.key)).toEqual(['first']);

    const earlier = fileExporterSpan({ trace: 2, span: 1, name: 'chat model' });
    const later = fileExporterSpan({ trace: 2, span: 1, name: 'chat model', offsetSeconds: 1 });
    writeFileSync(telemetryFile, [earlier, later].map((span) => JSON.stringify(span)).join('\n'));
    await expect(ingestTelemetry(new JsonlFileTelemetrySource(telemetryFile), store, {
      executionId: 'run-2', selection: { traceIds: [traceIdOf(2)], startedAt: instant, endedAt: instant },
    })).rejects.toThrow(/No telemetry spans matched/);
    expect(store.readAll().records.every((record) => record.executionId === 'run-1')).toBe(true);
  });

  it('rejects unknown and duplicate CLI options', () => {
    const run = (...args: string[]) => spawnSync(process.execPath, [
      join('node_modules', 'tsx', 'dist', 'cli.mjs'),
      join('src', 'tokenomics', 'tokenomics-cli.ts'),
      ...args,
      '--data-dir', join(workDir, 'data'),
    ], { encoding: 'utf8' });
    const unknown = run('baseline', '--name', 'run', '--typo', 'value');
    expect(unknown.status).not.toBe(0);
    expect(unknown.stderr).toMatch(/Unknown option/);
    const duplicate = run('baseline', '--name', 'run', '--name', 'other');
    expect(duplicate.status).not.toBe(0);
    expect(duplicate.stderr).toMatch(/Duplicate option/);
  });

  it('rejects empty or corrupt baseline inputs', () => {
    const dataDir = join(workDir, 'data');
    const run = () => spawnSync(process.execPath, [
      join('node_modules', 'tsx', 'dist', 'cli.mjs'),
      join('src', 'tokenomics', 'tokenomics-cli.ts'),
      'baseline', '--name', 'run', '--data-dir', dataDir,
    ], { encoding: 'utf8' });
    const empty = run();
    expect(empty.status).not.toBe(0);
    expect(empty.stderr).toMatch(/no matching records/);

    const store = new ExecutionStore(dataDir);
    store.append(syntheticRecords());
    appendFileSync(store.executionsFile, '{invalid\n');
    const corrupt = run();
    expect(corrupt.status).not.toBe(0);
    expect(corrupt.stderr).toMatch(/corrupt/);
  });
});
