import type { ExecutionStore } from './execution-store.js';
import { normalizeSpan } from './normalizer.js';
import { REPORTED_ATTRIBUTES } from './telemetry/attribute-keys.js';
import { parseTimestamp } from './timestamp.js';
import type { RawSpan } from './model.js';
import type { InvalidTelemetryLine, TelemetryBatch, TelemetrySource } from './telemetry/telemetry-source.js';

export interface IngestOptions {
  executionId?: string;
  jiraKey?: string;
  now?: Date;
  selection?: { traceIds: string[]; startedAt: string; endedAt: string };
}

export interface IngestSummary {
  sourceName: string;
  linesRead: number;
  spansParsed: number;
  invalidLines: InvalidTelemetryLine[];
  skippedSignalLines: TelemetryBatch['skippedSignalLines'];
  appended: number;
  duplicates: number;
  agentSpans: number;
  modelCallSpans: number;
  modelCallsWithInputAndOutputTokens: number;
  attributesObserved: string[];
  attributesMissing: string[];
  droppedAttributeCount: number;
  selection: {
    scoped: boolean;
    excludedTrace: number;
    excludedWindow: number;
    missingStart: number;
    contextOnly: number;
    missingAncestors: number;
    duplicateSpans: number;
  };
}

const JIRA_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const EXECUTION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const TRACE_ID = /^(?!0{32}$)[0-9a-f]{32}$/;

export function validateCorrelation(options: IngestOptions): void {
  if (options.jiraKey !== undefined && !JIRA_KEY.test(options.jiraKey)) {
    throw new Error(`Invalid Jira key "${options.jiraKey}". Expected a key such as ABC-123.`);
  }
  if (options.executionId !== undefined && !EXECUTION_ID.test(options.executionId)) {
    throw new Error(`Invalid execution id "${options.executionId}". Use up to 128 letters, digits, ".", "_", ":" or "-".`);
  }
}

function selectSpans(spans: readonly RawSpan[], selection: NonNullable<IngestOptions['selection']>): {
  selected: RawSpan[];
  context: RawSpan[];
  excludedTrace: number;
  excludedWindow: number;
  missingStart: number;
  missingAncestors: number;
  duplicateSpans: number;
} {
  const traceIds = new Set(selection.traceIds.map((id) => id.toLowerCase()));
  if (traceIds.size === 0 || [...traceIds].some((id) => !TRACE_ID.test(id))) {
    throw new Error('Selection requires at least one valid nonzero trace ID.');
  }
  const start = parseTimestamp(selection.startedAt, 'startedAt');
  const end = parseTimestamp(selection.endedAt, 'endedAt');
  if (end < start) throw new Error('endedAt must not precede startedAt.');

  const selected: RawSpan[] = [];
  let excludedTrace = 0;
  let excludedWindow = 0;
  let missingStart = 0;
  const byId = new Map<string, RawSpan>();
  let duplicateSpans = 0;
  for (const span of spans) {
    const key = `${span.traceId}:${span.spanId}`;
    if (byId.has(key)) duplicateSpans++;
    else byId.set(key, span);
  }
  for (const span of byId.values()) {
    if (!traceIds.has(span.traceId)) excludedTrace++;
    else if (span.startTimeMs === null) missingStart++;
    else if (span.startTimeMs < start || span.startTimeMs > end) excludedWindow++;
    else selected.push(span);
  }
  const selectedIds = new Set(selected.map((span) => `${span.traceId}:${span.spanId}`));
  const context = new Map<string, RawSpan>();
  const missing = new Set<string>();
  for (const span of selected) {
    const visited = new Set<string>([`${span.traceId}:${span.spanId}`]);
    let parentId = span.parentSpanId;
    while (parentId) {
      const key = `${span.traceId}:${parentId}`;
      if (visited.has(key)) break;
      visited.add(key);
      const parent = byId.get(key);
      if (!parent) {
        missing.add(key);
        break;
      }
      if (!selectedIds.has(key)) context.set(key, parent);
      parentId = parent.parentSpanId;
    }
  }
  return { selected, context: [...context.values()], excludedTrace, excludedWindow, missingStart, missingAncestors: missing.size, duplicateSpans };
}

/** Reads telemetry, normalizes it to metadata-only records, and appends new records to the store. */
export async function ingestTelemetry(source: TelemetrySource, store: ExecutionStore, options: IngestOptions = {}): Promise<IngestSummary> {
  validateCorrelation(options);
  const batch = await source.read();
  if (batch.invalidLines.length > 0) {
    throw new Error(`Telemetry contains ${batch.invalidLines.length} invalid line(s); no records were ingested.`);
  }
  const ingestedAt = (options.now ?? new Date()).toISOString();
  const scoped = options.selection ? selectSpans(batch.spans, options.selection) : undefined;
  const selected = scoped?.selected ?? batch.spans;
  if (selected.length === 0) throw new Error('No telemetry spans matched the requested selection.');
  const records = selected.map((span) =>
    normalizeSpan(span, { sourceName: batch.sourceName, ingestedAt, executionId: options.executionId, jiraKey: options.jiraKey }),
  );
  const context = (scoped?.context ?? []).map((span) => ({
    ...normalizeSpan(span, { sourceName: batch.sourceName, ingestedAt, executionId: options.executionId, jiraKey: options.jiraKey }),
    attributionOnly: true as const,
  }));
  const { appended, duplicates } = store.append([...records, ...context]);

  const observed = new Set(records.flatMap((r) => r.observedAttributeKeys));
  const modelCalls = records.filter((r) => r.operation === 'chat');

  return {
    sourceName: batch.sourceName,
    linesRead: batch.linesRead,
    spansParsed: records.length,
    invalidLines: batch.invalidLines,
    skippedSignalLines: batch.skippedSignalLines,
    appended,
    duplicates,
    agentSpans: records.filter((r) => r.operation === 'invoke_agent').length,
    modelCallSpans: modelCalls.length,
    modelCallsWithInputAndOutputTokens: modelCalls.filter(
      (r) => r.usage.inputTokens.status === 'measured' && r.usage.outputTokens.status === 'measured',
    ).length,
    attributesObserved: REPORTED_ATTRIBUTES.filter((k) => observed.has(k)),
    attributesMissing: REPORTED_ATTRIBUTES.filter((k) => !observed.has(k)),
    droppedAttributeCount: records.reduce((total, r) => total + r.droppedAttributeCount, 0),
    selection: {
      scoped: scoped !== undefined,
      excludedTrace: scoped?.excludedTrace ?? 0,
      excludedWindow: scoped?.excludedWindow ?? 0,
      missingStart: scoped?.missingStart ?? 0,
      contextOnly: context.length,
      missingAncestors: scoped?.missingAncestors ?? 0,
      duplicateSpans: scoped?.duplicateSpans ?? 0,
    },
  };
}
