import type { Freshness, SubjectRoot } from '../model.js';

export interface FreshnessSubject {
  subject: readonly SubjectRoot[];
  productRootSupplied: boolean;
}

/**
 * Binds a declared evidence record to the current subject. Only an exact fingerprint match is current;
 * a record without a fingerprint, or a root whose current fingerprint is unknown, is unbound.
 */
export function freshnessOf(
  record: { root: 'orchestrator' | 'product'; worktreeFingerprint?: string },
  context: FreshnessSubject,
): Freshness {
  if (record.root === 'product' && !context.productRootSupplied) return 'root-not-supplied';
  const current = context.subject.find((root) => root.role === record.root)?.worktreeFingerprint ?? null;
  if (record.worktreeFingerprint === undefined || current === null) return 'unbound';
  return record.worktreeFingerprint === current ? 'current' : 'stale';
}
