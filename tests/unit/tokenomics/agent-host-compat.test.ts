import { SpanTree } from '../../../src/tokenomics/attribution.js';
import { buildBaselineReport } from '../../../src/tokenomics/baseline-report.js';
import { displayNameFromDescription, safeSpanName } from '../../../src/tokenomics/normalizer.js';
import type { SpanRecord } from '../../../src/tokenomics/model.js';
import { parseTelemetryLine, timestampToMs } from '../../../src/tokenomics/telemetry/span-parser.js';
import { parseTelemetryContent } from '../../../src/tokenomics/telemetry/telemetry-source.js';
import {
  AGENT_HOST_SOURCE,
  AGENT_SPAN,
  CHAT_USAGE,
  EXPECTED,
  OPAQUE_AGENT_ID,
  SENSITIVE_MARKER,
  START_SECONDS,
  agentHostLines,
  agentHostRecords,
} from '../../fixtures/tokenomics/agent-host-spans.js';
import { fileExporterSpan, spanIdOf, syntheticRecords, traceIdOf } from '../../fixtures/tokenomics/synthetic-spans.js';

const typedSpan = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    type: 'span',
    traceId: traceIdOf(1),
    spanId: spanIdOf(2),
    parentSpanId: spanIdOf(1),
    name: 'chat m',
    startTime: [START_SECONDS, 0],
    endTime: [START_SECONDS + 1, 0],
    attributes: {},
    ...overrides,
  });

function onlySpan(line: string) {
  const result = parseTelemetryLine(line);
  if (!result.ok || result.spans.length !== 1) throw new Error(`expected one span, got ${JSON.stringify(result)}`);
  return result.spans[0];
}

describe('Agent Host record classification (synthetic)', () => {
  it('reads a flat parentSpanId on typed span records', () => {
    const span = onlySpan(typedSpan());
    expect(span.format).toBe('typed-span');
    expect(span.parentSpanId).toBe(spanIdOf(1));
  });

  it('falls back to parentSpanContext.spanId (extension-host format)', () => {
    expect(onlySpan(JSON.stringify(fileExporterSpan({ trace: 1, span: 2, parent: 9, name: 'chat' }))).parentSpanId).toBe(spanIdOf(9));
  });

  it('prefers a flat parentSpanId over parentSpanContext when both exist', () => {
    const line = typedSpan({ parentSpanContext: { spanId: spanIdOf(5) } });
    expect(onlySpan(line).parentSpanId).toBe(spanIdOf(1));
  });

  it('treats an empty parentSpanId as a root span', () => {
    expect(onlySpan(typedSpan({ parentSpanId: '' })).parentSpanId).toBeNull();
  });

  it('rejects a present but malformed parent id instead of silently creating a root', () => {
    expect(parseTelemetryLine(typedSpan({ parentSpanId: 'not-hex' }))).toEqual({ ok: false, error: 'invalid parent span id' });
  });

  it('skips typed metric records without reporting them invalid', () => {
    const line = JSON.stringify({ type: 'metric', name: 'gen_ai.client.inference.duration', dataPoints: [] });
    expect(parseTelemetryLine(line)).toEqual({ ok: true, spans: [], skippedSignal: 'metric' });
  });

  it('rejects unknown record types', () => {
    expect(parseTelemetryLine(JSON.stringify({ type: 'event', traceId: traceIdOf(1) }))).toEqual({
      ok: false,
      error: 'unsupported record type "event"',
    });
  });

  it('accepts untyped vscode session/timing spans with millisecond timestamps as untyped spans', () => {
    const [sessionLine] = agentHostLines();
    const span = onlySpan(sessionLine);
    expect(span.format).toBe('untyped-span');
    expect(span.name).toBe('vscode.agent_host.session');
    expect(span.startTimeMs).toBe(START_SECONDS * 1000);
  });

  it('skips extension-host metric envelopes and log records, even when a log carries trace context', () => {
    expect(parseTelemetryLine(JSON.stringify({ resource: {}, scopeMetrics: [] }))).toMatchObject({ skippedSignal: 'metric' });
    const log = { hrTime: [START_SECONDS, 0], body: 'event', traceId: traceIdOf(1), spanId: spanIdOf(1) };
    expect(parseTelemetryLine(JSON.stringify(log))).toMatchObject({ ok: true, spans: [], skippedSignal: 'log' });
  });

  it('classifies a full Agent Host batch', () => {
    const batch = parseTelemetryContent(AGENT_HOST_SOURCE, agentHostLines().join('\n'));
    expect(batch.linesRead).toBe(agentHostLines().length);
    expect(batch.spans).toHaveLength(3 + CHAT_USAGE.length * 2);
    expect(batch.skippedSignalLines).toEqual({ log: 0, metric: 1 });
    expect(batch.invalidLines).toEqual([]);
  });
});

describe('timestampToMs', () => {
  it.each([
    [[START_SECONDS, 0], START_SECONDS * 1000],
    [[START_SECONDS, 999_999_999], START_SECONDS * 1000 + 999.999999],
    [[START_SECONDS, 1], START_SECONDS * 1000 + 0.000001],
    [[0, 1], 0.000001],
  ])('converts HrTime %p', (input, expected) => {
    expect(timestampToMs(input)).toBeCloseTo(expected as number, 6);
  });

  it('keeps epoch milliseconds as milliseconds, never seconds', () => {
    expect(timestampToMs(1_765_600_000_123)).toBe(1_765_600_000_123);
    expect(new Date(timestampToMs(1_765_600_000_123)!).toISOString()).toBe('2025-12-13T04:26:40.123Z');
    expect(timestampToMs(1)).toBe(1);
  });

  it.each([[[0, 0]], [[START_SECONDS, 1_000_000_000]], [[START_SECONDS, -1]], [[-1, 0]], [[1.5, 0]], [[START_SECONDS]], [0], [-5], [Number.NaN], ['1765600000000'], [null]])(
    'rejects %p',
    (input) => {
      expect(timestampToMs(input)).toBeNull();
    },
  );

  it('normalizes both formats to the same ISO time and duration representation', () => {
    const records = agentHostRecords();
    const session = records.find((r) => r.spanName === 'vscode.agent_host.session')!;
    const chat = records.find((r) => r.spanId === spanIdOf(200))!;
    expect(session.startTime).toBe(new Date(START_SECONDS * 1000).toISOString());
    expect(session.durationMs).toBe(1500);
    expect(chat.startTime).toBe(new Date((START_SECONDS + 3) * 1000 + 250).toISOString());
    expect(chat.durationMs).toBe(2000);
  });
});

describe('Agent Host usage measurements', () => {
  const records = agentHostRecords();
  const firstChat = records.find((r) => r.spanId === spanIdOf(200))!;

  it('records cache-write tokens under their own source attribute, separate from cache creation', () => {
    expect(firstChat.usage.cacheWriteInputTokens).toEqual({ status: 'measured', value: 896, attribute: 'gen_ai.usage.cache_write.input_tokens' });
    expect(firstChat.usage.cacheCreationInputTokens).toMatchObject({ status: 'unavailable', reason: 'missing' });
    expect(firstChat.usage.cacheReadInputTokens).toMatchObject({ status: 'measured', value: 100 });
  });

  it('records reasoning tokens without adding them to output or total', () => {
    expect(firstChat.usage.reasoningOutputTokens).toEqual({ status: 'measured', value: 3, attribute: 'gen_ai.usage.reasoning.output_tokens' });
    expect(firstChat.usage.outputTokens).toMatchObject({ value: 10 });
    expect(firstChat.usage.totalTokens).toMatchObject({ status: 'derived', value: 1010 });
  });
});

describe('Agent Host attribution and aggregation', () => {
  const records = agentHostRecords();
  const report = buildBaselineReport(records, { now: new Date('2026-12-16T00:00:00Z') });

  it('attributes all seven chat spans to the one invoke_agent span through flat parentSpanId', () => {
    const tree = new SpanTree(records);
    const chats = records.filter((r) => r.operation === 'chat');
    expect(chats).toHaveLength(7);
    for (const chat of chats) {
      expect(tree.attribute(chat)).toEqual({
        status: 'attributed',
        agentName: OPAQUE_AGENT_ID,
        agentType: 'custom',
        displayName: 'sdlc-orchestrator',
        displayNameSource: 'description-prefix',
        agentSpanId: spanIdOf(AGENT_SPAN),
        evidence: 'ancestor-invoke-agent',
      });
    }
    expect(report.coverage.agentAttributionCoveragePct).toBe(100);
  });

  it('matches agent-level totals to the model-call totals and references the underlying records', () => {
    const [agent] = report.agents;
    expect(report.agents).toHaveLength(1);
    expect(agent).toMatchObject({
      agentName: OPAQUE_AGENT_ID,
      displayName: 'sdlc-orchestrator',
      displayNameSource: 'description-prefix',
      agentType: 'custom',
      invocations: 1,
      modelCalls: 7,
      reconciliation: { match: 1, mismatch: 0, 'not-comparable': 0 },
    });
    expect(agent.inputTokens.sum).toBe(report.tokens.inputTokens.sum);
    expect(agent.outputTokens.sum).toBe(report.tokens.outputTokens.sum);
    expect(agent.modelCallRecordIds).toHaveLength(7);
    expect(agent.runtimeAggregate.inputTokens.sum).toBe(EXPECTED.input);
  });

  it('never adds the invoke_agent aggregate or cache/reasoning subsets to model-call totals', () => {
    expect(report.tokens.inputTokens.sum).toBe(EXPECTED.input);
    expect(report.tokens.outputTokens.sum).toBe(EXPECTED.output);
    expect(report.tokens.totalTokens.sum).toBe(EXPECTED.input + EXPECTED.output);
    expect(report.tokens.cacheReadInputTokens.sum).toBe(EXPECTED.cacheRead);
    expect(report.tokens.cacheWriteInputTokens.sum).toBe(EXPECTED.cacheWrite);
    expect(report.tokens.reasoningOutputTokens.sum).toBe(EXPECTED.reasoning);
    expect(report.agentInvocations[0]).toMatchObject({ reconciliation: 'match', modelCallTotals: { inputTokens: { sum: EXPECTED.input } } });
  });

  it('flags a mismatch between the runtime aggregate and the attributed model calls', () => {
    const tampered = records.map((r) =>
      r.operation === 'invoke_agent' ? { ...r, usage: { ...r.usage, inputTokens: { status: 'measured' as const, value: 1, attribute: 'x' } } } : r,
    );
    const mismatched = buildBaselineReport(tampered);
    expect(mismatched.agentInvocations[0].reconciliation).toBe('mismatch');
    expect(mismatched.tokens.inputTokens.sum).toBe(EXPECTED.input);
    expect(mismatched.notes.join(' ')).toMatch(/differs from the sum/);
  });

  it('counts timing-only traces separately from GenAI executions', () => {
    const timingOnly = { ...records[1], recordId: `${traceIdOf(99)}:${spanIdOf(2)}`, traceId: traceIdOf(99), executionId: traceIdOf(99) };
    const withTiming = buildBaselineReport([...records, timingOnly]);
    expect(withTiming.executions).toMatchObject({ observed: 1, telemetryOnly: 1 });
  });

  it('reports a missing parent span as a broken chain', () => {
    const chats = records.filter((r) => r.operation === 'chat');
    expect(new SpanTree(chats).attribute(chats[0])).toEqual({ status: 'unattributed', reason: 'broken-parent-chain' });
  });

  it('does not attribute model calls to an invoke_agent span without a name', () => {
    const unnamed = records.map((r) => (r.operation === 'invoke_agent' ? { ...r, agentName: null } : r));
    const unnamedReport = buildBaselineReport(unnamed);
    expect(unnamedReport.coverage.agentAttributionCoveragePct).toBe(0);
    expect(unnamedReport.unattributedReasons).toEqual({ 'agent-span-without-name': 7 });
    expect(unnamedReport.agents).toEqual([]);
  });
});

describe('displayNameFromDescription', () => {
  it('uses the explicit "<agent-name>: <description>" prefix', () => {
    expect(displayNameFromDescription('sdlc-orchestrator: Coordinates work.')).toEqual({ name: 'sdlc-orchestrator', source: 'description-prefix' });
  });

  it.each([
    [null],
    ['Coordinates the lifecycle without a prefix'],
    ['no-space:after-colon'],
    [': empty name'],
    ['two words: not an identifier'],
    [`${'a'.repeat(65)}: too long`],
  ])('returns null for %p', (description) => {
    expect(displayNameFromDescription(description)).toBeNull();
  });

  it('keeps the opaque runtime id and reports the display name unavailable when there is no description', () => {
    const records = agentHostRecords().map((r) => (r.operation === 'invoke_agent' ? { ...r, agentDisplayName: null, agentDisplayNameSource: null } : r));
    const [agent] = buildBaselineReport(records).agents;
    expect(agent).toMatchObject({ agentName: OPAQUE_AGENT_ID, displayName: null, displayNameSource: null });
  });
});

describe('privacy allow-list', () => {
  const records = agentHostRecords();
  const serialized = records.map((r) => JSON.stringify(r)).join('\n');

  it('never persists identity, repository, branch, commit, MCP, skill, tool content or description values', () => {
    expect(serialized).not.toContain(SENSITIVE_MARKER);
    expect(serialized).not.toContain('Coordinates the synthetic lifecycle');
    expect(serialized).not.toContain('enduser.pseudo.id');
    expect(serialized).not.toContain('github.copilot.git');
  });

  it('keeps only allow-listed attribute names and counts the dropped ones', () => {
    const agent = records.find((r) => r.operation === 'invoke_agent') as SpanRecord;
    expect(agent.observedAttributeKeys).toEqual([
      'gen_ai.agent.name',
      'gen_ai.conversation.id',
      'gen_ai.operation.name',
      'gen_ai.usage.input_tokens',
      'gen_ai.usage.output_tokens',
      'github.copilot.agent.type',
    ]);
    expect(agent.droppedAttributeCount).toBe(10);
  });

  it('rebuilds span names from allow-listed fields so raw-name values (e.g. executable names) are not persisted', () => {
    const tool = records.find((r) => r.operation === 'execute_tool')!;
    expect(tool.spanName).toBe('execute_tool readFile');
    expect(records.find((r) => r.operation === 'chat')!.spanName).toBe('chat synthetic-model');
    expect(records.find((r) => r.operation === 'invoke_agent')!.spanName).toBe(`invoke_agent ${OPAQUE_AGENT_ID}`);
    expect(records.find((r) => r.spanName.startsWith('session.'))!.spanName).toBe('session.timing.construction_input');
  });
});

describe('safeSpanName', () => {
  it.each([
    ['execute_tool', 'execute_tool mcp_server_x_tool secret.exe', { toolName: null }, 'execute_tool'],
    ['other', 'embeddings model-with-id', {}, 'embeddings'],
    ['other', 'vscode.agent_host.session', {}, 'vscode.agent_host.session'],
    ['other', 'C:\\Users\\someone\\file', {}, 'other'],
    ['other', '', {}, 'other'],
  ] as const)('%s / %p → %p', (operation, raw, parts, expected) => {
    expect(safeSpanName(operation, raw, { agentName: null, requestModel: null, toolName: null, ...parts })).toBe(expected);
  });
});

describe('extension-host format regression', () => {
  it('still parses untyped extension spans with parentSpanContext and HrTime timestamps', () => {
    const records = syntheticRecords();
    expect(records).toHaveLength(8);
    expect(records.every((r) => r.telemetry.format === 'untyped-span')).toBe(true);
    expect(records.find((r) => r.spanId === spanIdOf(5))?.parentSpanId).toBe(spanIdOf(4));
    expect(buildBaselineReport(records).tokens.inputTokens.sum).toBe(950);
  });
});
