import {
  SPAN_RECORD_SCHEMA_VERSION,
  type AgentDisplayNameSource,
  type AttributeMap,
  type DerivedMeasurement,
  type RawSpan,
  type SpanOperation,
  type SpanRecord,
  type TokenMeasurement,
  type TokenUsage,
} from './model.js';
import { AGENT_DESCRIPTION_ATTR, ATTR, OPERATION_SPAN_PREFIXES, PERSISTED_SPAN_ATTRIBUTES, RESOURCE_ATTR } from './telemetry/attribute-keys.js';

export interface NormalizationContext {
  sourceName: string;
  ingestedAt: string;
  /** Groups spans into one logical execution; defaults to each span's trace ID. */
  executionId?: string;
  jiraKey?: string;
}

function readString(attributes: AttributeMap, key: string): string | null {
  const value = attributes[key];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Accepts only non-negative integers (or their decimal-string form); anything else is `invalid`, never coerced. */
export function readTokenMeasurement(attributes: AttributeMap, key: string): TokenMeasurement {
  if (!(key in attributes) || attributes[key] === null) {
    return { status: 'unavailable', value: null, reason: 'missing', attribute: key };
  }
  const raw = attributes[key];
  const numeric = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  if (typeof numeric === 'number' && Number.isSafeInteger(numeric) && numeric >= 0) {
    return { status: 'measured', value: numeric, attribute: key };
  }
  return { status: 'unavailable', value: null, reason: 'invalid', attribute: key };
}

function deriveTotal(input: TokenMeasurement, output: TokenMeasurement): DerivedMeasurement {
  if (input.status === 'measured' && output.status === 'measured') {
    return { status: 'derived', value: input.value + output.value, derivedFrom: [input.attribute, output.attribute] };
  }
  return { status: 'unavailable', value: null, reason: 'missing-inputs' };
}

function readUsage(attributes: AttributeMap): TokenUsage {
  const inputTokens = readTokenMeasurement(attributes, ATTR.inputTokens);
  const outputTokens = readTokenMeasurement(attributes, ATTR.outputTokens);
  return {
    inputTokens,
    outputTokens,
    cacheReadInputTokens: readTokenMeasurement(attributes, ATTR.cacheReadInputTokens),
    cacheCreationInputTokens: readTokenMeasurement(attributes, ATTR.cacheCreationInputTokens),
    cacheWriteInputTokens: readTokenMeasurement(attributes, ATTR.cacheWriteInputTokens),
    reasoningOutputTokens: readTokenMeasurement(attributes, ATTR.reasoningOutputTokens),
    totalTokens: deriveTotal(inputTokens, outputTokens),
  };
}

/** Explicit `<agent-name>: <description>` convention, as emitted by the Agent Host for custom agents. */
const DESCRIPTION_PREFIX = /^([A-Za-z0-9][A-Za-z0-9._-]{0,63}):\s+\S/;

export function displayNameFromDescription(description: string | null): { name: string; source: AgentDisplayNameSource } | null {
  const match = description ? DESCRIPTION_PREFIX.exec(description) : null;
  return match ? { name: match[1], source: 'description-prefix' } : null;
}

export function classifyOperation(span: RawSpan): SpanOperation {
  const declared = readString(span.attributes, ATTR.operationName);
  const candidate = declared ?? span.name.split(' ')[0];
  return (OPERATION_SPAN_PREFIXES as readonly string[]).includes(candidate) ? (candidate as SpanOperation) : 'other';
}

function toIso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

/** A bare schema identifier such as `session.timing.construction_input` or `embeddings`. */
const SCHEMA_NAME = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*$/;

/**
 * Raw span names embed attribute values (e.g. `execute_tool <tool> <process.executable.name>`), which
 * would bypass the attribute allow-list. The persisted name is rebuilt from allow-listed fields only.
 */
export function safeSpanName(operation: SpanOperation, rawName: string, parts: { agentName: string | null; requestModel: string | null; toolName: string | null }): string {
  const suffix = { invoke_agent: parts.agentName, chat: parts.requestModel, execute_tool: parts.toolName, other: null }[operation];
  if (operation !== 'other') return suffix ? `${operation} ${suffix}` : operation;
  const first = rawName.trim().split(/\s+/)[0];
  return SCHEMA_NAME.test(first) ? first : 'other';
}

/** Converts a parsed span into a persisted record, keeping only allow-listed metadata attributes. */
export function normalizeSpan(span: RawSpan, context: NormalizationContext): SpanRecord {
  const keys = Object.keys(span.attributes);
  const observedAttributeKeys = keys.filter((key) => PERSISTED_SPAN_ATTRIBUTES.has(key)).sort();
  const durationMs =
    span.startTimeMs !== null && span.endTimeMs !== null && span.endTimeMs >= span.startTimeMs
      ? span.endTimeMs - span.startTimeMs
      : null;
  const displayName = displayNameFromDescription(readString(span.attributes, AGENT_DESCRIPTION_ATTR));
  const operation = classifyOperation(span);
  const agentName = readString(span.attributes, ATTR.agentName);
  const requestModel = readString(span.attributes, ATTR.requestModel);
  const toolName = readString(span.attributes, ATTR.toolName);

  return {
    schemaVersion: SPAN_RECORD_SCHEMA_VERSION,
    recordId: `${span.traceId}:${span.spanId}`,
    executionId: context.executionId ?? span.traceId,
    jiraKey: context.jiraKey ?? null,
    traceId: span.traceId,
    spanId: span.spanId,
    parentSpanId: span.parentSpanId,
    operation,
    spanName: safeSpanName(operation, span.name, { agentName, requestModel, toolName }),
    agentName,
    agentType: readString(span.attributes, ATTR.agentType),
    agentDisplayName: displayName?.name ?? null,
    agentDisplayNameSource: displayName?.source ?? null,
    conversationId: readString(span.attributes, ATTR.conversationId),
    provider: readString(span.attributes, ATTR.providerName),
    requestModel,
    responseModel: readString(span.attributes, ATTR.responseModel),
    toolName,
    startTime: toIso(span.startTimeMs),
    endTime: toIso(span.endTimeMs),
    durationMs,
    statusCode: span.statusCode,
    usage: readUsage(span.attributes),
    observedAttributeKeys,
    droppedAttributeCount: keys.length - observedAttributeKeys.length,
    telemetry: {
      format: span.format,
      sourceFile: context.sourceName,
      serviceName: readString(span.resourceAttributes, RESOURCE_ATTR.serviceName),
      scopeName: span.scopeName,
      ingestedAt: context.ingestedAt,
    },
  };
}
