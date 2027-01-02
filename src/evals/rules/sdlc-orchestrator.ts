import type { EvaluationContext, RuleEvaluator } from '../evaluate.js';
import type { ApprovalRecord } from '../evidence/input.js';
import type {
  ApprovalAssessment,
  ApprovalSourceDeclaration,
  ApprovalTrust,
  CheckItem,
  EvalStatus,
  EventGateAssessment,
  RuleMetadata,
  StateGateAssessment,
} from '../model.js';
import { findRule } from '../ruleset.js';
import { parseZonedTimestamp } from '../util/timestamp.js';
import {
  stateGatePhase,
  stateOrdinal,
  type ApplicabilityBasis,
  type DeclaredWorkflow,
  type EventGate,
  type StateGateDefinition,
} from '../workflow.js';
import { evidenceInputIds, fromItems } from './support.js';

type TrustStatus = Record<ApprovalTrust, EvalStatus>;

/** Evals derives trust; a supplied source declaration is never treated as authenticated (C4). */
function trustOf(source: ApprovalSourceDeclaration): ApprovalTrust {
  return source === 'human-recorded' ? 'declared-human' : source;
}

function latest(records: readonly ApprovalRecord[]): ApprovalRecord | 'ambiguous' {
  const times = records.map((record) => parseZonedTimestamp(record.recordedAt, 'recordedAt'));
  const max = Math.max(...times);
  const winners = records.filter((_, index) => times[index] === max);
  return winners.length === 1 ? winners[0] : 'ambiguous';
}

function notApplicableBasis(workflow: DeclaredWorkflow): ApplicabilityBasis {
  return { field: 'workflow.completedThrough', value: workflow.completedThrough, provenance: workflow.provenance, declared: true, effect: 'not-applicable' };
}

/** Revision 4 state-gate lifecycle: not-reached / decision-due / passed / unknown, with the latest record governing. */
function assessStateGate(
  definition: StateGateDefinition,
  all: readonly ApprovalRecord[],
  workflow: DeclaredWorkflow | null,
  trustStatus: TrustStatus,
): StateGateAssessment {
  const phase = stateGatePhase(definition, workflow);
  const records = all.filter((record) => record.gate === definition.gate);
  const base: StateGateAssessment = {
    kind: 'state', gate: definition.gate, trigger: definition.trigger, successor: definition.successor, phase,
    latestRecordId: null, recordCount: records.length, decision: null, declaredSource: null, trust: null,
    status: 'NOT_EVALUATED', reason: '', applicabilityBasis: null,
  };
  if (phase === 'not-reached') {
    return records.length === 0
      ? { ...base, status: 'NOT_APPLICABLE', reason: 'Trigger state not declared complete.', applicabilityBasis: notApplicableBasis(workflow!) }
      : { ...base, reason: 'Record precedes its declared trigger state: inconsistent declared evidence.' };
  }
  if (records.length === 0) {
    const reason = phase === 'decision-due' ? 'Decision due: pending, or made but not recorded.'
      : phase === 'passed' ? 'No approval record.' : 'Workflow progress not declared; no approval record.';
    return { ...base, reason };
  }
  const record = latest(records);
  if (record === 'ambiguous') return { ...base, reason: 'Ambiguous latest decision: records share the latest recordedAt.' };
  const trust = trustOf(record.source);
  const assessed = { ...base, latestRecordId: record.id, decision: record.decision, declaredSource: record.source, trust };
  const declared = `declared source ${record.source}; not authenticated`;
  if (record.decision === 'approved') return { ...assessed, status: trustStatus[trust], reason: `Approved (${declared}).` };
  if (phase === 'decision-due') return { ...assessed, status: trustStatus[trust], reason: `Rejected; successor not declared complete (${declared}).` };
  if (phase === 'passed') {
    return {
      ...assessed,
      status: 'FAIL',
      reason: 'Latest decision rejected but the successor state is declared complete. Assumes the latest record governs the current progression.',
    };
  }
  return { ...assessed, reason: 'Rejected, and workflow progress is not declared.' };
}

const NON_CORRELATION =
  'Records are not correlated to production-change proposals. An approval record does not show that every proposal was approved.';

/** The IMPLEMENTATION event gate: counts only, never a latest decision; never PASS, FAIL or NOT_APPLICABLE in V1. */
function assessEventGate(gate: EventGate, all: readonly ApprovalRecord[], workflow: DeclaredWorkflow | null): EventGateAssessment {
  const records = all.filter((record) => record.gate === gate);
  const approvedRecords = records.filter((record) => record.decision === 'approved').length;
  const base: EventGateAssessment = {
    kind: 'event', gate, correlation: 'unavailable', approvedRecords, rejectedRecords: records.length - approvedRecords,
    declaredSources: [...new Set(records.map((record) => record.source))].sort(), status: 'NOT_EVALUATED', reason: '',
  };
  if (workflow !== null && records.length > 0 && stateOrdinal(workflow.completedThrough) < stateOrdinal('PLAN')) {
    return { ...base, reason: 'Record precedes declared plan completion: inconsistent declared evidence.' };
  }
  if (approvedRecords > 0) {
    return { ...base, status: 'PARTIAL', reason: `${approvedRecords} approval and ${base.rejectedRecords} rejection record(s). ${NON_CORRELATION} Triggering is not instrumented.` };
  }
  return { ...base, reason: `Whether production changes were proposed, and whether each proposal was approved, is not observable in V1. ${NON_CORRELATION}` };
}

/** Approval assessments for every state gate and event gate (used by ORC-001 and by result assembly). */
export function assessApprovals(context: EvaluationContext, rule: RuleMetadata = findRule('ORC-001')!): ApprovalAssessment[] {
  const records = context.input?.approvals ?? [];
  const trustStatus = rule.parameters.trustStatus as TrustStatus;
  return [
    ...(rule.parameters.stateGates as StateGateDefinition[]).map((definition) => assessStateGate(definition, records, context.workflow, trustStatus)),
    ...(rule.parameters.eventGates as EventGate[]).map((gate) => assessEventGate(gate, records, context.workflow)),
  ];
}

/** ORC-001: one item per applicable gate; gates not yet reached are excluded as NOT_APPLICABLE. */
const orc001: RuleEvaluator = (context, rule) => {
  const items: CheckItem[] = assessApprovals(context, rule)
    .filter((assessment) => assessment.status !== 'NOT_APPLICABLE')
    .map((assessment) => ({ id: assessment.gate, status: assessment.status as CheckItem['status'], reason: assessment.reason }));
  return fromItems(context, 'Human approval gates', evidenceInputIds(context), items);
};

export const orchestratorEvaluators: Readonly<Record<string, RuleEvaluator>> = {
  'ORC-001': orc001,
};
