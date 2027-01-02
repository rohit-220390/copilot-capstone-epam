/**
 * Tokenomics data model.
 *
 * Every numeric usage field distinguishes three states so that a genuine zero is never
 * confused with missing telemetry:
 *   - `measured`    — value read verbatim from a telemetry attribute
 *   - `derived`     — computed only from other `measured` values
 *   - `unavailable` — the attribute was absent or could not be parsed; value is `null`
 */

export type TelemetryFormat = 'typed-span' | 'untyped-span' | 'otlp-json';

export type AttributePrimitive = string | number | boolean;
export type AttributeValue = AttributePrimitive | AttributePrimitive[] | null;
export type AttributeMap = Record<string, AttributeValue>;

export type SpanStatusCode = 'unset' | 'ok' | 'error';

/** Format-independent span shape produced by the telemetry parsers, before normalization. */
export interface RawSpan {
  format: TelemetryFormat;
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  name: string;
  startTimeMs: number | null;
  endTimeMs: number | null;
  statusCode: SpanStatusCode;
  attributes: AttributeMap;
  resourceAttributes: AttributeMap;
  scopeName: string | null;
}

export type UnavailableReason = 'missing' | 'invalid';

export type TokenMeasurement =
  | { status: 'measured'; value: number; attribute: string }
  | { status: 'unavailable'; value: null; reason: UnavailableReason; attribute: string };

export type DerivedMeasurement =
  | { status: 'derived'; value: number; derivedFrom: string[] }
  | { status: 'unavailable'; value: null; reason: 'missing-inputs' };

export interface TokenUsage {
  /** Total prompt tokens. Cache-read and cache-write counts are subsets of this value, never added to it. */
  inputTokens: TokenMeasurement;
  /** Total completion tokens. Reasoning tokens are a subset of this value, never added to it. */
  outputTokens: TokenMeasurement;
  cacheReadInputTokens: TokenMeasurement;
  /** `gen_ai.usage.cache_creation.input_tokens` (extension-host / OTel GenAI conventions). */
  cacheCreationInputTokens: TokenMeasurement;
  /**
   * `gen_ai.usage.cache_write.input_tokens` (Agent Host runtime). Kept separate from cache creation
   * because equivalence with that attribute is not documented.
   */
  cacheWriteInputTokens: TokenMeasurement;
  reasoningOutputTokens: TokenMeasurement;
  /** input + output, only when both are measured. */
  totalTokens: DerivedMeasurement;
}

export type SpanOperation = 'invoke_agent' | 'chat' | 'execute_tool' | 'other';

export interface TelemetryProvenance {
  format: TelemetryFormat;
  /** File name only; directories are omitted so local user paths are not persisted. */
  sourceFile: string;
  serviceName: string | null;
  scopeName: string | null;
  ingestedAt: string;
}

export const SPAN_RECORD_SCHEMA_VERSION = 2;

/** Where a human-readable agent name came from. Only explicit, documented sources are allowed. */
export type AgentDisplayNameSource = 'description-prefix';

/** One persisted line of `executions.jsonl`. Contains metadata only — never prompt/response content. */
export interface SpanRecord {
  schemaVersion: typeof SPAN_RECORD_SCHEMA_VERSION;
  /** Out-of-window ancestor retained for attribution, not for metrics. */
  attributionOnly?: true;
  /** `${traceId}:${spanId}` — the de-duplication key. */
  recordId: string;
  /** Caller-supplied grouping key (e.g. one SDLC workflow run); defaults to the trace ID. */
  executionId: string;
  /** Explicit correlation supplied at ingestion time; never inferred from content. */
  jiraKey: string | null;
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  operation: SpanOperation;
  spanName: string;
  /** Runtime agent identifier emitted on this span (may be opaque). Ownership is resolved separately via the span tree. */
  agentName: string | null;
  agentType: string | null;
  /**
   * Human-readable name taken from an explicit `<agent-name>: <description>` prefix in
   * `gen_ai.agent.description`. The description itself is not persisted.
   */
  agentDisplayName: string | null;
  agentDisplayNameSource: AgentDisplayNameSource | null;
  conversationId: string | null;
  provider: string | null;
  requestModel: string | null;
  responseModel: string | null;
  toolName: string | null;
  startTime: string | null;
  endTime: string | null;
  durationMs: number | null;
  statusCode: SpanStatusCode;
  usage: TokenUsage;
  /** Allow-listed attribute keys that were present on the span (names only). */
  observedAttributeKeys: string[];
  /** Count of attributes discarded because they are not on the allow-list (content, identity, etc.). */
  droppedAttributeCount: number;
  telemetry: TelemetryProvenance;
}

export type AttributionEvidence = 'self-invoke-agent' | 'ancestor-invoke-agent' | 'span-attribute';

export type AgentAttribution =
  | {
      status: 'attributed';
      /** Runtime identifier from `gen_ai.agent.name`. */
      agentName: string;
      agentType: string | null;
      /** Null when no explicit display-name source exists — never guessed. */
      displayName: string | null;
      displayNameSource: AgentDisplayNameSource | null;
      agentSpanId: string;
      evidence: AttributionEvidence;
    }
  | { status: 'unattributed'; reason: 'no-agent-ancestor' | 'broken-parent-chain' | 'agent-span-without-name' | 'cyclic-parent-chain' };
