import { parseZonedTimestamp } from '../../../../src/evals/util/timestamp.js';

describe('parseZonedTimestamp', () => {
  it('accepts UTC and offset timestamps', () => {
    expect(parseZonedTimestamp('2027-01-01T00:00:00Z', 't')).toBe(Date.UTC(2027, 0, 1));
    expect(parseZonedTimestamp('2027-01-01T05:30:00.123+05:30', 't')).toBe(Date.UTC(2027, 0, 1, 0, 0, 0, 123));
  });

  it('rejects timestamps without an explicit timezone or in non-ISO offset form', () => {
    for (const value of ['2027-01-01T00:00:00', '2027-01-01', '2026-12-28T14:03:07.794+0000', 20270101]) {
      expect(() => parseZonedTimestamp(value, 'recordedAt')).toThrow('recordedAt must be an ISO 8601 timestamp');
    }
  });

  it('rejects calendar-invalid values', () => {
    expect(() => parseZonedTimestamp('2027-13-40T00:00:00Z', 'recordedAt')).toThrow('not a valid timestamp');
  });
});
