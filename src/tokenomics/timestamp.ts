export class TimestampError extends Error {}

/** Parse a timezone-qualified ISO timestamp without accepting invalid calendar dates. */
export function parseTimestamp(value: unknown, label: string): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new TimestampError(`${label} must be an ISO timestamp with an explicit timezone.`);
  }
  const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!date) throw new TimestampError(`${label} must be an ISO timestamp with an explicit timezone.`);
  const year = Number(date[1]);
  const month = Number(date[2]);
  const day = Number(date[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const parsed = Date.parse(value);
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1] || !Number.isFinite(parsed)) {
    throw new TimestampError(`${label} must be an ISO timestamp with an explicit timezone.`);
  }
  return parsed;
}
