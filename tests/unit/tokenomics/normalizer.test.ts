import type { AttributeMap, RawSpan } from '../../../src/tokenomics/model.js';
import { classifyOperation, normalizeSpan, readTokenMeasurement } from '../../../src/tokenomics/normalizer.js';
import { recordBySpan, spanIdOf, syntheticRecords, traceIdOf } from '../../fixtures/tokenomics/synthetic-spans.js';

const context = { sourceName: 'synthetic.jsonl', ingestedAt: '2026-12-13T00:00:00.000Z' };

function rawSpan(attributes: AttributeMap, name = 'chat gpt-4o'): RawSpan {
  return {
    format: 'untyped-span',
    traceId: traceIdOf(1),
    spanId: spanIdOf(1),
    parentSpanId: null,
    name,
    startTimeMs: 1_000,
    endTimeMs: 3_500,
    statusCode: 'unset',
    attributes,
    resourceAttributes: { 'service.name': 'copilot-chat' },
    scopeName: 'copilot-chat',
  };
}

describe('readTokenMeasurement', () => {
  it('preserves an actual value exactly', () => {
    expect(readTokenMeasurement({ k: 1234 }, 'k')).toEqual({ status: 'measured', value: 1234, attribute: 'k' });
  });

  it('keeps a genuine zero as measured, distinct from a missing attribute', () => {
    expect(readTokenMeasurement({ k: 0 }, 'k')).toEqual({ status: 'measured', value: 0, attribute: 'k' });
    expect(readTokenMeasurement({}, 'k')).toEqual({ status: 'unavailable', value: null, reason: 'missing', attribute: 'k' });
    expect(readTokenMeasurement({ k: null }, 'k')).toMatchObject({ status: 'unavailable', reason: 'missing' });
  });

  it('accepts a decimal integer string', () => {
    expect(readTokenMeasurement({ k: '42' }, 'k')).toMatchObject({ status: 'measured', value: 42 });
  });

  it.each([[-1], [1.5], ['abc'], ['1e3'], [true], [Number.MAX_SAFE_INTEGER + 2], [[1, 2]]])(
    'marks %p as invalid rather than coercing it',
    (value) => {
      expect(readTokenMeasurement({ k: value as AttributeMap[string] }, 'k')).toEqual({
        status: 'unavailable',
        value: null,
        reason: 'invalid',
        attribute: 'k',
      });
    },
  );
});

describe('classifyOperation', () => {
  it('prefers gen_ai.operation.name', () => {
    expect(classifyOperation(rawSpan({ 'gen_ai.operation.name': 'invoke_agent' }, 'something else'))).toBe('invoke_agent');
  });

  it('falls back to the documented span-name prefix', () => {
    expect(classifyOperation(rawSpan({}, 'execute_tool readFile'))).toBe('execute_tool');
  });

  it('classifies unknown operations as other', () => {
    expect(classifyOperation(rawSpan({ 'gen_ai.operation.name': 'embeddings' }, 'embeddings x'))).toBe('other');
  });
});

describe('normalizeSpan', () => {
  it('derives total tokens only from measured input and output', () => {
    const record = normalizeSpan(rawSpan({ 'gen_ai.usage.input_tokens': 500, 'gen_ai.usage.output_tokens': 100 }), context);
    expect(record.usage.totalTokens).toEqual({
      status: 'derived',
      value: 600,
      derivedFrom: ['gen_ai.usage.input_tokens', 'gen_ai.usage.output_tokens'],
    });
  });

  it('leaves total unavailable when either side is missing', () => {
    const record = normalizeSpan(rawSpan({ 'gen_ai.usage.input_tokens': 500 }), context);
    expect(record.usage.outputTokens.status).toBe('unavailable');
    expect(record.usage.totalTokens).toEqual({ status: 'unavailable', value: null, reason: 'missing-inputs' });
  });

  it('keeps unknown model and provider as null', () => {
    const record = normalizeSpan(rawSpan({ 'gen_ai.request.model': '  ' }), context);
    expect(record.provider).toBeNull();
    expect(record.requestModel).toBeNull();
    expect(record.responseModel).toBeNull();
  });

  it('never persists content or identity attributes', () => {
    const record = normalizeSpan(
      rawSpan({
        'gen_ai.usage.input_tokens': 1,
        'gen_ai.input.messages': 'SECRET PROMPT',
        'gen_ai.output.messages': 'SECRET RESPONSE',
        'gen_ai.tool.call.arguments': 'SECRET ARGS',
        'user.name': 'someone',
      }),
      context,
    );
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain('SECRET');
    expect(serialized).not.toContain('someone');
    expect(record.observedAttributeKeys).toEqual(['gen_ai.usage.input_tokens']);
    expect(record.droppedAttributeCount).toBe(4);
  });

  it('defaults executionId to the trace id and records explicit correlation only when supplied', () => {
    const plain = normalizeSpan(rawSpan({}), context);
    expect(plain.executionId).toBe(traceIdOf(1));
    expect(plain.jiraKey).toBeNull();

    const correlated = normalizeSpan(rawSpan({}), { ...context, executionId: 'run-1', jiraKey: 'ABC-1' });
    expect(correlated.executionId).toBe('run-1');
    expect(correlated.jiraKey).toBe('ABC-1');
  });

  it('computes duration and ISO timestamps from span timing', () => {
    const record = normalizeSpan(rawSpan({}), context);
    expect(record.startTime).toBe('1970-01-01T00:00:01.000Z');
    expect(record.durationMs).toBe(2500);
  });

  it('normalizes the synthetic workflow fixture', () => {
    const records = syntheticRecords();
    const chat = recordBySpan(records, 2);
    expect(chat.operation).toBe('chat');
    expect(chat.provider).toBe('github');
    expect(chat.responseModel).toBe('gpt-4o-2024-11-20');
    expect(chat.usage.cacheReadInputTokens).toMatchObject({ status: 'measured', value: 200 });
    expect(chat.telemetry).toMatchObject({ format: 'untyped-span', serviceName: 'copilot-chat' });
  });
});
