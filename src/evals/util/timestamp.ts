const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/** Accepts only ISO 8601 timestamps with an explicit timezone; returns epoch milliseconds. */
export function parseZonedTimestamp(value: unknown, label: string): number {
  if (typeof value !== 'string' || !ISO_WITH_ZONE.test(value)) {
    throw new Error(`${label} must be an ISO 8601 timestamp with an explicit timezone (e.g. 2027-01-01T10:00:00Z).`);
  }
  const milliseconds = Date.parse(value);
  if (Number.isNaN(milliseconds)) throw new Error(`${label} is not a valid timestamp.`);
  return milliseconds;
}
