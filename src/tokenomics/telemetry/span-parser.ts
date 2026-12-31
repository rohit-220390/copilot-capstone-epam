import type { AttributeMap, AttributePrimitive, AttributeValue, RawSpan, SpanStatusCode, TelemetryFormat } from '../model.js';

/**
 * Parses one JSONL line of telemetry into zero or more spans.
 *
 * Record classification, in order:
 *  1. Typed records (Agent Host file exporter): `type: "span"` is parsed; `type: "metric"` is skipped;
 *     any other `type` is rejected.
 *  2. `resourceSpans` — an OTLP/JSON `ExportTraceServiceRequest` (OpenTelemetry Collector `file` exporter).
 *  3. Metric envelopes (`scopeMetrics` / `resourceMetrics`) — skipped.
 *  4. Log/event records (`hrTime`, `severityNumber`, `resourceLogs`) — skipped. Checked before spans
 *     because a log record may also carry trace context.
 *  5. Untyped span-like records (`traceId`/`spanId`): the Copilot Chat extension's serialized
 *     ReadableSpan, and the Agent Host's untyped `vscode.*` session/timing spans.
 *
 * Span timestamps may be `[seconds, nanoseconds]` HrTime arrays or Unix epoch milliseconds.
 * The parent may be a flat `parentSpanId` (Agent Host) or `parentSpanContext.spanId` (extension).
 */
export type SkippedSignal = 'log' | 'metric';

export type LineParseResult =
  | { ok: true; spans: RawSpan[]; skippedSignal?: SkippedSignal }
  | { ok: false; error: string };

const TRACE_ID = /^[0-9a-f]{32}$/;
const SPAN_ID = /^[0-9a-f]{16}$/;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeId(value: unknown, pattern: RegExp): string | null {
  if (typeof value !== 'string') return null;
  const id = value.toLowerCase();
  if (!pattern.test(id) || /^0+$/.test(id)) return null;
  return id;
}

function toPrimitive(value: unknown): AttributePrimitive | null {
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

function toAttributeValue(value: unknown): AttributeValue {
  if (Array.isArray(value)) {
    return value.map(toPrimitive).filter((v): v is AttributePrimitive => v !== null);
  }
  return toPrimitive(value);
}

function flatAttributes(value: unknown): AttributeMap {
  if (!isObject(value)) return {};
  const result: AttributeMap = {};
  for (const [key, raw] of Object.entries(value)) {
    result[key] = toAttributeValue(raw);
  }
  return result;
}

const NANOS_PER_SECOND = 1_000_000_000;

/**
 * Accepts an HrTime `[seconds, nanoseconds]` pair or a number of Unix epoch milliseconds.
 * Zero (OpenTelemetry's "unset") and malformed values return null rather than a guessed time.
 */
export function timestampToMs(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [seconds, nanos] = value;
  if (!Number.isSafeInteger(seconds) || !Number.isSafeInteger(nanos)) return null;
  if (seconds < 0 || nanos < 0 || nanos >= NANOS_PER_SECOND) return null;
  if (seconds === 0 && nanos === 0) return null;
  return seconds * 1000 + nanos / 1_000_000;
}

function unixNanoToMs(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value);
  if (!/^\d+$/.test(text)) return null;
  const nanos = BigInt(text);
  if (nanos === 0n) return null;
  return Number(nanos / 1000n) / 1000;
}

function statusFromCode(code: unknown): SpanStatusCode {
  if (code === 1 || code === 'STATUS_CODE_OK') return 'ok';
  if (code === 2 || code === 'STATUS_CODE_ERROR') return 'error';
  return 'unset';
}

type ParentResult = { ok: true; parentSpanId: string | null } | { ok: false };

function isAbsent(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

/** Flat `parentSpanId` wins; `parentSpanContext.spanId` is the fallback. A present-but-malformed id is an error, never a silent root. */
function readParent(obj: JsonObject): ParentResult {
  if (!isAbsent(obj.parentSpanId)) {
    const id = normalizeId(obj.parentSpanId, SPAN_ID);
    return id ? { ok: true, parentSpanId: id } : { ok: false };
  }
  const context = isObject(obj.parentSpanContext) ? obj.parentSpanContext : undefined;
  if (context && !isAbsent(context.spanId)) {
    const id = normalizeId(context.spanId, SPAN_ID);
    return id ? { ok: true, parentSpanId: id } : { ok: false };
  }
  return { ok: true, parentSpanId: null };
}

function parseSpanRecord(obj: JsonObject, format: TelemetryFormat): LineParseResult {
  const traceId = normalizeId(obj.traceId, TRACE_ID);
  const spanId = normalizeId(obj.spanId, SPAN_ID);
  if (!traceId || !spanId) return { ok: false, error: 'missing or invalid traceId/spanId' };
  if (typeof obj.name !== 'string' || obj.name.trim() === '') return { ok: false, error: 'missing span name' };
  const parent = readParent(obj);
  if (!parent.ok) return { ok: false, error: 'invalid parent span id' };

  const resource = isObject(obj.resource) ? obj.resource : {};
  const scope = isObject(obj.instrumentationScope) ? obj.instrumentationScope : {};
  const status = isObject(obj.status) ? obj.status : {};

  return {
    ok: true,
    spans: [
      {
        format,
        traceId,
        spanId,
        parentSpanId: parent.parentSpanId,
        name: obj.name,
        startTimeMs: timestampToMs(obj.startTime),
        endTimeMs: timestampToMs(obj.endTime),
        statusCode: statusFromCode(status.code),
        attributes: flatAttributes(obj.attributes),
        resourceAttributes: flatAttributes(resource.attributes),
        scopeName: typeof scope.name === 'string' ? scope.name : null,
      },
    ],
  };
}

function otlpAnyValue(value: unknown): AttributeValue {
  if (!isObject(value)) return null;
  if (typeof value.stringValue === 'string') return value.stringValue;
  if (typeof value.boolValue === 'boolean') return value.boolValue;
  if (typeof value.doubleValue === 'number') return value.doubleValue;
  if (typeof value.intValue === 'number') return value.intValue;
  if (typeof value.intValue === 'string' && /^-?\d+$/.test(value.intValue)) {
    const parsed = Number(value.intValue);
    return Number.isSafeInteger(parsed) ? parsed : value.intValue;
  }
  if (isObject(value.arrayValue) && Array.isArray(value.arrayValue.values)) {
    return value.arrayValue.values
      .map(otlpAnyValue)
      .filter((v): v is AttributePrimitive => v !== null && !Array.isArray(v));
  }
  return null;
}

function otlpAttributes(value: unknown): AttributeMap {
  if (!Array.isArray(value)) return {};
  const result: AttributeMap = {};
  for (const entry of value) {
    if (isObject(entry) && typeof entry.key === 'string') {
      result[entry.key] = otlpAnyValue(entry.value);
    }
  }
  return result;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function parseOtlpEnvelope(obj: JsonObject): LineParseResult {
  const spans: RawSpan[] = [];
  let rejected = 0;

  for (const resourceSpans of asArray(obj.resourceSpans)) {
    if (!isObject(resourceSpans)) continue;
    const resource = isObject(resourceSpans.resource) ? resourceSpans.resource : {};
    const resourceAttributes = otlpAttributes(resource.attributes);

    for (const scopeSpans of asArray(resourceSpans.scopeSpans)) {
      if (!isObject(scopeSpans)) continue;
      const scope = isObject(scopeSpans.scope) ? scopeSpans.scope : {};

      for (const span of asArray(scopeSpans.spans)) {
        if (!isObject(span)) {
          rejected++;
          continue;
        }
        const traceId = normalizeId(span.traceId, TRACE_ID);
        const spanId = normalizeId(span.spanId, SPAN_ID);
        if (!traceId || !spanId || typeof span.name !== 'string' || span.name.trim() === '') {
          rejected++;
          continue;
        }
        const status = isObject(span.status) ? span.status : {};
        spans.push({
          format: 'otlp-json',
          traceId,
          spanId,
          parentSpanId: normalizeId(span.parentSpanId, SPAN_ID),
          name: span.name,
          startTimeMs: unixNanoToMs(span.startTimeUnixNano),
          endTimeMs: unixNanoToMs(span.endTimeUnixNano),
          statusCode: statusFromCode(status.code),
          attributes: otlpAttributes(span.attributes),
          resourceAttributes,
          scopeName: typeof scope.name === 'string' ? scope.name : null,
        });
      }
    }
  }

  if (spans.length === 0 && rejected > 0) return { ok: false, error: `${rejected} OTLP span(s) missing valid ids or name` };
  return { ok: true, spans };
}

export function parseTelemetryLine(line: string): LineParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return { ok: false, error: 'not valid JSON' };
  }
  if (!isObject(parsed)) return { ok: false, error: 'not a JSON object' };

  if ('type' in parsed) {
    if (parsed.type === 'span') return parseSpanRecord(parsed, 'typed-span');
    if (parsed.type === 'metric') return { ok: true, spans: [], skippedSignal: 'metric' };
    return { ok: false, error: `unsupported record type ${JSON.stringify(parsed.type)}` };
  }
  if (Array.isArray(parsed.resourceSpans)) return parseOtlpEnvelope(parsed);
  if (Array.isArray(parsed.scopeMetrics) || Array.isArray(parsed.resourceMetrics)) return { ok: true, spans: [], skippedSignal: 'metric' };
  if ('hrTime' in parsed || 'severityNumber' in parsed || Array.isArray(parsed.resourceLogs)) {
    return { ok: true, spans: [], skippedSignal: 'log' };
  }
  if ('traceId' in parsed || 'spanId' in parsed) return parseSpanRecord(parsed, 'untyped-span');
  return { ok: false, error: 'unrecognized telemetry shape' };
}
