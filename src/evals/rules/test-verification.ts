import type { EvaluationContext, RuleEvaluation, RuleEvaluator } from '../evaluate.js';
import { freshnessOf } from '../evidence/freshness.js';
import type { VerificationRecord } from '../evidence/input.js';
import type { CheckItem, VerificationKind } from '../model.js';
import { evidenceInputIds, fromItems, notEvaluated } from './support.js';

function records(context: EvaluationContext): VerificationRecord[] | RuleEvaluation {
  const refs = evidenceInputIds(context);
  const verification = context.input?.verification;
  if (verification === undefined) return notEvaluated(context, 'No verification evidence was supplied.', refs);
  if (verification.length === 0) return notEvaluated(context, 'The supplied verification evidence is empty.', refs);
  return verification;
}

/** TST-001: outcomes of verification records bound to the current state only; stale evidence never fails. */
const tst001: RuleEvaluator = (context) => {
  const verification = records(context);
  if (!Array.isArray(verification)) return verification;
  const items: CheckItem[] = verification.map((record) => {
    const freshness = freshnessOf(record, context);
    if (freshness !== 'current') return { id: record.id, status: 'NOT_EVALUATED', reason: `Not bound to the current state (${freshness}).`, freshness };
    return record.outcome === 'fail'
      ? { id: record.id, status: 'FAIL', reason: `Declared failed${record.failed !== null ? ` (${record.failed} failed)` : ''}.`, freshness }
      : { id: record.id, status: 'PASS', reason: 'Declared passed.', freshness };
  });
  return fromItems(context, 'Current verification outcomes', evidenceInputIds(context), items);
};

/** TST-002: presence of each mandatory category, independent of freshness and outcome. Absence is not proof of omission. */
const tst002: RuleEvaluator = (context, rule) => {
  const verification = records(context);
  if (!Array.isArray(verification)) return verification;
  const items: CheckItem[] = (rule.parameters.mandatoryKinds as VerificationKind[]).map((kind) => {
    const count = verification.filter((record) => record.kind === kind).length;
    return count > 0
      ? { id: kind, status: 'PASS', reason: `${count} record(s) present.` }
      : { id: kind, status: 'NOT_EVALUATED', reason: 'No record of this mandatory category was supplied.' };
  });
  return fromItems(context, 'Mandatory verification categories', evidenceInputIds(context), items);
};

/** TST-003: freshness and fingerprint binding only; a mismatch proves staleness, not failure. */
const tst003: RuleEvaluator = (context) => {
  const verification = records(context);
  if (!Array.isArray(verification)) return verification;
  const items: CheckItem[] = verification.map((record) => {
    const freshness = freshnessOf(record, context);
    return freshness === 'current'
      ? { id: record.id, status: 'PASS', reason: 'Fingerprint matches the current state.', freshness }
      : { id: record.id, status: 'NOT_EVALUATED', reason: `Evidence is ${freshness}.`, freshness };
  });
  return fromItems(context, 'Verification evidence freshness', evidenceInputIds(context), items);
};

export const testVerificationEvaluators: Readonly<Record<string, RuleEvaluator>> = {
  'TST-001': tst001,
  'TST-002': tst002,
  'TST-003': tst003,
};
