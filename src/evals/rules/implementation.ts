import type { RuleEvaluator } from '../evaluate.js';
import type { CheckItem } from '../model.js';
import { backtickTokens, fieldText, parseIdBlocks } from '../evidence/parsers.js';
import { sha256Hex } from '../util/canonical.js';
import { sortedUnique } from '../util/order.js';
import { ARTIFACTS, fromItems, loadInputArtifact, notEvaluated, referenceItem } from './support.js';

/**
 * IMP-001: backticked file paths in the plan's task `Files` fields exist. Existence is checked, not whether the
 * implementation is correct. Tokens that are not file paths and absolute paths are reported as not evaluated.
 */
const imp001: RuleEvaluator = (context) => {
  const plan = loadInputArtifact(context, ARTIFACTS.implPlan);
  if (!plan.ok) return plan.outcome;
  if (!context.productRootSupplied) return notEvaluated(context, 'No product root was supplied.', plan.refs);
  const tokens = sortedUnique(parseIdBlocks(plan.text, 'TASK').flatMap((block) => backtickTokens(fieldText(block.fields.get('Files')))));
  const refs = [...plan.refs];
  const items: CheckItem[] = tokens.map((token) => {
    const resolution = context.references.resolve(ARTIFACTS.implPlan, token);
    const id = resolution?.kind === 'unresolved' && resolution.reason === 'absolute-path' ? `absolute-path:${sha256Hex(token).slice(0, 12)}` : token;
    const { item, refs: itemRefs } = referenceItem(context, id, ARTIFACTS.implPlan, token);
    refs.push(...itemRefs);
    return item;
  });
  return fromItems(context, 'Planned task files', refs, items);
};

export const implementationEvaluators: Readonly<Record<string, RuleEvaluator>> = {
  'IMP-001': imp001,
};
