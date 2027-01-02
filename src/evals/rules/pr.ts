import type { RuleEvaluator } from '../evaluate.js';
import { containsToken, parseChangelogEntries } from '../evidence/parsers.js';
import { ARTIFACTS, evidenceInputIds, loadOwnedArtifact, notEvaluated, outcome } from './support.js';

/**
 * PRA-001: within the PR-agent entry region, the requirement ID appears in an entry heading (`## [..]`) or in a
 * `###` heading directly within that entry. Mentions in entry text do not count.
 */
const pra001: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.changelog);
  if (!loaded.ok) return loaded.outcome;
  const id = context.requirement.sourceId;
  const entries = parseChangelogEntries(loaded.text, rule.parameters.entryRegionMarker as string);
  const match = entries.find((entry) => containsToken(entry.heading, id) || entry.subheadings.some((heading) => containsToken(heading, id)));
  return match
    ? outcome(context, 'PASS', `Changelog entry at line ${match.line} names the requirement in a heading.`, loaded.refs)
    : outcome(context, 'FAIL', 'No changelog entry heading names the requirement.', loaded.refs);
};

const pra002: RuleEvaluator = (context) => {
  const refs = evidenceInputIds(context);
  const delivery = context.input?.delivery;
  if (!delivery) return notEvaluated(context, 'No delivery evidence was supplied.', refs);
  return delivery.draftPr === 'created'
    ? outcome(context, 'PASS', 'A draft pull request is declared as created.', refs)
    : outcome(context, 'FAIL', 'The draft pull request is declared as not created.', refs);
};

export const prEvaluators: Readonly<Record<string, RuleEvaluator>> = {
  'PRA-001': pra001,
  'PRA-002': pra002,
};
