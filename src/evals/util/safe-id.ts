const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Identifiers used in file names and reports: 1-64 safe characters, no path traversal. */
export function isSafeId(value: string): boolean {
  return SAFE_ID.test(value) && !value.includes('..');
}

export function assertSafeId(value: unknown, label: string): string {
  if (typeof value !== 'string' || !isSafeId(value)) {
    throw new Error(`${label} must be 1-64 characters: letters, digits, ".", "_" or "-", starting with a letter or digit.`);
  }
  return value;
}
