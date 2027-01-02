import { freshnessOf } from '../../../../src/evals/evidence/freshness.js';
import type { SubjectRoot } from '../../../../src/evals/model.js';

const root = (role: SubjectRoot['role'], worktreeFingerprint: string | null): SubjectRoot => ({
  role, locationSha256: 'a'.repeat(64), gitHead: null, dirty: null, worktreeFingerprint,
});
const current = 'c'.repeat(64);
const subject = [root('orchestrator', current), root('product', 'p'.repeat(64))];

describe('freshnessOf', () => {
  it('is current only for an exact fingerprint match on the record root', () => {
    expect(freshnessOf({ root: 'orchestrator', worktreeFingerprint: current }, { subject, productRootSupplied: true })).toBe('current');
    expect(freshnessOf({ root: 'product', worktreeFingerprint: current }, { subject, productRootSupplied: true })).toBe('stale');
  });

  it('is unbound without a declared fingerprint or without a current fingerprint', () => {
    expect(freshnessOf({ root: 'orchestrator' }, { subject, productRootSupplied: true })).toBe('unbound');
    expect(freshnessOf({ root: 'orchestrator', worktreeFingerprint: current }, { subject: [root('orchestrator', null)], productRootSupplied: false })).toBe('unbound');
  });

  it('reports an unsupplied product root before considering fingerprints', () => {
    expect(freshnessOf({ root: 'product', worktreeFingerprint: current }, { subject: [root('orchestrator', current)], productRootSupplied: false }))
      .toBe('root-not-supplied');
  });
});
