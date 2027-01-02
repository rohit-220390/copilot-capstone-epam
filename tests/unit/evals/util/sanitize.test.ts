import {
  MAX_PERSISTED_TEXT_LENGTH,
  REDACTED,
  assertSafeText,
  containsSensitiveText,
  sanitizeForPersistence,
} from '../../../../src/evals/util/sanitize.js';

describe('sensitive text handling', () => {
  it('detects credential patterns and email addresses', () => {
    expect(containsSensitiveText('Authorization: Bearer abc123def456')).toBe(true);
    expect(containsSensitiveText('password=hunter22')).toBe(true);
    expect(containsSensitiveText('approved by someone@example.com')).toBe(true);
    expect(containsSensitiveText('copied from the VERIFY summary')).toBe(false);
  });

  it('rejects sensitive or empty input text', () => {
    expect(() => assertSafeText('token=abc123', 'provenance')).toThrow('provenance contains sensitive data');
    expect(() => assertSafeText('  ', 'provenance')).toThrow('provenance must be a non-empty string.');
    expect(assertSafeText('VERIFY summary', 'provenance')).toBe('VERIFY summary');
  });

  it('replaces sensitive text and bounds length before persistence', () => {
    expect(sanitizeForPersistence('secret: "abcdefgh"')).toBe(REDACTED);
    const bounded = sanitizeForPersistence('x'.repeat(MAX_PERSISTED_TEXT_LENGTH + 10));
    expect(bounded).toHaveLength(MAX_PERSISTED_TEXT_LENGTH);
    expect(sanitizeForPersistence('plain reason')).toBe('plain reason');
  });
});
