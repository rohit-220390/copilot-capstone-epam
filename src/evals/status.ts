import {
  EVAL_DIMENSIONS,
  EVAL_STATUSES,
  RULE_SCOPES,
  type CheckItem,
  type CheckResult,
  type DimensionSummary,
  type EvalDimension,
  type EvalStatus,
  type ItemStatus,
  type Ratio,
  type RuleScope,
  type Summary,
  type SupportLevel,
  type UnsupportedCapability,
} from './model.js';

/** Item → check precedence: FAIL, then nothing evaluable, then any gap, else PASS. */
export function aggregateItemStatuses(statuses: readonly ItemStatus[]): ItemStatus {
  if (statuses.includes('FAIL')) return 'FAIL';
  if (!statuses.some((status) => status === 'PASS' || status === 'PARTIAL')) return 'NOT_EVALUATED';
  if (statuses.some((status) => status === 'PARTIAL' || status === 'NOT_EVALUATED')) return 'PARTIAL';
  return 'PASS';
}

export function aggregateItems(items: readonly CheckItem[]): ItemStatus {
  return aggregateItemStatuses(items.map((item) => item.status));
}

function ratio(numerator: number, denominator: number): Ratio {
  return { numerator, denominator, value: denominator > 0 ? numerator / denominator : null };
}

/** Unweighted summary over check statuses; each check counts once and PARTIAL is not a pass. */
export function summarizeStatuses(statuses: readonly EvalStatus[]): Summary {
  const counts = Object.fromEntries(EVAL_STATUSES.map((status) => [status, 0])) as Record<EvalStatus, number>;
  for (const status of statuses) counts[status]++;
  const evaluated = counts.PASS + counts.FAIL + counts.PARTIAL;
  const applicable = statuses.length - counts.NOT_APPLICABLE;
  return {
    registeredChecks: statuses.length,
    counts,
    evaluated,
    applicable,
    deterministicPassRate: ratio(counts.PASS, evaluated),
    evaluationCoverage: ratio(evaluated, applicable),
    status: summaryStatus(statuses.length, counts, evaluated),
  };
}

function summaryStatus(total: number, counts: Record<EvalStatus, number>, evaluated: number): EvalStatus | null {
  if (total === 0) return null;
  if (counts.NOT_APPLICABLE === total) return 'NOT_APPLICABLE';
  if (counts.FAIL > 0) return 'FAIL';
  if (evaluated === 0) return 'NOT_EVALUATED';
  if (counts.PARTIAL > 0 || counts.NOT_EVALUATED > 0) return 'PARTIAL';
  return 'PASS';
}

export function dimensionSupport(
  dimension: EvalDimension,
  registeredChecks: number,
  capabilities: readonly UnsupportedCapability[],
): SupportLevel {
  if (registeredChecks === 0) return 'unsupported';
  return capabilities.some((capability) => capability.dimension === dimension) ? 'partially-supported' : 'supported';
}

export interface ResultSummaries {
  overall: Summary;
  byScope: Record<RuleScope, Summary>;
  byDimension: Record<EvalDimension, DimensionSummary>;
}

/** Unsupported capabilities never enter any count; they only determine a dimension's support level. */
export function summarizeChecks(
  checks: readonly Pick<CheckResult, 'status' | 'scope' | 'dimension'>[],
  capabilities: readonly UnsupportedCapability[],
): ResultSummaries {
  const byScope = Object.fromEntries(
    RULE_SCOPES.map((scope) => [scope, summarizeStatuses(checks.filter((check) => check.scope === scope).map((check) => check.status))]),
  ) as Record<RuleScope, Summary>;
  const byDimension = Object.fromEntries(
    EVAL_DIMENSIONS.map((dimension) => {
      const summary = summarizeStatuses(checks.filter((check) => check.dimension === dimension).map((check) => check.status));
      return [dimension, { ...summary, support: dimensionSupport(dimension, summary.registeredChecks, capabilities) }];
    }),
  ) as Record<EvalDimension, DimensionSummary>;
  return { overall: summarizeStatuses(checks.map((check) => check.status)), byScope, byDimension };
}
