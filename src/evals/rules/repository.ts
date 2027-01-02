import { scanContent } from '../../security/secret-scanner.js';
import type { RuleEvaluator } from '../evaluate.js';
import type { CheckItem } from '../model.js';
import { sortedUnique } from '../util/order.js';
import { fromItems } from './support.js';

/** REP-001: no secret-like pattern in any evaluated orchestrator artifact. Only pattern names and lines are reported. */
const rep001: RuleEvaluator = (context, rule) => {
  const artifacts = context.evidence.entries.filter(
    (entry) => entry.root === 'orchestrator' && rule.evidenceKinds.includes(entry.kind) && entry.status !== 'missing',
  );
  const items: CheckItem[] = artifacts.map((entry) => {
    if (entry.status !== 'present') return { id: entry.path, status: 'NOT_EVALUATED', reason: `Not scanned (${entry.status}).` };
    const matches = scanContent(entry.path, context.evidence.text(entry.id) ?? '');
    if (matches.length === 0) return { id: entry.path, status: 'PASS', reason: 'No secret-like patterns.' };
    const patterns = sortedUnique(matches.map((match) => match.pattern)).join(', ');
    return { id: entry.path, status: 'FAIL', reason: `${matches.length} secret-like match(es) (${patterns}) at line(s) ${matches.map((match) => match.line).join(', ')}.` };
  });
  return fromItems(context, 'Secret scan of evaluated artifacts', artifacts.map((entry) => entry.id), items);
};

export const repositoryEvaluators: Readonly<Record<string, RuleEvaluator>> = {
  'REP-001': rep001,
};
