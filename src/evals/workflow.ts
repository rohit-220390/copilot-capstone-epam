/** Work states only. Approval gates are NOT workflow states (Evals V1 Revision 4). */
export const WORKFLOW_STATE_ORDER = [
  'DISCOVER', 'INGEST', 'CLARIFY', 'ARCHITECTURE', 'DESIGN_REVIEW', 'PLAN',
  'IMPLEMENT', 'TEST', 'CODE_REVIEW', 'VERIFY', 'PR_READY', 'HUMAN_PR_REVIEW', 'COMPLETE',
] as const;

export type WorkflowState = (typeof WORKFLOW_STATE_ORDER)[number];

export type StateGate = 'REQUIREMENTS_APPROVAL' | 'DESIGN_APPROVAL' | 'PLAN_APPROVAL' | 'PR';
export type EventGate = 'IMPLEMENTATION';
export type ApprovalGate = StateGate | EventGate;

/** A state gate sits between two adjacent work states; it is passed once its successor completes. */
export interface StateGateDefinition {
  gate: StateGate;
  trigger: WorkflowState;
  successor: WorkflowState;
}

export const STATE_GATES: readonly StateGateDefinition[] = [
  { gate: 'REQUIREMENTS_APPROVAL', trigger: 'CLARIFY', successor: 'ARCHITECTURE' },
  { gate: 'DESIGN_APPROVAL', trigger: 'DESIGN_REVIEW', successor: 'PLAN' },
  { gate: 'PLAN_APPROVAL', trigger: 'PLAN', successor: 'IMPLEMENT' },
  { gate: 'PR', trigger: 'VERIFY', successor: 'PR_READY' },
];

/** Event gates are triggered by untracked events, so workflow progress never decides their applicability. */
export const EVENT_GATES: readonly EventGate[] = ['IMPLEMENTATION'];

export const APPROVAL_GATES: readonly ApprovalGate[] = [...STATE_GATES.map((definition) => definition.gate), ...EVENT_GATES];

export type GatePhase = 'not-reached' | 'decision-due' | 'passed' | 'unknown';

/** Declared workflow progress: the last work state that completed successfully. */
export interface DeclaredWorkflow {
  completedThrough: WorkflowState;
  provenance: string;
}

export interface ApplicabilityBasis {
  field: 'workflow.completedThrough';
  value: WorkflowState;
  provenance: string;
  declared: true;
  effect: 'not-applicable' | 'missing-artifact-is-fail';
}

export function isWorkflowState(value: unknown): value is WorkflowState {
  return typeof value === 'string' && (WORKFLOW_STATE_ORDER as readonly string[]).includes(value);
}

export function isApprovalGate(value: unknown): value is ApprovalGate {
  return typeof value === 'string' && (APPROVAL_GATES as readonly string[]).includes(value);
}

export function stateOrdinal(state: WorkflowState): number {
  return WORKFLOW_STATE_ORDER.indexOf(state);
}

/** Validates a declared `completedThrough`; approval gate names are rejected, never mapped. */
export function parseCompletedThrough(value: unknown, label: string): WorkflowState {
  if (isWorkflowState(value)) return value;
  if (isApprovalGate(value)) {
    throw new Error(
      `${label} "${value}" is an approval gate, not a workflow state. Declare the last completed work state; approvals are supplied as approval records.`,
    );
  }
  throw new Error(`${label} must be one of: ${WORKFLOW_STATE_ORDER.join(', ')}.`);
}

export function stateGatePhase(definition: StateGateDefinition, workflow: DeclaredWorkflow | null): GatePhase {
  if (!workflow) return 'unknown';
  const completed = stateOrdinal(workflow.completedThrough);
  if (completed < stateOrdinal(definition.trigger)) return 'not-reached';
  if (completed >= stateOrdinal(definition.successor)) return 'passed';
  return 'decision-due';
}

function basis(workflow: DeclaredWorkflow, effect: ApplicabilityBasis['effect']): ApplicabilityBasis {
  return { field: 'workflow.completedThrough', value: workflow.completedThrough, provenance: workflow.provenance, declared: true, effect };
}

/** A rule owned by a state after the declared progress is not applicable; without a declaration every rule applies. */
export function ruleApplicability(
  ownerState: WorkflowState | null,
  workflow: DeclaredWorkflow | null,
): { applicable: true } | { applicable: false; basis: ApplicabilityBasis } {
  if (ownerState === null || workflow === null) return { applicable: true };
  if (stateOrdinal(ownerState) > stateOrdinal(workflow.completedThrough)) {
    return { applicable: false, basis: basis(workflow, 'not-applicable') };
  }
  return { applicable: true };
}

/** A missing artifact is a failure only when its owning state is declared complete; otherwise it is unevaluated. */
export function missingArtifactOutcome(
  ownerState: WorkflowState | null,
  workflow: DeclaredWorkflow | null,
): { status: 'FAIL'; basis: ApplicabilityBasis } | { status: 'NOT_EVALUATED' } {
  if (ownerState !== null && workflow !== null && stateOrdinal(ownerState) <= stateOrdinal(workflow.completedThrough)) {
    return { status: 'FAIL', basis: basis(workflow, 'missing-artifact-is-fail') };
  }
  return { status: 'NOT_EVALUATED' };
}
