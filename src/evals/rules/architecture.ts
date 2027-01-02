import type { RuleEvaluator } from '../evaluate.js';
import type { CheckItem } from '../model.js';
import { containsToken, normalizeHeading, parseHeadings } from '../evidence/parsers.js';
import { ARTIFACTS, fromItems, loadOwnedArtifact, outcome } from './support.js';

interface RequiredSection {
  section: string;
  aliases: string[];
}

/** ARC-001: an H1 plus each required section, matched only by exact equality with a documented alias. */
const arc001: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.architecture);
  if (!loaded.ok) return loaded.outcome;
  const headings = parseHeadings(loaded.text);
  const level2 = headings.filter((heading) => heading.level === 2).map((heading) => normalizeHeading(heading.text));
  const items: CheckItem[] = [{
    id: 'h1',
    status: headings.some((heading) => heading.level === 1) ? 'PASS' : 'FAIL',
    reason: headings.some((heading) => heading.level === 1) ? 'An H1 title is present.' : 'No H1 title.',
  }];
  for (const { section, aliases } of rule.parameters.requiredSections as RequiredSection[]) {
    const matches = level2.filter((heading) => aliases.includes(heading)).length;
    items.push({
      id: section,
      status: matches > 0 ? 'PASS' : 'FAIL',
      reason: matches === 0 ? 'No level-2 heading matches a documented alias.' : matches === 1 ? 'Present.' : `Present (${matches} matching headings).`,
    });
  }
  return fromItems(context, 'Architecture structure', loaded.refs, items);
};

const arc002: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.architecture);
  if (!loaded.ok) return loaded.outcome;
  return containsToken(loaded.text, context.requirement.sourceId)
    ? outcome(context, 'PASS', 'docs/architecture.md cites the requirement.', loaded.refs)
    : outcome(context, 'FAIL', 'docs/architecture.md does not cite the requirement.', loaded.refs);
};

export const architectureEvaluators: Readonly<Record<string, RuleEvaluator>> = {
  'ARC-001': arc001,
  'ARC-002': arc002,
};
