/**
 * SYNTHETIC TEST DATA — NOT A GITHUB COPILOT MEASUREMENT.
 *
 * Builds lines in the shape written by Copilot Chat's `FileSpanExporter` (VS Code 1.150.0 /
 * copilot-chat 0.78.0) so parsers can be tested. Every token value here is invented.
 */
import { normalizeSpan } from '../../../src/tokenomics/normalizer.js';
import type { SpanRecord } from '../../../src/tokenomics/model.js';
import type { PricingConfig } from '../../../src/tokenomics/pricing.js';
import { parseTelemetryContent } from '../../../src/tokenomics/telemetry/telemetry-source.js';

/** SYNTHETIC RATES for arithmetic tests only — not real model prices. */
export const SYNTHETIC_PRICING: PricingConfig = {
  pricingSource: 'synthetic-test-rates',
  effectiveDate: '2025-01-01',
  currency: 'USD',
  entries: [
    {
      provider: 'github',
      model: 'gpt-4o-2024-11-20',
      effectiveFrom: '2025-01-01',
      inputPerMillionTokens: 2.5,
      outputPerMillionTokens: 10,
      cachedInputPerMillionTokens: 1.25,
      cachedInputIncludedInInput: true,
    },
    { provider: 'github', model: 'gpt-4o', effectiveFrom: '2025-01-01', inputPerMillionTokens: 2, outputPerMillionTokens: 8 },
  ],
};

export const SYNTHETIC_SOURCE = 'synthetic-copilot-file-exporter.jsonl';
export const BASE_EPOCH_SECONDS = 1_765_600_000;

export const traceIdOf = (n: number): string => n.toString(16).padStart(32, '0');
export const spanIdOf = (n: number): string => n.toString(16).padStart(16, '0');

export interface SyntheticSpanOptions {
  trace: number;
  span: number;
  parent?: number;
  name: string;
  attributes?: Record<string, unknown>;
  offsetSeconds?: number;
  durationMs?: number;
}

export function fileExporterSpan(options: SyntheticSpanOptions): Record<string, unknown> {
  const traceId = traceIdOf(options.trace);
  const start = BASE_EPOCH_SECONDS + (options.offsetSeconds ?? 0);
  const durationNanos = (options.durationMs ?? 1000) * 1_000_000;
  return {
    traceId,
    spanId: spanIdOf(options.span),
    traceFlags: 1,
    parentSpanContext: options.parent === undefined ? undefined : { traceId, spanId: spanIdOf(options.parent), traceFlags: 1 },
    name: options.name,
    kind: 0,
    startTime: [start, 0],
    endTime: [start + Math.floor(durationNanos / 1e9), durationNanos % 1e9],
    duration: [Math.floor(durationNanos / 1e9), durationNanos % 1e9],
    ended: true,
    attributes: options.attributes ?? {},
    status: { code: 0 },
    events: [],
    links: [],
    resource: { attributes: { 'service.name': 'copilot-chat', 'host.name': 'synthetic-host' } },
    instrumentationScope: { name: 'copilot-chat', version: '0.78.0' },
    droppedAttributesCount: 0,
    droppedEventsCount: 0,
    droppedLinksCount: 0,
  };
}

/**
 * Trace 1: orchestrator → runSubagent tool → architecture subagent, with model calls at both levels.
 * Trace 2: a model call whose parent span was never exported (broken chain).
 */
export function syntheticWorkflowLines(): string[] {
  const spans = [
    fileExporterSpan({
      trace: 1,
      span: 1,
      name: 'invoke_agent sdlc-orchestrator',
      durationMs: 9000,
      attributes: {
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.provider.name': 'github',
        'gen_ai.agent.name': 'sdlc-orchestrator',
        'github.copilot.agent.type': 'custom',
        'gen_ai.conversation.id': 'synthetic-conversation-1',
        // runtime-aggregated totals: must not be added to model-call totals
        'gen_ai.usage.input_tokens': 900,
        'gen_ai.usage.output_tokens': 150,
        'user.name': 'synthetic-user',
      },
    }),
    fileExporterSpan({
      trace: 1,
      span: 2,
      parent: 1,
      name: 'chat gpt-4o',
      offsetSeconds: 1,
      attributes: {
        'gen_ai.operation.name': 'chat',
        'gen_ai.provider.name': 'github',
        'gen_ai.request.model': 'gpt-4o',
        'gen_ai.response.model': 'gpt-4o-2024-11-20',
        'gen_ai.conversation.id': 'synthetic-conversation-1',
        'gen_ai.usage.input_tokens': 500,
        'gen_ai.usage.output_tokens': 100,
        'gen_ai.usage.cache_read.input_tokens': 200,
        'gen_ai.input.messages': '[{"role":"user","content":"SYNTHETIC PROMPT CONTENT"}]',
      },
    }),
    fileExporterSpan({
      trace: 1,
      span: 3,
      parent: 1,
      name: 'execute_tool runSubagent',
      offsetSeconds: 2,
      attributes: {
        'gen_ai.operation.name': 'execute_tool',
        'gen_ai.tool.name': 'runSubagent',
        'gen_ai.tool.call.arguments': '{"agent":"architecture"}',
      },
    }),
    fileExporterSpan({
      trace: 1,
      span: 4,
      parent: 3,
      name: 'invoke_agent architecture',
      offsetSeconds: 3,
      durationMs: 4000,
      attributes: {
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.agent.name': 'architecture',
        'github.copilot.agent.type': 'custom',
      },
    }),
    fileExporterSpan({
      trace: 1,
      span: 5,
      parent: 4,
      name: 'chat gpt-4o',
      offsetSeconds: 4,
      attributes: {
        'gen_ai.operation.name': 'chat',
        'gen_ai.provider.name': 'github',
        'gen_ai.request.model': 'gpt-4o',
        'gen_ai.usage.input_tokens': 400,
        'gen_ai.usage.output_tokens': 0,
      },
    }),
    fileExporterSpan({
      trace: 1,
      span: 6,
      parent: 5,
      name: 'execute_tool readFile',
      offsetSeconds: 5,
      attributes: { 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.name': 'readFile' },
    }),
    fileExporterSpan({
      trace: 1,
      span: 7,
      parent: 4,
      name: 'chat gpt-4o',
      offsetSeconds: 6,
      attributes: { 'gen_ai.operation.name': 'chat', 'gen_ai.request.model': 'gpt-4o' },
    }),
    fileExporterSpan({
      trace: 2,
      span: 8,
      parent: 99,
      name: 'chat claude-sonnet',
      offsetSeconds: 10,
      attributes: {
        'gen_ai.operation.name': 'chat',
        'gen_ai.usage.input_tokens': 50,
        'gen_ai.usage.output_tokens': 5,
      },
    }),
  ];
  return spans.map((span) => JSON.stringify(span));
}

export function syntheticRecords(context: { executionId?: string; jiraKey?: string } = {}): SpanRecord[] {
  const batch = parseTelemetryContent(SYNTHETIC_SOURCE, syntheticWorkflowLines().join('\n'));
  return batch.spans.map((span) =>
    normalizeSpan(span, { sourceName: batch.sourceName, ingestedAt: '2026-12-13T00:00:00.000Z', ...context }),
  );
}

export function recordBySpan(records: readonly SpanRecord[], span: number): SpanRecord {
  const record = records.find((r) => r.spanId === spanIdOf(span));
  if (!record) throw new Error(`synthetic span ${span} not found`);
  return record;
}
