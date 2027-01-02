import { redact } from '../../security/redactor.js';
import { scanContent } from '../../security/secret-scanner.js';
import { sha256Hex } from './canonical.js';

export const MAX_PERSISTED_TEXT_LENGTH = 500;
export const REDACTED = '[REDACTED]';
const EMAIL = /[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/;
const EMAIL_GLOBAL = new RegExp(EMAIL.source, 'g');
/** Windows drive paths, UNC paths and POSIX absolute paths (not URL paths or relative segments). */
const ABSOLUTE_PATHS = [
  /(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'<>|]*/g,
  /(?<!\\)\\\\[^\s"'<>|\\]+[^\s"'<>|]*/g,
  /(?<![\w.~\-/\\:])\/[^\s/"'<>|][^\s"'<>|]*/g,
];

export function containsSensitiveText(value: string): boolean {
  return redact(value) !== value || scanContent('evals-text', value).length > 0 || EMAIL.test(value);
}

export function containsAbsolutePath(value: string): boolean {
  return ABSOLUTE_PATHS.some((pattern) => new RegExp(pattern.source).test(value));
}

/** Replaces absolute paths with a stable digest label so local user paths are never persisted. */
export function maskAbsolutePaths(value: string): string {
  return ABSOLUTE_PATHS.reduce(
    (text, pattern) => text.replace(pattern, (match) => `[absolute-path:${sha256Hex(match).slice(0, 12)}]`),
    value,
  );
}

/** Redacts credential patterns and email addresses within text shown to the operator. */
export function redactText(value: string): string {
  return redact(value).replace(EMAIL_GLOBAL, REDACTED);
}

/** Validates supplied input text; sensitive content and absolute paths are rejected rather than stored. */
export function assertSafeText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} must be a non-empty string.`);
  if (containsSensitiveText(value)) throw new Error(`${label} contains sensitive data and cannot be used as evidence.`);
  if (containsAbsolutePath(value)) throw new Error(`${label} contains an absolute path; use a repository-relative path or a description.`);
  return value;
}

/** Prepares text for persistence: sensitive content is replaced, absolute paths are masked and length is bounded. */
export function sanitizeForPersistence(value: string): string {
  const safe = containsSensitiveText(value) ? REDACTED : maskAbsolutePaths(value);
  return safe.length > MAX_PERSISTED_TEXT_LENGTH ? `${safe.slice(0, MAX_PERSISTED_TEXT_LENGTH - 1)}…` : safe;
}
