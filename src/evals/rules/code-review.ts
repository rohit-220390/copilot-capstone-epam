import type { RuleEvaluator } from '../evaluate.js';
import type { CheckItem, CodeReviewArea } from '../model.js';
import { evidenceInputIds, fromItems, notEvaluated, outcome } from './support.js';

/** CRV-001: the declared review has a verdict and all seven areas; an absent area is unavailable evidence. */
const crv001: RuleEvaluator = (context, rule) => {
  const refs = evidenceInputIds(context);
  const review = context.input?.codeReview;
  if (!review) return notEvaluated(context, 'No code review evidence was supplied.', refs);
  const items: CheckItem[] = (rule.parameters.areas as CodeReviewArea[]).map((area) => {
    const entry = review.areas.find((candidate) => candidate.area === area);
    return entry
      ? { id: area, status: 'PASS', reason: `Reviewed (${entry.status}).` }
      : { id: area, status: 'NOT_EVALUATED', reason: 'This area is absent from the supplied review.' };
  });
  return fromItems(context, `Code review areas (verdict: ${review.verdict})`, refs, items);
};

/** CRV-002: a Fail in any area requires a Block verdict. */
const crv002: RuleEvaluator = (context, rule) => {
  const refs = evidenceInputIds(context);
  const review = context.input?.codeReview;
  if (!review) return notEvaluated(context, 'No code review evidence was supplied.', refs);
  const failed = review.areas.filter((area) => area.status === 'Fail').map((area) => area.area);
  const required = rule.parameters.failedAreaRequiresVerdict as string;
  if (failed.length === 0) return outcome(context, 'PASS', `No area failed; verdict ${review.verdict} is consistent.`, refs);
  return review.verdict === required
    ? outcome(context, 'PASS', `Failed areas (${failed.join(', ')}) correctly produce a ${required} verdict.`, refs)
    : outcome(context, 'FAIL', `Failed areas (${failed.join(', ')}) but the verdict is ${review.verdict}, not ${required}.`, refs);
};

export const codeReviewEvaluators: Readonly<Record<string, RuleEvaluator>> = {
  'CRV-001': crv001,
  'CRV-002': crv002,
};
