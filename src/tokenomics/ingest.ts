import type { ExecutionStore } from './execution-store.js';
import { normalizeSpan } from './normalizer.js';
import { REPORTED_ATTRIBUTES } from './telemetry/attribute-keys.js';
import type { InvalidTelemetryLine, TelemetryBatch, TelemetrySource } from './telemetry/telemetry-source.js';

export interface IngestOptions {
  executionId?: string;
  jiraKey?: string;
  now?: Date;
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
}

const JIRA_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const EXECUTION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function validateCorrelation(options: IngestOptions): void {
  if (options.jiraKey !== undefined && !JIRA_KEY.test(options.jiraKey)) {
    throw new Error(`Invalid Jira key "${options.jiraKey}". Expected a key such as ABC-123.`);
  }
  if (options.executionId !== undefined && !EXECUTION_ID.test(options.executionId)) {
    throw new Error(`Invalid execution id "${options.executionId}". Use up to 128 letters, digits, ".", "_", ":" or "-".`);
  }
}

/** Reads telemetry, normalizes it to metadata-only records, and appends new records to the store. */
export async function ingestTelemetry(source: TelemetrySource, store: ExecutionStore, options: IngestOptions = {}): Promise<IngestSummary> {
  validateCorrelation(options);
  const batch = await source.read();
  const ingestedAt = (options.now ?? new Date()).toISOString();
  const records = batch.spans.map((span) =>
    normalizeSpan(span, { sourceName: batch.sourceName, ingestedAt, executionId: options.executionId, jiraKey: options.jiraKey }),
  );
  const { appended, duplicates } = store.append(records);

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
  };
}
