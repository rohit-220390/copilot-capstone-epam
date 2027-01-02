import { cleanupFixtures, evidenceInput, itemStatuses, runRule } from './harness.js';

afterEach(cleanupFixtures);

const AREAS = ['correctness', 'security', 'error-handling', 'test-coverage', 'code-clarity', 'dry', 'dependency-safety'];

function review(verdict: string, statuses: Record<string, string> = {}, areas = AREAS): { input: Record<string, unknown> } {
  return {
    input: evidenceInput({
      codeReview: { verdict, provenance: 'synthetic review', areas: areas.map((area) => ({ area, status: statuses[area] ?? 'Pass' })) },
    }),
  };
}

describe('CRV-001 verdict and all seven areas', () => {
  it('passes a complete review', () => {
    expect(runRule('CRV-001', review('Approve'))).toMatchObject({ status: 'PASS', evidenceBasis: 'declared' });
  });

  it('reports absent areas as not evaluated rather than failed', () => {
    const check = runRule('CRV-001', review('Approve', {}, AREAS.slice(0, 5)));
    expect(check.status).toBe('PARTIAL');
    expect(itemStatuses(check)).toMatchObject({ dry: 'NOT_EVALUATED', 'dependency-safety': 'NOT_EVALUATED', correctness: 'PASS' });
  });

  it('is not evaluated without review evidence', () => {
    expect(runRule('CRV-001', { input: evidenceInput() }).status).toBe('NOT_EVALUATED');
  });
});

describe('CRV-002 failed area requires Block', () => {
  it('passes when no area failed or a failed area produced Block', () => {
    expect(runRule('CRV-002', review('Request Changes', { dry: 'Concern' })).status).toBe('PASS');
    expect(runRule('CRV-002', review('Block', { security: 'Fail' })).status).toBe('PASS');
  });

  it('fails a failed area with an Approve or Request Changes verdict', () => {
    expect(runRule('CRV-002', review('Approve', { security: 'Fail' })).reason).toContain('verdict is Approve, not Block');
    expect(runRule('CRV-002', review('Request Changes', { dry: 'Fail' })).status).toBe('FAIL');
  });

  it('is not evaluated without review evidence and not applicable before CODE_REVIEW', () => {
    expect(runRule('CRV-002', {}).status).toBe('NOT_EVALUATED');
    const early = { input: evidenceInput({ workflow: { completedThrough: 'TEST', provenance: 'synthetic' } }) };
    expect(runRule('CRV-002', early).status).toBe('NOT_APPLICABLE');
  });
});
