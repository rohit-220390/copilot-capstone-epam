/**
 * SYNTHETIC TEST DATA — NOT A GITHUB COPILOT MEASUREMENT.
 *
 * Reproduces the record *structure* observed in a VS Code 1.150.0 Agent Host file export
 * (`chat.agentHost.otel.exporterType: "file"`): typed `span`/`metric` records, flat `parentSpanId`,
 * HrTime arrays on runtime spans and epoch-millisecond numbers on untyped `vscode.*` spans.
 * All ids, token counts, names and sensitive-looking values are invented; sensitive values use the
 * `SENSITIVE-` marker so tests can assert they are never persisted.
 */
import { normalizeSpan } from '../../../src/tokenomics/normalizer.js';
import type { SpanRecord } from '../../../src/tokenomics/model.js';
import { parseTelemetryContent } from '../../../src/tokenomics/telemetry/telemetry-source.js';
import { spanIdOf, traceIdOf } from './synthetic-spans.js';

export const AGENT_HOST_SOURCE = 'synthetic-agent-host.jsonl';
export const SENSITIVE_MARKER = 'SENSITIVE-';
export const OPAQUE_AGENT_ID = 'vscode-agent-0000000000000000000000000000000000000001';
export const AGENT_SPAN = 100;
export const START_SECONDS = 1_765_600_000;

const TRACE = 7;

/** Seven synthetic model calls: [input, output, cacheRead, cacheWrite, reasoning]. */
export const CHAT_USAGE: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [1000, 10, 100, 896, 3],
  [1100, 20, 996, 100, 5],
  [1200, 30, 1096, 100, 0],
  [1300, 40, 1196, 100, 7],
  [1400, 50, 1296, 100, 9],
  [1500, 60, 1396, 100, 11],
  [1600, 70, 1496, 100, 13],
];

export const EXPECTED = {
  input: CHAT_USAGE.reduce((s, u) => s + u[0], 0),
  output: CHAT_USAGE.reduce((s, u) => s + u[1], 0),
  cacheRead: CHAT_USAGE.reduce((s, u) => s + u[2], 0),
  cacheWrite: CHAT_USAGE.reduce((s, u) => s + u[3], 0),
  reasoning: CHAT_USAGE.reduce((s, u) => s + u[4], 0),
};

const RESOURCE = {
  attributes: { 'service.name': 'github-copilot', 'service.version': '0.0.0-synthetic', 'service.instance.id': `${SENSITIVE_MARKER}instance` },
  schemaUrl: '',
};
const SCOPE = { name: 'github.copilot', version: '0.0.0-synthetic' };

const SENSITIVE_ATTRIBUTES = {
  'enduser.pseudo.id': `${SENSITIVE_MARKER}pseudo-id`,
  'github.copilot.git.repository': `${SENSITIVE_MARKER}repo-url`,
  'github.copilot.git.branch': `${SENSITIVE_MARKER}branch`,
  'github.copilot.git.commit_sha': `${SENSITIVE_MARKER}commit`,
  'github.copilot.github.org': `${SENSITIVE_MARKER}org`,
  'github.copilot.context.mcp_server_names': `${SENSITIVE_MARKER}mcp`,
  'github.copilot.context.skills': `${SENSITIVE_MARKER}skills`,
  'github.copilot.context.custom_agent_names': `${SENSITIVE_MARKER}agents`,
};

function hr(offsetSeconds: number): [number, number] {
  return [START_SECONDS + offsetSeconds, 250_000_000];
}

function typedSpan(span: number, parent: number | null, name: string, offset: number, attributes: Record<string, unknown>): Record<string, unknown> {
  return {
    type: 'span',
    traceId: traceIdOf(TRACE),
    spanId: spanIdOf(span),
    ...(parent === null ? {} : { parentSpanId: spanIdOf(parent) }),
    name,
    kind: 0,
    startTime: hr(offset),
    endTime: hr(offset + 2),
    attributes,
    status: { code: 0 },
    events: [],
    resource: RESOURCE,
    instrumentationScope: SCOPE,
  };
}

export function agentHostLines(): string[] {
  const records: Record<string, unknown>[] = [
    // untyped Agent Host session span: epoch-millisecond timestamps, no type, no parent
    {
      traceId: traceIdOf(TRACE),
      spanId: spanIdOf(1),
      name: 'vscode.agent_host.session',
      startTime: START_SECONDS * 1000,
      endTime: START_SECONDS * 1000 + 1500,
      attributes: { 'gen_ai.conversation.id': 'synthetic-conversation', 'vscode.agent_host.session.uri': `${SENSITIVE_MARKER}session-uri` },
      status: { code: 1 },
      events: [],
    },
    // typed runtime timing span (not a GenAI operation)
    typedSpan(2, 1, 'session.timing.construction_input', 0, {}),
    typedSpan(AGENT_SPAN, 1, `invoke_agent ${OPAQUE_AGENT_ID}`, 1, {
      'gen_ai.operation.name': 'invoke_agent',
      'gen_ai.agent.name': OPAQUE_AGENT_ID,
      'gen_ai.agent.description': 'sdlc-orchestrator: Coordinates the synthetic lifecycle.',
      'github.copilot.agent.type': 'custom',
      'gen_ai.conversation.id': 'synthetic-conversation',
      'gen_ai.usage.input_tokens': EXPECTED.input,
      'gen_ai.usage.output_tokens': EXPECTED.output,
      'github.copilot.turn_count': CHAT_USAGE.length,
      ...SENSITIVE_ATTRIBUTES,
    }),
    ...CHAT_USAGE.flatMap(([input, output, cacheRead, cacheWrite, reasoning], i) => [
      typedSpan(200 + i, AGENT_SPAN, 'chat synthetic-model', 3 + i * 3, {
        'gen_ai.operation.name': 'chat',
        'gen_ai.provider.name': 'github',
        'gen_ai.request.model': 'synthetic-model',
        'gen_ai.response.model': 'synthetic-model-v1',
        'gen_ai.conversation.id': 'synthetic-conversation',
        'gen_ai.usage.input_tokens': input,
        'gen_ai.usage.output_tokens': output,
        'gen_ai.usage.cache_read.input_tokens': cacheRead,
        'gen_ai.usage.cache_write.input_tokens': cacheWrite,
        'gen_ai.usage.reasoning.output_tokens': reasoning,
        'enduser.pseudo.id': `${SENSITIVE_MARKER}pseudo-id`,
      }),
      typedSpan(300 + i, AGENT_SPAN, `execute_tool readFile ${SENSITIVE_MARKER}process.exe`, 4 + i * 3, {
        'gen_ai.operation.name': 'execute_tool',
        'gen_ai.tool.name': 'readFile',
        'gen_ai.agent.name': OPAQUE_AGENT_ID,
        'gen_ai.tool.call.arguments': `${SENSITIVE_MARKER}tool-args`,
        'gen_ai.tool.call.result': `${SENSITIVE_MARKER}tool-result`,
      }),
    ]),
    // typed metric record
    {
      type: 'metric',
      name: 'gen_ai.client.inference.usage.input_tokens',
      description: 'synthetic',
      unit: '{token}',
      dataPoints: [{ value: 1 }],
      resource: RESOURCE,
      instrumentationScope: SCOPE,
    },
  ];
  return records.map((r) => JSON.stringify(r));
}

export function agentHostRecords(): SpanRecord[] {
  const batch = parseTelemetryContent(AGENT_HOST_SOURCE, agentHostLines().join('\n'));
  return batch.spans.map((span) => normalizeSpan(span, { sourceName: batch.sourceName, ingestedAt: '2026-12-16T00:00:00.000Z' }));
}
