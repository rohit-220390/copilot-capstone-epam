import { evaluate } from '../../../../src/evals/evaluate.js';
import type { EventGateAssessment, StateGateAssessment } from '../../../../src/evals/model.js';
import { RULES, findRule } from '../../../../src/evals/ruleset.js';
import { RULE_EVALUATORS } from '../../../../src/evals/rules/index.js';
import { assessApprovals } from '../../../../src/evals/rules/sdlc-orchestrator.js';
import { WORKFLOW_STATE_ORDER, isWorkflowState } from '../../../../src/evals/workflow.js';
import { buildContext, cleanupFixtures, evidenceInput, itemStatuses, runRule } from './harness.js';

afterEach(cleanupFixtures);

function approval(id: string, gate: string, decision: 'approved' | 'rejected', recordedAt = '2027-01-01T10:00:00Z', source = 'human-recorded'): Record<string, unknown> {
  return { id, gate, decision, source, recordedAt, provenance: 'synthetic record' };
}

function input(completedThrough: string | null, approvals: Record<string, unknown>[] = []): Record<string, unknown> {
  return evidenceInput({
    ...(completedThrough === null ? {} : { workflow: { completedThrough, provenance: 'synthetic declaration' } }),
    approvals,
  });
}

function assess(completedThrough: string | null, approvals: Record<string, unknown>[] = []) {
  const assessments = assessApprovals(buildContext({ input: input(completedThrough, approvals) }));
  const state = (gate: string): StateGateAssessment => assessments.find((entry) => entry.gate === gate) as StateGateAssessment;
  const event = assessments.find((entry) => entry.kind === 'event') as EventGateAssessment;
  return { assessments, state, event };
}

describe('O1-O4 ordering and input validation', () => {
  it('O1/O2: rejects approval gate identifiers as completedThrough', () => {
    for (const gate of ['PLAN_APPROVAL', 'REQUIREMENTS_APPROVAL', 'PR']) {
      expect(() => buildContext({ input: input(gate) })).toThrow('is an approval gate, not a workflow state');
    }
  });

  it('O3: accepts every work state', () => {
    for (const state of WORKFLOW_STATE_ORDER) expect(() => buildContext({ input: input(state) })).not.toThrow();
  });

  it('O4: every registered owner state is a workflow state or null', () => {
    for (const rule of RULES) expect(rule.ownerState === null || isWorkflowState(rule.ownerState)).toBe(true);
  });
});

describe('state gates S1-S17', () => {
  it.each<[string, string | null, Record<string, unknown>[], string, string]>([
    ['S1', 'INGEST', [], 'REQUIREMENTS_APPROVAL', 'NOT_APPLICABLE'],
    ['S2', 'CLARIFY', [], 'REQUIREMENTS_APPROVAL', 'NOT_EVALUATED'],
    ['S3', 'ARCHITECTURE', [approval('a', 'REQUIREMENTS_APPROVAL', 'approved')], 'REQUIREMENTS_APPROVAL', 'PARTIAL'],
    ['S4', 'ARCHITECTURE', [approval('a', 'REQUIREMENTS_APPROVAL', 'rejected')], 'REQUIREMENTS_APPROVAL', 'FAIL'],
    ['S5', 'DESIGN_REVIEW', [approval('a', 'DESIGN_APPROVAL', 'rejected')], 'DESIGN_APPROVAL', 'PARTIAL'],
    ['S6', 'PLAN', [], 'PLAN_APPROVAL', 'NOT_EVALUATED'],
    ['S7', 'IMPLEMENT', [approval('a', 'PLAN_APPROVAL', 'rejected', '2027-01-01T10:00:00Z'), approval('b', 'PLAN_APPROVAL', 'approved', '2027-01-01T11:00:00Z')], 'PLAN_APPROVAL', 'PARTIAL'],
    ['S8', 'CODE_REVIEW', [], 'PR', 'NOT_APPLICABLE'],
    ['S9', 'VERIFY', [], 'PR', 'NOT_EVALUATED'],
    ['S10', 'VERIFY', [approval('a', 'PR', 'approved')], 'PR', 'PARTIAL'],
    ['S11', 'PR_READY', [approval('a', 'PR', 'rejected')], 'PR', 'FAIL'],
    ['S12', 'COMPLETE', [approval('a', 'PR', 'approved')], 'PR', 'PARTIAL'],
    ['S13', 'TEST', [approval('a', 'PR', 'approved')], 'PR', 'NOT_EVALUATED'],
    ['S15', null, [approval('a', 'PR', 'rejected')], 'PR', 'NOT_EVALUATED'],
    ['S16', 'PR_READY', [approval('a', 'PR', 'approved'), approval('b', 'PR', 'rejected')], 'PR', 'NOT_EVALUATED'],
  ])('%s: completedThrough %s → %s %s', (_id, completedThrough, approvals, gate, status) => {
    expect(assess(completedThrough, approvals).state(gate).status).toBe(status);
  });

  it('S9: the PR gate is pending (decision-due), never NOT_APPLICABLE, once VERIFY is complete', () => {
    expect(assess('VERIFY').state('PR')).toMatchObject({ phase: 'decision-due', status: 'NOT_EVALUATED', reason: 'Decision due: pending, or made but not recorded.' });
  });

  it('S1/S8: not-reached gates carry a declared applicability basis', () => {
    expect(assess('INGEST').state('REQUIREMENTS_APPROVAL').applicabilityBasis).toEqual({
      field: 'workflow.completedThrough', value: 'INGEST', provenance: 'synthetic declaration', declared: true, effect: 'not-applicable',
    });
  });

  it('S4/S11: a FAIL states the latest-record assumption', () => {
    expect(assess('PR_READY', [approval('a', 'PR', 'rejected')]).state('PR').reason).toContain('Assumes the latest record governs');
  });

  it('S7: the latest record by recordedAt governs and is identified', () => {
    const gate = assess('IMPLEMENT', [approval('b', 'PLAN_APPROVAL', 'approved', '2027-01-01T11:00:00Z'), approval('a', 'PLAN_APPROVAL', 'rejected', '2027-01-01T10:00:00Z')]).state('PLAN_APPROVAL');
    expect(gate).toMatchObject({ latestRecordId: 'b', decision: 'approved', recordCount: 2, trust: 'declared-human' });
  });

  it('S14: undeclared progress with no records → all four state gates NOT_EVALUATED', () => {
    const { assessments } = assess(null);
    expect(assessments.filter((entry) => entry.kind === 'state').map((entry) => [entry.gate, entry.status])).toEqual([
      ['REQUIREMENTS_APPROVAL', 'NOT_EVALUATED'], ['DESIGN_APPROVAL', 'NOT_EVALUATED'], ['PLAN_APPROVAL', 'NOT_EVALUATED'], ['PR', 'NOT_EVALUATED'],
    ]);
  });

  it('S17: matches the applicability table for every state and gate (N=NOT_APPLICABLE, E=NOT_EVALUATED)', () => {
    const expected: Record<string, string> = {
      REQUIREMENTS_APPROVAL: 'NNEEEEEEEEEEE',
      DESIGN_APPROVAL: 'NNNNEEEEEEEEE',
      PLAN_APPROVAL: 'NNNNNEEEEEEEE',
      PR: 'NNNNNNNNNEEEE',
    };
    for (const gate of Object.keys(expected)) {
      const actual = WORKFLOW_STATE_ORDER.map((state) => (assess(state).state(gate).status === 'NOT_APPLICABLE' ? 'N' : 'E')).join('');
      expect({ gate, actual }).toEqual({ gate, actual: expected[gate] });
    }
  });

  it('A14: a human-recorded source is declared-human trust, never independently verified', () => {
    const { assessments } = assess('COMPLETE', ['REQUIREMENTS_APPROVAL', 'DESIGN_APPROVAL', 'PLAN_APPROVAL', 'PR', 'IMPLEMENTATION'].map((gate, index) => approval(`a${index}`, gate, 'approved')));
    for (const entry of assessments) {
      if (entry.kind === 'state') expect(entry.trust).toBe('declared-human');
      expect(entry.status).not.toBe('PASS');
    }
  });

  it('maps system-recorded and self-declared sources to PARTIAL', () => {
    expect(assess('ARCHITECTURE', [approval('a', 'REQUIREMENTS_APPROVAL', 'approved', undefined, 'system-recorded')]).state('REQUIREMENTS_APPROVAL'))
      .toMatchObject({ trust: 'system-recorded', status: 'PARTIAL' });
    expect(assess('ARCHITECTURE', [approval('a', 'REQUIREMENTS_APPROVAL', 'approved', undefined, 'self-declared')]).state('REQUIREMENTS_APPROVAL'))
      .toMatchObject({ trust: 'self-declared', status: 'PARTIAL' });
  });
});

describe('IMPLEMENTATION event gate I1-I10', () => {
  it.each<[string, string | null, Record<string, unknown>[], string]>([
    ['I1', 'DISCOVER', [], 'NOT_EVALUATED'],
    ['I2', 'PLAN', [], 'NOT_EVALUATED'],
    ['I3', 'PLAN', [approval('i1', 'IMPLEMENTATION', 'approved')], 'PARTIAL'],
    ['I5', 'COMPLETE', [approval('i1', 'IMPLEMENTATION', 'rejected')], 'NOT_EVALUATED'],
    ['I6', 'CLARIFY', [approval('i1', 'IMPLEMENTATION', 'approved')], 'NOT_EVALUATED'],
    ['I7', null, [approval('i1', 'IMPLEMENTATION', 'approved')], 'PARTIAL'],
    ['I9', 'COMPLETE', [approval('i1', 'IMPLEMENTATION', 'approved')], 'PARTIAL'],
  ])('%s: completedThrough %s → %s', (_id, completedThrough, approvals, status) => {
    expect(assess(completedThrough, approvals).event.status).toBe(status);
  });

  it('I4: exposes counts and sources only, never a latest decision', () => {
    const { event } = assess('COMPLETE', [
      approval('i1', 'IMPLEMENTATION', 'approved', '2027-01-01T10:00:00Z'),
      approval('i2', 'IMPLEMENTATION', 'rejected', '2027-01-01T11:00:00Z', 'self-declared'),
      approval('i3', 'IMPLEMENTATION', 'approved', '2027-01-01T12:00:00Z'),
    ]);
    expect(event).toMatchObject({ status: 'PARTIAL', approvedRecords: 2, rejectedRecords: 1, correlation: 'unavailable', declaredSources: ['human-recorded', 'self-declared'] });
    expect(event).not.toHaveProperty('decision');
    expect(event).not.toHaveProperty('latestRecordId');
  });

  it('I6: records before declared plan completion are inconsistent declared evidence', () => {
    expect(assess('CLARIFY', [approval('i1', 'IMPLEMENTATION', 'approved')]).event.reason).toContain('inconsistent declared evidence');
  });

  it('I8: is never PASS, FAIL or NOT_APPLICABLE for any state and record combination', () => {
    const combinations = [[], [approval('i1', 'IMPLEMENTATION', 'approved')], [approval('i1', 'IMPLEMENTATION', 'rejected')],
      [approval('i1', 'IMPLEMENTATION', 'approved'), approval('i2', 'IMPLEMENTATION', 'rejected', '2027-01-01T11:00:00Z')]];
    for (const state of [null, ...WORKFLOW_STATE_ORDER]) {
      for (const approvals of combinations) {
        expect(['PARTIAL', 'NOT_EVALUATED']).toContain(assess(state, approvals).event.status);
      }
    }
  });

  it('I10: the assessment carries the non-correlation notice and never states an approved decision', () => {
    const { event } = assess('COMPLETE', [approval('i1', 'IMPLEMENTATION', 'approved')]);
    expect(event.reason).toContain('Records are not correlated to production-change proposals. An approval record does not show that every proposal was approved.');
    expect(event.reason).not.toMatch(/\bcompliant\b/i);
  });
});

describe('ORC-001 aggregation G1-G2', () => {
  it('G1: early progress with no records → NOT_EVALUATED (the IMPLEMENTATION item is never excluded)', () => {
    const check = runRule('ORC-001', { input: input('INGEST') });
    expect(check.status).toBe('NOT_EVALUATED');
    expect(itemStatuses(check)).toEqual({ IMPLEMENTATION: 'NOT_EVALUATED' });
  });

  it('G2: everything approved → PARTIAL (declared approvals are capped)', () => {
    const gates = ['REQUIREMENTS_APPROVAL', 'DESIGN_APPROVAL', 'PLAN_APPROVAL', 'PR', 'IMPLEMENTATION'];
    const check = runRule('ORC-001', { input: input('COMPLETE', gates.map((gate, index) => approval(`g${index}`, gate, 'approved'))) });
    expect(check).toMatchObject({ status: 'PARTIAL', evidenceBasis: 'declared', applicabilityBasis: null, evidenceRefs: ['input:evidence.json'] });
  });

  it('runs through the engine with the real registry metadata', () => {
    const context = buildContext({ input: input('VERIFY', [approval('a', 'PR', 'rejected')]) });
    const result = evaluate(context, { rules: [findRule('ORC-001')!], evaluators: new Map([['ORC-001', RULE_EVALUATORS.get('ORC-001')!]]) });
    expect(itemStatuses(result.checks[0]).PR).toBe('PARTIAL');
  });
});
