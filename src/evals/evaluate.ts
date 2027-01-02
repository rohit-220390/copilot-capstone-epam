import {
  EVAL_STATUSES,
  type CheckItem,
  type CheckResult,
  type Freshness,
  type ManifestEntry,
  type RuleMetadata,
  type RuleOutcome,
  type SubjectRoot,
  type UnsupportedCapability,
} from './model.js';
import { RULES, UNSUPPORTED_CAPABILITIES } from './ruleset.js';
import { aggregateItems, summarizeChecks, type ResultSummaries } from './status.js';
import { isJiraKey, parseEvidenceInputText, reconcileRunIdentity, type EvalEvidenceInput } from './evidence/input.js';
import type { EvidenceCollection } from './evidence/manifest.js';
import { ReferenceIndex } from './evidence/references.js';
import { compareNatural, sortedUnique } from './util/order.js';
import { sanitizeForPersistence } from './util/sanitize.js';
import { ruleApplicability, type ApplicabilityBasis, type DeclaredWorkflow } from './workflow.js';

/** Everything a rule may read. Rules read evidence only through the collection, never from disk. */
export interface EvaluationContext {
  readonly requirement: { source: 'jira'; sourceId: string };
  readonly executionId: { value: string; provenance: 'cli' | 'evidence-input' } | null;
  readonly evidence: EvidenceCollection;
  readonly input: EvalEvidenceInput | null;
  readonly workflow: DeclaredWorkflow | null;
  readonly subject: readonly SubjectRoot[];
  readonly productRootSupplied: boolean;
  /** Resolutions of file references written in artifacts, planned before evaluation. */
  readonly references: ReferenceIndex;
}

/** A rule outcome may carry the declared applicability basis it relied on (NOT_APPLICABLE or missing-artifact FAIL). */
export interface RuleEvaluation extends RuleOutcome {
  applicabilityBasis?: ApplicabilityBasis | null;
}

export type RuleEvaluator = (context: EvaluationContext, rule: RuleMetadata) => RuleEvaluation;

export interface EngineResult {
  requirement: EvaluationContext['requirement'];
  executionId: EvaluationContext['executionId'];
  declaredWorkflow: DeclaredWorkflow | null;
  checks: CheckResult[];
  summaries: ResultSummaries;
  unsupportedCapabilities: UnsupportedCapability[];
  evidenceManifest: { entries: ManifestEntry[]; manifestDigest: string };
  limitations: string[];
}

export class InvalidRuleOutcomeError extends Error {
  constructor(readonly ruleId: string, detail: string) {
    super(`Rule ${ruleId} returned an invalid outcome: ${detail}`);
    this.name = 'InvalidRuleOutcomeError';
  }
}

export class RuleRegistryError extends Error {
  constructor(detail: string) {
    super(`Invalid rule registry: ${detail}`);
    this.name = 'RuleRegistryError';
  }
}

export const V1_LIMITATIONS: readonly string[] = [
  'Deterministic checks only; no LLM judge is used in Evals V1.',
  'Declared evidence (workflow progress, verification, code review, approvals, delivery) is not authenticated.',
  'The deterministic pass rate is the share of evaluated checks that passed. It is not an overall AI quality score.',
];

const FRESHNESS: readonly Freshness[] = ['current', 'stale', 'unbound', 'root-not-supplied'];
const ITEM_STATUSES: readonly string[] = EVAL_STATUSES.filter((status) => status !== 'NOT_APPLICABLE');

export function createEvaluationContext(options: {
  sourceId: string;
  evidence: EvidenceCollection;
  subject: readonly SubjectRoot[];
  productRootSupplied: boolean;
  executionId?: string | null;
  references?: ReferenceIndex;
}): EvaluationContext {
  if (!isJiraKey(options.sourceId)) throw new Error('The requirement must be a Jira issue key such as ABC-123.');
  const orchestrators = options.subject.filter((root) => root.role === 'orchestrator');
  const products = options.subject.filter((root) => root.role === 'product');
  if (orchestrators.length !== 1) throw new Error('Exactly one orchestrator subject root is required.');
  if (products.length !== (options.productRootSupplied ? 1 : 0)) {
    throw new Error('The product subject root must be present exactly when a product root is supplied.');
  }
  const inputs = options.evidence.entries.filter((entry) => entry.kind === 'evidence-input');
  if (inputs.length > 1) throw new Error('At most one evidence input file may be supplied.');
  const input = inputs.length === 1 ? parseEvidenceInputText(options.evidence.text(inputs[0].id) ?? '', inputs[0].path) : null;
  const executionId = reconcileRunIdentity(input, { sourceId: options.sourceId, executionId: options.executionId ?? null });
  const context: EvaluationContext = {
    requirement: { source: 'jira', sourceId: options.sourceId },
    executionId,
    evidence: options.evidence,
    input,
    workflow: input?.workflow ?? null,
    subject: [...options.subject].sort((a, b) => a.role.localeCompare(b.role)),
    productRootSupplied: options.productRootSupplied,
    references: options.references ?? ReferenceIndex.empty(),
  };
  return Object.freeze(context);
}

function sameBasis(basis: ApplicabilityBasis, workflow: DeclaredWorkflow | null): boolean {
  return (
    workflow !== null &&
    basis.field === 'workflow.completedThrough' &&
    basis.declared === true &&
    basis.value === workflow.completedThrough &&
    basis.provenance === workflow.provenance
  );
}

function validateItems(rule: RuleMetadata, items: unknown, fail: (detail: string) => never): CheckItem[] | undefined {
  if (items === undefined) return undefined;
  if (!Array.isArray(items)) fail('items must be an array.');
  const seen = new Set<string>();
  return (items as CheckItem[]).map((item) => {
    if (typeof item?.id !== 'string' || item.id.trim() === '') fail('every item needs a non-empty id.');
    if (seen.has(item.id)) fail(`duplicate item id "${item.id}".`);
    seen.add(item.id);
    if (!ITEM_STATUSES.includes(item.status)) {
      fail(`item "${item.id}" has an invalid status.`);
    }
    if (typeof item.reason !== 'string' || item.reason.trim() === '') fail(`item "${item.id}" needs a reason.`);
    if (item.freshness !== undefined) {
      if (!FRESHNESS.includes(item.freshness)) fail(`item "${item.id}" has an invalid freshness.`);
      if (rule.evidenceBasis === 'observed') fail(`item "${item.id}" declares freshness, but the rule uses observed evidence only.`);
    }
    return item;
  });
}

/** Rejects outcomes that would misstate evidence, status or applicability; the engine never repairs them. */
function validateOutcome(rule: RuleMetadata, outcome: RuleEvaluation, context: EvaluationContext): { items?: CheckItem[]; basis: ApplicabilityBasis | null } {
  const fail = (detail: string): never => {
    throw new InvalidRuleOutcomeError(rule.id, detail);
  };
  if (typeof outcome !== 'object' || outcome === null) fail('the outcome must be an object.');
  if (!(EVAL_STATUSES as readonly string[]).includes(outcome.status)) fail('status must be one of the five evaluation statuses.');
  if (typeof outcome.reason !== 'string' || outcome.reason.trim() === '') fail('a non-empty reason is required.');
  if (!Array.isArray(outcome.requirementIds) || outcome.requirementIds.length === 0 || outcome.requirementIds.some((id) => typeof id !== 'string' || id === '')) {
    fail('at least one requirement ID is required.');
  }
  if (!Array.isArray(outcome.evidenceRefs)) fail('evidenceRefs must be an array.');
  for (const ref of outcome.evidenceRefs) {
    if (typeof ref !== 'string' || context.evidence.entry(ref) === undefined) fail(`evidence reference "${String(ref)}" is not in the evidence manifest.`);
  }
  const items = validateItems(rule, outcome.items, fail);
  const basis = outcome.applicabilityBasis ?? null;
  if (outcome.status === 'NOT_APPLICABLE') {
    if (items && items.length > 0) fail('a NOT_APPLICABLE outcome cannot carry items.');
    if (basis?.effect !== 'not-applicable') fail('NOT_APPLICABLE requires a declared not-applicable applicability basis.');
  } else if (items && aggregateItems(items) !== outcome.status) {
    fail(`status ${outcome.status} does not match its items (${aggregateItems(items)}).`);
  }
  if (basis !== null) {
    if (!sameBasis(basis, context.workflow)) fail('the applicability basis does not match the declared workflow.');
    if (basis.effect === 'missing-artifact-is-fail' && outcome.status !== 'FAIL') fail('a missing-artifact basis requires status FAIL.');
  }
  return { items, basis };
}

function notApplicableCheck(rule: RuleMetadata, basis: ApplicabilityBasis, context: EvaluationContext): CheckResult {
  return {
    ruleId: rule.id,
    ruleVersion: rule.version,
    scope: rule.scope,
    dimension: rule.dimension,
    method: 'deterministic',
    evidenceBasis: rule.evidenceBasis,
    applicabilityBasis: basis,
    status: 'NOT_APPLICABLE',
    reason: sanitizeForPersistence(
      `Not applicable: owner state ${String(rule.ownerState)} follows the declared completedThrough ${basis.value}.`,
    ),
    evidenceRefs: [],
    requirementIds: [context.requirement.sourceId],
  };
}

/** Runs one rule: owner-state applicability first, then the evaluator, then validation and normalization. */
export function executeRule(rule: RuleMetadata, evaluator: RuleEvaluator, context: EvaluationContext): CheckResult {
  const applicability = ruleApplicability(rule.ownerState, context.workflow);
  if (!applicability.applicable) return notApplicableCheck(rule, applicability.basis, context);

  let outcome: RuleEvaluation;
  try {
    outcome = evaluator(context, rule);
  } catch (error: unknown) {
    if (error instanceof InvalidRuleOutcomeError) throw error;
    throw new Error(`Rule ${rule.id} failed during evaluation: ${error instanceof Error ? error.message : String(error)}`);
  }
  const { items, basis } = validateOutcome(rule, outcome, context);
  const check: CheckResult = {
    ruleId: rule.id,
    ruleVersion: rule.version,
    scope: rule.scope,
    dimension: rule.dimension,
    method: 'deterministic',
    evidenceBasis: rule.evidenceBasis,
    applicabilityBasis: basis,
    status: outcome.status,
    reason: sanitizeForPersistence(outcome.reason),
    evidenceRefs: sortedUnique(outcome.evidenceRefs),
    requirementIds: sortedUnique(outcome.requirementIds),
  };
  if (items !== undefined) {
    check.items = [...items]
      .sort((a, b) => compareNatural(a.id, b.id))
      .map((item) => ({
        id: sanitizeForPersistence(item.id),
        status: item.status,
        reason: sanitizeForPersistence(item.reason),
        ...(item.freshness === undefined ? {} : { freshness: item.freshness }),
      }));
  }
  return check;
}

function assertRegistry(rules: readonly RuleMetadata[], evaluators: ReadonlyMap<string, RuleEvaluator>): void {
  const ids = rules.map((rule) => rule.id);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (duplicates.length > 0) throw new RuleRegistryError(`duplicate rule IDs: ${sortedUnique(duplicates).join(', ')}.`);
  const missing = ids.filter((id) => !evaluators.has(id));
  if (missing.length > 0) throw new RuleRegistryError(`no evaluator for: ${sortedUnique(missing).join(', ')}.`);
  const unregistered = [...evaluators.keys()].filter((id) => !ids.includes(id));
  if (unregistered.length > 0) throw new RuleRegistryError(`evaluators for unregistered rules: ${sortedUnique(unregistered).join(', ')}.`);
}

function runLimitations(context: EvaluationContext): string[] {
  const limitations = [...V1_LIMITATIONS];
  if (context.input === null) limitations.push('No evidence input file was supplied; checks that need declared evidence are NOT_EVALUATED.');
  if (!context.productRootSupplied) limitations.push('No product root was supplied; checks that need product repository files are NOT_EVALUATED.');
  if (context.workflow !== null) {
    limitations.push(sanitizeForPersistence(
      `Applicability relies on the declared workflow.completedThrough = ${context.workflow.completedThrough} (provenance: ${context.workflow.provenance}).`,
    ));
  }
  return limitations;
}

/**
 * Evaluates every registered rule against the context. Output is ordered deterministically: checks by rule ID,
 * capabilities by ID, and items, evidence references and requirement IDs in natural order.
 */
export function evaluate(
  context: EvaluationContext,
  options: {
    evaluators: ReadonlyMap<string, RuleEvaluator>;
    rules?: readonly RuleMetadata[];
    capabilities?: readonly UnsupportedCapability[];
  },
): EngineResult {
  const rules = [...(options.rules ?? RULES)].sort((a, b) => compareNatural(a.id, b.id));
  assertRegistry(rules, options.evaluators);
  const checks = rules.map((rule) => executeRule(rule, options.evaluators.get(rule.id)!, context));
  const unsupportedCapabilities = [...(options.capabilities ?? UNSUPPORTED_CAPABILITIES)]
    .sort((a, b) => compareNatural(a.id, b.id))
    .map((capability) => ({ ...capability }));
  const entries = context.evidence.entries;
  return {
    requirement: { ...context.requirement },
    executionId: context.executionId === null ? null : { ...context.executionId },
    declaredWorkflow: context.workflow === null ? null : { ...context.workflow },
    checks,
    summaries: summarizeChecks(checks, unsupportedCapabilities),
    unsupportedCapabilities,
    evidenceManifest: { entries, manifestDigest: context.evidence.digest() },
    limitations: runLimitations(context),
  };
}
