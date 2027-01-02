import type { EvaluationContext, RuleEvaluation } from '../evaluate.js';
import type { CheckItem, EvalStatus, RuleMetadata } from '../model.js';
import { aggregateItems } from '../status.js';
import { findRequirementMarker, inspectRequirement, type RequirementInspection } from '../evidence/parsers.js';
import type { ReferenceResolution } from '../evidence/references.js';
import { missingArtifactOutcome } from '../workflow.js';

export const ARTIFACTS = {
  requirements: 'orchestrator:docs/requirements.md',
  architecture: 'orchestrator:docs/architecture.md',
  designReview: 'orchestrator:docs/design-review.md',
  implPlan: 'orchestrator:docs/impl-plan.md',
  documentationMap: 'orchestrator:docs/documentation-map.md',
  testTraceability: 'orchestrator:docs/test-traceability.md',
  changelog: 'orchestrator:docs/changelog.md',
} as const;

export function outcome(
  context: EvaluationContext,
  status: EvalStatus,
  reason: string,
  evidenceRefs: readonly string[] = [],
  items?: CheckItem[],
): RuleEvaluation {
  return {
    status,
    reason,
    evidenceRefs: evidenceRefs.filter((ref) => context.evidence.entry(ref) !== undefined),
    requirementIds: [context.requirement.sourceId],
    ...(items === undefined ? {} : { items }),
  };
}

export function notEvaluated(context: EvaluationContext, reason: string, evidenceRefs: readonly string[] = []): RuleEvaluation {
  return outcome(context, 'NOT_EVALUATED', reason, evidenceRefs);
}

/** Status is always derived from the items, so a rule cannot report a better result than its assertions. */
export function fromItems(context: EvaluationContext, summary: string, evidenceRefs: readonly string[], items: CheckItem[]): RuleEvaluation {
  if (items.length === 0) return notEvaluated(context, `${summary}: nothing to evaluate.`, evidenceRefs);
  const count = (status: CheckItem['status']): number => items.filter((item) => item.status === status).length;
  const reason = `${summary}: ${count('PASS')} passed, ${count('FAIL')} failed, ${count('PARTIAL')} partial, ${count('NOT_EVALUATED')} not evaluated.`;
  return outcome(context, aggregateItems(items), reason, evidenceRefs, items);
}

export type Loaded = { ok: true; text: string; refs: string[] } | { ok: false; outcome: RuleEvaluation };

/**
 * Loads an artifact owned by the rule's workflow state. A missing artifact fails only when its owning
 * state is declared complete; any other unreadable state is not evaluated.
 */
export function loadOwnedArtifact(context: EvaluationContext, rule: RuleMetadata, id: string): Loaded {
  const entry = context.evidence.entry(id);
  const path = id.replace(/^[a-z]+:/, '');
  if (entry?.status === 'present') return { ok: true, text: context.evidence.text(id) ?? '', refs: [id] };
  if (entry === undefined || entry.status === 'missing') {
    const missing = missingArtifactOutcome(rule.ownerState, context.workflow);
    if (missing.status === 'FAIL') {
      return {
        ok: false,
        outcome: { ...outcome(context, 'FAIL', `${path} is missing although ${String(rule.ownerState)} is declared complete.`, [id]), applicabilityBasis: missing.basis },
      };
    }
    return { ok: false, outcome: notEvaluated(context, `${path} is missing.`, [id]) };
  }
  return { ok: false, outcome: notEvaluated(context, `${path} could not be evaluated (${entry.status}).`, [id]) };
}

/** Loads an artifact produced by another state: absence means the evidence is unavailable, never a failure here. */
export function loadInputArtifact(context: EvaluationContext, id: string): Loaded {
  const entry = context.evidence.entry(id);
  const path = id.replace(/^[a-z]+:/, '');
  if (entry?.status === 'present') return { ok: true, text: context.evidence.text(id) ?? '', refs: [id] };
  return { ok: false, outcome: notEvaluated(context, `${path} is unavailable (${entry?.status ?? 'missing'}).`, [id]) };
}

export type RequirementState =
  | { kind: 'unavailable'; reason: string }
  | { kind: 'absent' | 'duplicate' | 'unparseable' }
  | { kind: 'parsed'; inspection: RequirementInspection };

/** The requirement marker for the evaluated requirement, parsed from the collected requirements artifact. */
export function loadRequirement(context: EvaluationContext): RequirementState {
  const entry = context.evidence.entry(ARTIFACTS.requirements);
  if (entry?.status !== 'present') return { kind: 'unavailable', reason: `docs/requirements.md is unavailable (${entry?.status ?? 'missing'}).` };
  const marker = findRequirementMarker(context.evidence.text(ARTIFACTS.requirements) ?? '', 'jira', context.requirement.sourceId);
  if (marker.state !== 'present') return { kind: marker.state };
  return { kind: 'parsed', inspection: inspectRequirement(marker.value, 'jira', context.requirement.sourceId) };
}

export function requirementUnavailableReason(state: Exclude<RequirementState, { kind: 'parsed' }>): string {
  return state.kind === 'unavailable' ? state.reason : `The requirement marker is ${state.kind === 'absent' ? 'absent' : state.kind}.`;
}

const UNRESOLVED_REASON: Record<Extract<ReferenceResolution, { kind: 'unresolved' }>['reason'], string> = {
  'no-product-root': 'points outside the orchestrator root and no product root was supplied',
  'outside-supplied-roots': 'points outside every supplied root',
  'absolute-path': 'is an absolute path, which is not evaluated',
  'not-a-file-path': 'does not name a file',
};

/** Existence of a referenced file: present → PASS, missing everywhere → FAIL, otherwise not evaluated. */
export function referenceItem(context: EvaluationContext, id: string, sourceId: string, target: string): { item: CheckItem; refs: string[] } {
  const resolution = context.references.resolve(sourceId, target);
  if (resolution === undefined) return { item: { id, status: 'NOT_EVALUATED', reason: 'Reference was not resolved before evaluation.' }, refs: [] };
  if (resolution.kind === 'unresolved') {
    return { item: { id, status: 'NOT_EVALUATED', reason: `Reference ${UNRESOLVED_REASON[resolution.reason]}.` }, refs: [] };
  }
  const entries = resolution.entryIds.map((entryId) => context.evidence.entry(entryId)).filter((entry) => entry !== undefined);
  const present = entries.find((entry) => entry.status === 'present');
  if (present) return { item: { id, status: 'PASS', reason: `Exists (${present.id}).` }, refs: [present.id] };
  const refs = entries.map((entry) => entry.id);
  if (entries.length === resolution.entryIds.length && entries.every((entry) => entry.status === 'missing')) {
    return { item: { id, status: 'FAIL', reason: `Missing (${refs.join(', ')}).` }, refs };
  }
  return { item: { id, status: 'NOT_EVALUATED', reason: `Could not be checked (${entries.map((entry) => `${entry.id}: ${entry.status}`).join(', ')}).` }, refs };
}

export function evidenceInputIds(context: EvaluationContext): string[] {
  return context.evidence.entries.filter((entry) => entry.kind === 'evidence-input').map((entry) => entry.id);
}

/** Item IDs must be unique; later duplicates get an occurrence suffix. */
export function uniqueItemId(seen: Map<string, number>, id: string): string {
  const count = (seen.get(id) ?? 0) + 1;
  seen.set(id, count);
  return count === 1 ? id : `${id}#${count}`;
}
