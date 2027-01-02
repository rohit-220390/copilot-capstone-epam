import {
  APPROVAL_GATES,
  EVENT_GATES,
  STATE_GATES,
  WORKFLOW_STATE_ORDER,
  isWorkflowState,
  missingArtifactOutcome,
  parseCompletedThrough,
  ruleApplicability,
  stateGatePhase,
  stateOrdinal,
  type DeclaredWorkflow,
  type StateGate,
  type WorkflowState,
} from '../../../src/evals/workflow.js';

const declared = (completedThrough: WorkflowState): DeclaredWorkflow => ({ completedThrough, provenance: 'synthetic' });

describe('workflow state model', () => {
  it('contains exactly the 13 work states in order and no approval gates', () => {
    expect(WORKFLOW_STATE_ORDER).toEqual([
      'DISCOVER', 'INGEST', 'CLARIFY', 'ARCHITECTURE', 'DESIGN_REVIEW', 'PLAN',
      'IMPLEMENT', 'TEST', 'CODE_REVIEW', 'VERIFY', 'PR_READY', 'HUMAN_PR_REVIEW', 'COMPLETE',
    ]);
    for (const gate of APPROVAL_GATES) expect(isWorkflowState(gate)).toBe(false);
    WORKFLOW_STATE_ORDER.forEach((state, index) => expect(stateOrdinal(state)).toBe(index));
  });

  it('separates state gates from the IMPLEMENTATION event gate', () => {
    expect(STATE_GATES.map((definition) => definition.gate)).toEqual(['REQUIREMENTS_APPROVAL', 'DESIGN_APPROVAL', 'PLAN_APPROVAL', 'PR']);
    expect(EVENT_GATES).toEqual(['IMPLEMENTATION']);
    for (const definition of STATE_GATES) {
      expect(stateOrdinal(definition.successor)).toBe(stateOrdinal(definition.trigger) + 1);
    }
  });
});

describe('parseCompletedThrough', () => {
  it('accepts every work state', () => {
    for (const state of WORKFLOW_STATE_ORDER) expect(parseCompletedThrough(state, 'completedThrough')).toBe(state);
  });

  it('rejects approval gate identifiers with guidance instead of mapping them', () => {
    for (const gate of ['PLAN_APPROVAL', 'REQUIREMENTS_APPROVAL', 'DESIGN_APPROVAL', 'PR', 'IMPLEMENTATION']) {
      expect(() => parseCompletedThrough(gate, 'workflow.completedThrough')).toThrow('is an approval gate, not a workflow state');
    }
  });

  it('rejects unknown values', () => {
    expect(() => parseCompletedThrough('DONE', 'workflow.completedThrough')).toThrow('must be one of: DISCOVER');
  });
});

describe('stateGatePhase', () => {
  // N = not-reached, D = decision-due, P = passed; one character per state in WORKFLOW_STATE_ORDER.
  const expected: Record<StateGate, string> = {
    REQUIREMENTS_APPROVAL: 'NNDPPPPPPPPPP',
    DESIGN_APPROVAL: 'NNNNDPPPPPPPP',
    PLAN_APPROVAL: 'NNNNNDPPPPPPP',
    PR: 'NNNNNNNNNDPPP',
  };
  const code = { 'not-reached': 'N', 'decision-due': 'D', passed: 'P', unknown: 'U' } as const;

  it('matches the Revision 4 applicability table for every gate and state', () => {
    for (const definition of STATE_GATES) {
      const actual = WORKFLOW_STATE_ORDER.map((state) => code[stateGatePhase(definition, declared(state))]).join('');
      expect({ gate: definition.gate, phases: actual }).toEqual({ gate: definition.gate, phases: expected[definition.gate] });
    }
  });

  it('keeps the PR gate decision-due (never not-reached) once VERIFY is complete', () => {
    const pr = STATE_GATES.find((definition) => definition.gate === 'PR')!;
    expect(stateGatePhase(pr, declared('VERIFY'))).toBe('decision-due');
    expect(stateGatePhase(pr, declared('CODE_REVIEW'))).toBe('not-reached');
  });

  it('is unknown when workflow progress is not declared', () => {
    for (const definition of STATE_GATES) expect(stateGatePhase(definition, null)).toBe('unknown');
  });
});

describe('rule applicability', () => {
  it('makes a rule not applicable only when its owner state is after the declared progress, with a declared basis', () => {
    expect(ruleApplicability('PR_READY', declared('VERIFY'))).toEqual({
      applicable: false,
      basis: { field: 'workflow.completedThrough', value: 'VERIFY', provenance: 'synthetic', declared: true, effect: 'not-applicable' },
    });
    expect(ruleApplicability('VERIFY', declared('VERIFY'))).toEqual({ applicable: true });
  });

  it('keeps every rule applicable without a declaration or without an owner state', () => {
    expect(ruleApplicability('PR_READY', null)).toEqual({ applicable: true });
    expect(ruleApplicability(null, declared('DISCOVER'))).toEqual({ applicable: true });
  });

  it('treats a missing artifact as FAIL only when its owning state is declared complete', () => {
    expect(missingArtifactOutcome('PLAN', declared('PLAN'))).toEqual({
      status: 'FAIL',
      basis: { field: 'workflow.completedThrough', value: 'PLAN', provenance: 'synthetic', declared: true, effect: 'missing-artifact-is-fail' },
    });
    expect(missingArtifactOutcome('PLAN', declared('DESIGN_REVIEW'))).toEqual({ status: 'NOT_EVALUATED' });
    expect(missingArtifactOutcome('PLAN', null)).toEqual({ status: 'NOT_EVALUATED' });
    expect(missingArtifactOutcome(null, declared('COMPLETE'))).toEqual({ status: 'NOT_EVALUATED' });
  });
});
