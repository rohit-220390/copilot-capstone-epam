import { assertSafeId, isSafeId } from '../../../../src/evals/util/safe-id.js';

describe('safe identifiers', () => {
  it('accepts 1-64 safe characters starting with a letter or digit', () => {
    expect(isSafeId('a')).toBe(true);
    expect(isSafeId('eval-EPMCDMETST-52015-20270101T000000Z-abc123')).toBe(true);
    expect(isSafeId(`a${'b'.repeat(63)}`)).toBe(true);
  });

  it('rejects traversal, separators, leading punctuation and over-long values', () => {
    for (const value of ['', '.hidden', '-x', 'a..b', 'a/b', 'a\\b', 'a b', `a${'b'.repeat(64)}`]) {
      expect(isSafeId(value)).toBe(false);
    }
    expect(() => assertSafeId(42, 'executionId')).toThrow('executionId must be 1-64 characters');
  });
});
