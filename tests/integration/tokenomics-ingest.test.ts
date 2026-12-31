import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBaselineReport } from '../../src/tokenomics/baseline-report.js';
import { ExecutionStore } from '../../src/tokenomics/execution-store.js';
import { ingestTelemetry } from '../../src/tokenomics/ingest.js';
import { JsonlFileTelemetrySource } from '../../src/tokenomics/telemetry/telemetry-source.js';
import { SYNTHETIC_SOURCE, syntheticWorkflowLines } from '../fixtures/tokenomics/synthetic-spans.js';

describe('tokenomics ingestion pipeline (synthetic telemetry file)', () => {
  let workDir: string;
  let telemetryFile: string;

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), 'tokenomics-ingest-'));
    telemetryFile = join(workDir, SYNTHETIC_SOURCE);
    writeFileSync(telemetryFile, [...syntheticWorkflowLines(), 'not json', ''].join('\n'));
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
    expect(first.invalidLines).toEqual([{ lineNumber: 9, error: 'not valid JSON' }]);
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
});
