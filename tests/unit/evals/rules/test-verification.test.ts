import { ORCHESTRATOR_FINGERPRINT, STALE_FINGERPRINT, cleanupFixtures, evidenceInput, runRule, type Fixture } from './harness.js';

afterEach(cleanupFixtures);

type Kind = 'unit-tests' | 'documentation-quality' | 'secret-scan' | 'integration-tests';

function record(id: string, kind: Kind, outcome: 'pass' | 'fail', fingerprint: string | null = ORCHESTRATOR_FINGERPRINT, root = 'orchestrator'): Record<string, unknown> {
  return {
    id, kind, root, command: kind === 'documentation-quality' ? null : `npm run ${kind}`, outcome,
    exitCode: outcome === 'fail' ? 1 : 0, passed: 5, failed: outcome === 'fail' ? 3 : 0,
    recordedAt: '2027-01-01T10:00:00Z', provenance: 'synthetic VERIFY summary',
    ...(fingerprint === null ? {} : { worktreeFingerprint: fingerprint }),
  };
}

const U = (outcome: 'pass' | 'fail' = 'pass', fingerprint: string | null = ORCHESTRATOR_FINGERPRINT, root = 'orchestrator') => record('unit', 'unit-tests', outcome, fingerprint, root);
const D = (fingerprint: string | null = ORCHESTRATOR_FINGERPRINT) => record('docs', 'documentation-quality', 'pass', fingerprint);
const S = (fingerprint: string | null = ORCHESTRATOR_FINGERPRINT) => record('secrets', 'secret-scan', 'pass', fingerprint);

function triple(fixture: Fixture): [string, string, string] {
  return [runRule('TST-001', fixture).status, runRule('TST-002', fixture).status, runRule('TST-003', fixture).status];
}

const verification = (...records: Record<string, unknown>[]): Fixture => ({ input: evidenceInput({ verification: records }) });

describe('TST-001 / TST-002 / TST-003 separation (T1-T12)', () => {
  it('T1: current unit evidence reporting failed tests → FAIL / PASS / PASS', () => {
    expect(triple(verification(U('fail'), D(), S()))).toEqual(['FAIL', 'PASS', 'PASS']);
  });

  it('T2: all current and passing → PASS / PASS / PASS', () => {
    expect(triple(verification(U(), D(), S()))).toEqual(['PASS', 'PASS', 'PASS']);
  });

  it('T3: stale failing unit evidence never FAILs → PARTIAL / PASS / PARTIAL', () => {
    expect(triple(verification(U('fail', STALE_FINGERPRINT), D(), S()))).toEqual(['PARTIAL', 'PASS', 'PARTIAL']);
  });

  it('T4: all stale (one failing) → NOT_EVALUATED / PASS / NOT_EVALUATED', () => {
    expect(triple(verification(U('fail', STALE_FINGERPRINT), D(STALE_FINGERPRINT), S(STALE_FINGERPRINT)))).toEqual(['NOT_EVALUATED', 'PASS', 'NOT_EVALUATED']);
  });

  it('T5: all unbound → NOT_EVALUATED / PASS / NOT_EVALUATED', () => {
    expect(triple(verification(U('pass', null), D(null), S(null)))).toEqual(['NOT_EVALUATED', 'PASS', 'NOT_EVALUATED']);
  });

  it('T6: secret scan missing → PASS / PARTIAL / PASS', () => {
    expect(triple(verification(U(), D()))).toEqual(['PASS', 'PARTIAL', 'PASS']);
  });

  it('T7: only current failing unit evidence → FAIL / PARTIAL / PASS', () => {
    expect(triple(verification(U('fail')))).toEqual(['FAIL', 'PARTIAL', 'PASS']);
  });

  it('T8: verification absent → NOT_EVALUATED ×3', () => {
    expect(triple({ input: evidenceInput() })).toEqual(['NOT_EVALUATED', 'NOT_EVALUATED', 'NOT_EVALUATED']);
    expect(triple({})).toEqual(['NOT_EVALUATED', 'NOT_EVALUATED', 'NOT_EVALUATED']);
  });

  it('T9: verification empty → NOT_EVALUATED ×3', () => {
    expect(triple(verification())).toEqual(['NOT_EVALUATED', 'NOT_EVALUATED', 'NOT_EVALUATED']);
  });

  it('T10: product-root unit evidence without a product root → PARTIAL / PASS / PARTIAL', () => {
    const fixture = verification(U('pass', ORCHESTRATOR_FINGERPRINT, 'product'), D(), S());
    expect(triple(fixture)).toEqual(['PARTIAL', 'PASS', 'PARTIAL']);
    expect(runRule('TST-003', fixture).items?.find((item) => item.id === 'unit')?.freshness).toBe('root-not-supplied');
  });

  it('T11: integration evidence is evaluated but not required → FAIL / PASS / PASS', () => {
    const fixture = verification(U('fail'), record('integration', 'integration-tests', 'pass'), D(), S());
    expect(triple(fixture)).toEqual(['FAIL', 'PASS', 'PASS']);
    expect(runRule('TST-002', fixture).items?.map((item) => item.id)).toEqual(['documentation-quality', 'secret-scan', 'unit-tests']);
  });

  it('T12: a passing record with a non-zero exit code is rejected before evaluation', () => {
    const contradictory = { ...U(), exitCode: 1, failed: 0 };
    expect(() => runRule('TST-001', verification(contradictory))).toThrow('declares outcome "pass"');
  });

  it('records freshness on every item and keeps the declared basis', () => {
    const check = runRule('TST-001', verification(U('fail', STALE_FINGERPRINT), D(null)));
    expect(check.evidenceBasis).toBe('declared');
    expect(check.items?.map((item) => [item.id, item.freshness])).toEqual([['docs', 'unbound'], ['unit', 'stale']]);
  });

  it('is not applicable before TEST is declared complete', () => {
    const fixture = { input: evidenceInput({ verification: [U()], workflow: { completedThrough: 'IMPLEMENT', provenance: 'synthetic' } }) };
    expect(triple(fixture)).toEqual(['NOT_APPLICABLE', 'NOT_APPLICABLE', 'NOT_APPLICABLE']);
  });
});
