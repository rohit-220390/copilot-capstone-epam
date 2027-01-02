import { evaluateEvidence } from '../../../src/tokenomics/evaluation.js';

describe('explicit quality evidence evaluation', () => {
  it('retains explicit outcomes and separately sourced agent links without inventing missing evidence', () => {
    const result = evaluateEvidence({
      executionId: 'run-1',
      requirements: [{ id: 'REQ-1', outcome: 'pass', provenance: 'requirements review' }],
      tests: [{ id: 'unit', outcome: 'pass', provenance: 'test output', exitCode: 0, passed: 4, failed: 0 }],
      acceptance: [{ id: 'AC-1', outcome: 'fail', provenance: 'acceptance review' }],
      agents: [{ id: 'review', outcome: 'unavailable', provenance: 'review record', agentId: 'agent-1', agentProvenance: 'agent log' }],
    });
    expect(result.categories.requirements.items[0]).toMatchObject({ outcome: 'pass', provenance: 'requirements review' });
    expect(result.categories.acceptance.items[0].outcome).toBe('fail');
    expect(result.categories.agents.items[0]).toMatchObject({ outcome: 'unavailable', agentId: 'agent-1', agentProvenance: 'agent log' });
    expect(evaluateEvidence({ executionId: 'run-2' }).categories.tests).toMatchObject({ status: 'unavailable', evidenceStatus: 'not-supplied', outcome: 'unavailable', items: [] });
    expect(evaluateEvidence({ executionId: `run:${'x'.repeat(90)}` }).executionId).toHaveLength(94);
  });

  it.each(['requirements', 'tests', 'acceptance', 'agents'] as const)('evaluates supplied %s assertions without assuming coverage', (category) => {
    const item = (id: string, outcome: 'pass' | 'fail' | 'unavailable') => ({
      id, outcome, provenance: 'synthetic evidence',
      ...(category === 'agents' ? { agentId: 'agent-1', agentProvenance: 'synthetic agent log' } : {}),
    });
    const evaluate = (items: ReturnType<typeof item>[]) => evaluateEvidence({ executionId: 'run', [category]: items }).categories[category];
    expect(evaluate([item('one', 'pass')])).toMatchObject({ outcome: 'passed', evidenceStatus: 'evaluated', assertionCounts: { pass: 1, fail: 0, unavailable: 0 } });
    expect(evaluate([item('one', 'pass'), item('two', 'unavailable')])).toMatchObject({
      outcome: 'partial', evidenceStatus: 'incomplete', assertionCounts: { pass: 1, fail: 0, unavailable: 1 },
    });
    expect(evaluate([item('one', 'unavailable')])).toMatchObject({ outcome: 'unavailable', evidenceStatus: 'incomplete' });
    expect(evaluate([item('one', 'fail'), item('two', 'unavailable')])).toMatchObject({
      outcome: 'failed', evidenceStatus: 'incomplete', failureEvidenceCount: 1, assertionCounts: { pass: 0, fail: 1, unavailable: 1 },
    });
  });

  it('distinguishes omitted and empty evidence and summarizes mixed outcomes with failure precedence', () => {
    const empty = evaluateEvidence({ executionId: 'run', tests: [] });
    expect(empty.categories.requirements).toMatchObject({ outcome: 'unavailable', evidenceStatus: 'not-supplied', reason: 'No evidence was supplied for this category.' });
    expect(empty.categories.tests).toMatchObject({ outcome: 'unavailable', evidenceStatus: 'empty', reason: 'The supplied evidence array is empty.' });
    expect(empty.summary).toMatchObject({ outcome: 'unavailable', hasUnavailableEvidence: true, coverage: 'unknown', categoryCounts: { unavailable: 4 } });

    const mixed = evaluateEvidence({
      executionId: 'run',
      requirements: [{ id: 'one', outcome: 'pass', provenance: 'review' }],
      tests: [
        { id: 'run', outcome: 'unavailable', provenance: 'partial output', failed: 2 },
        { id: 'another', outcome: 'unavailable', provenance: 'pending output' },
      ],
      acceptance: [{ id: 'one', outcome: 'pass', provenance: 'review' }, { id: 'two', outcome: 'unavailable', provenance: 'pending' }],
      agents: [],
    });
    expect(mixed.categories.tests).toMatchObject({ outcome: 'failed', evidenceStatus: 'incomplete', failureEvidenceCount: 1, assertionCounts: { pass: 0, fail: 0, unavailable: 2 } });
    expect(mixed.categories.tests.reason).toContain('2 supplied assertion(s) have unavailable outcomes');
    expect(mixed.categories.tests.items[0]).toMatchObject({ outcome: 'unavailable', failed: 2, provenance: 'partial output' });
    expect(mixed.summary).toMatchObject({ outcome: 'failed', hasUnavailableEvidence: true, coverage: 'unknown', categoryCounts: { passed: 1, failed: 1, partial: 1, unavailable: 1 }, assertionCounts: { pass: 2, fail: 0, unavailable: 3 } });
  });

  it('summarizes partial evidence and scopes a pass to supplied assertions', () => {
    const item = { id: 'one', outcome: 'pass', provenance: 'synthetic review' };
    const partial = evaluateEvidence({ executionId: 'run', requirements: [item] });
    expect(partial.summary).toMatchObject({ outcome: 'partial', hasUnavailableEvidence: true, coverage: 'unknown' });
    const complete = evaluateEvidence({ executionId: 'run', requirements: [item], tests: [item], acceptance: [item], agents: [{ ...item, agentId: 'agent-1', agentProvenance: 'agent log' }] });
    expect(complete.summary).toMatchObject({ outcome: 'passed', hasUnavailableEvidence: false, coverage: 'unknown', categoryCounts: { passed: 4 } });
    expect(complete.summary.reason).toContain('supplied assertions');
    expect(evaluateEvidence({ executionId: 'run', tests: [{ id: 'run', outcome: 'unavailable', provenance: 'execution failed', exitCode: 1 }] }).categories.tests.outcome).toBe('unavailable');
  });

  it('rejects contradictory tests, unsourced attribution, duplicates and invalid outcomes', () => {
    expect(() => evaluateEvidence({ executionId: 'run', tests: [{ id: 'test', outcome: 'pass', provenance: 'output', failed: 1 }] })).toThrow(/contradicts/);
    expect(() => evaluateEvidence({ executionId: 'run', agents: [{ id: 'review', outcome: 'pass', provenance: 'review', agentId: 'a' }] })).toThrow(/agentProvenance/);
    expect(() => evaluateEvidence({ executionId: 'run', acceptance: [
      { id: 'AC', outcome: 'pass', provenance: 'one' },
      { id: 'AC', outcome: 'fail', provenance: 'two' },
    ] })).toThrow(/duplicate/);
    expect(() => evaluateEvidence({ executionId: 'run', requirements: [{ id: 'REQ', outcome: 'unknown', provenance: 'review' }] })).toThrow(/outcome/);
    expect(() => evaluateEvidence({ executionId: 'run', tests: [{ id: 'test', outcome: 'pass', provenance: 'example@example.invalid' }] })).toThrow(/sensitive/);
    for (const evidence of [null, [], {}, { executionId: 'run', tests: null }, { executionId: 'run', tests: {} }, { executionId: 'run', tests: [null] }]) {
      expect(() => evaluateEvidence(evidence)).toThrow();
    }
  });
});
