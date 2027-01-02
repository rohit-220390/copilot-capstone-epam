import { parseStrictJson } from '../../../../src/evals/util/strict-json.js';

describe('parseStrictJson', () => {
  it('parses valid JSON including nested objects that reuse key names', () => {
    expect(parseStrictJson('{"a":{"a":1},"b":[{"a":2},{"a":3}],"c":"{\\"a\\":1,\\"a\\":2}"}', 'x')).toEqual({
      a: { a: 1 },
      b: [{ a: 2 }, { a: 3 }],
      c: '{"a":1,"a":2}',
    });
  });

  it('rejects duplicate keys at any depth', () => {
    expect(() => parseStrictJson('{"a":1,"a":2}', 'x')).toThrow('Duplicate JSON key "a" in x.');
    expect(() => parseStrictJson('{"outer":{"k":{},"k":1}}', 'x')).toThrow('Duplicate JSON key "k"');
    expect(() => parseStrictJson('[{"k":1,"k":2}]', 'x')).toThrow('Duplicate JSON key "k"');
  });

  it('treats escaped quotes and equivalent escapes as the same key', () => {
    expect(() => parseStrictJson('{"a\\"b":1,"a\\u0022b":2}', 'x')).toThrow('Duplicate JSON key');
  });

  it('rejects malformed JSON without echoing its content', () => {
    expect(() => parseStrictJson('{"a":', 'input.json')).toThrow('Invalid JSON in input.json.');
  });
});
