import { parseTelemetryLine } from '../../../src/tokenomics/telemetry/span-parser.js';
import { parseTelemetryContent } from '../../../src/tokenomics/telemetry/telemetry-source.js';
import { BASE_EPOCH_SECONDS, fileExporterSpan, spanIdOf, traceIdOf } from '../../fixtures/tokenomics/synthetic-spans.js';

describe('parseTelemetryLine — Copilot file-exporter shape (synthetic)', () => {
  it('extracts ids, parent, timing, attributes, resource and scope', () => {
    const line = JSON.stringify(
      fileExporterSpan({ trace: 1, span: 2, parent: 1, name: 'chat gpt-4o', durationMs: 1500, attributes: { 'gen_ai.usage.input_tokens': 10 } }),
    );
    const result = parseTelemetryLine(line);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [span] = result.spans;
    expect(span.format).toBe('untyped-span');
    expect(span.traceId).toBe(traceIdOf(1));
    expect(span.spanId).toBe(spanIdOf(2));
    expect(span.parentSpanId).toBe(spanIdOf(1));
    expect(span.startTimeMs).toBe(BASE_EPOCH_SECONDS * 1000);
    expect(span.endTimeMs! - span.startTimeMs!).toBeCloseTo(1500);
    expect(span.attributes['gen_ai.usage.input_tokens']).toBe(10);
    expect(span.resourceAttributes['service.name']).toBe('copilot-chat');
    expect(span.scopeName).toBe('copilot-chat');
  });

  it('treats a span without parentSpanContext as a root span', () => {
    const result = parseTelemetryLine(JSON.stringify(fileExporterSpan({ trace: 1, span: 1, name: 'invoke_agent x' })));
    expect(result.ok && result.spans[0].parentSpanId).toBeNull();
  });

  it('replaces non-primitive attribute values with null instead of keeping nested content', () => {
    const line = JSON.stringify(fileExporterSpan({ trace: 1, span: 1, name: 'chat', attributes: { nested: { a: 1 }, list: ['a', 1, { b: 2 }] } }));
    const result = parseTelemetryLine(line);
    expect(result.ok && result.spans[0].attributes).toEqual({ nested: null, list: ['a', 1] });
  });

  it.each([
    ['invalid JSON', '{not json', 'not valid JSON'],
    ['a JSON array', '[1,2]', 'not a JSON object'],
    ['an unknown object', '{"hello":"world"}', 'unrecognized telemetry shape'],
    ['an all-zero trace id', JSON.stringify({ ...fileExporterSpan({ trace: 1, span: 1, name: 'chat' }), traceId: '0'.repeat(32) }), 'missing or invalid traceId/spanId'],
    ['a malformed span id', JSON.stringify({ ...fileExporterSpan({ trace: 1, span: 1, name: 'chat' }), spanId: 'xyz' }), 'missing or invalid traceId/spanId'],
    ['a missing name', JSON.stringify({ ...fileExporterSpan({ trace: 1, span: 1, name: 'chat' }), name: '' }), 'missing span name'],
  ])('rejects %s', (_label, line, error) => {
    expect(parseTelemetryLine(line)).toEqual({ ok: false, error });
  });
});

describe('parseTelemetryLine — OTLP/JSON envelope (synthetic)', () => {
  const envelope = {
    resourceSpans: [
      {
        resource: { attributes: [{ key: 'service.name', value: { stringValue: 'github-copilot' } }] },
        scopeSpans: [
          {
            scope: { name: 'github-copilot' },
            spans: [
              {
                traceId: traceIdOf(5),
                spanId: spanIdOf(6),
                parentSpanId: '',
                name: 'chat gpt-4o',
                startTimeUnixNano: '1765600000000000000',
                endTimeUnixNano: '1765600002000000000',
                status: { code: 'STATUS_CODE_ERROR' },
                attributes: [
                  { key: 'gen_ai.usage.input_tokens', value: { intValue: '1234' } },
                  { key: 'gen_ai.request.model', value: { stringValue: 'gpt-4o' } },
                  { key: 'gen_ai.response.finish_reasons', value: { arrayValue: { values: [{ stringValue: 'stop' }] } } },
                ],
              },
              { traceId: 'bad', spanId: spanIdOf(7), name: 'chat' },
            ],
          },
        ],
      },
    ],
  };

  it('decodes OTLP attribute values, int64 strings, empty parent ids and status codes', () => {
    const result = parseTelemetryLine(JSON.stringify(envelope));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spans).toHaveLength(1);
    const [span] = result.spans;
    expect(span.format).toBe('otlp-json');
    expect(span.parentSpanId).toBeNull();
    expect(span.statusCode).toBe('error');
    expect(span.startTimeMs).toBe(1_765_600_000_000);
    expect(span.endTimeMs).toBe(1_765_600_002_000);
    expect(span.attributes['gen_ai.usage.input_tokens']).toBe(1234);
    expect(span.attributes['gen_ai.response.finish_reasons']).toEqual(['stop']);
    expect(span.resourceAttributes['service.name']).toBe('github-copilot');
  });

  it('fails the line when every span in the envelope is invalid', () => {
    const bad = { resourceSpans: [{ scopeSpans: [{ spans: [{ traceId: 'bad', spanId: 'bad', name: 'x' }] }] }] };
    expect(parseTelemetryLine(JSON.stringify(bad)).ok).toBe(false);
  });
});

describe('parseTelemetryContent', () => {
  it('skips blank lines and reports invalid lines with their 1-based line numbers', () => {
    const good = JSON.stringify(fileExporterSpan({ trace: 1, span: 1, name: 'chat' }));
    const batch = parseTelemetryContent('spans.jsonl', `${good}\r\n\n{broken\n${good}\n`);
    expect(batch.spans).toHaveLength(2);
    expect(batch.invalidLines).toEqual([{ lineNumber: 3, error: 'not valid JSON' }]);
  });

  it('skips log and metric lines that Copilot writes to the same file instead of reporting them invalid', () => {
    const span = JSON.stringify(fileExporterSpan({ trace: 1, span: 1, name: 'chat' }));
    const log = JSON.stringify({ hrTime: [1, 0], body: 'copilot_chat.agent.turn', attributes: {} });
    const metric = JSON.stringify({ resource: {}, scopeMetrics: [] });
    const batch = parseTelemetryContent('mixed.jsonl', [span, log, metric].join('\n'));
    expect(batch.spans).toHaveLength(1);
    expect(batch.invalidLines).toEqual([]);
    expect(batch.skippedSignalLines).toEqual({ log: 1, metric: 1 });
  });
});
