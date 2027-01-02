import type { RuleEvaluator } from '../evaluate.js';
import type { CheckItem } from '../model.js';
import { containsToken, fieldText, parseIdBlocks, type IdBlock } from '../evidence/parsers.js';
import { sortedUnique } from '../util/order.js';
import { ARTIFACTS, fromItems, loadInputArtifact, loadOwnedArtifact, uniqueItemId } from './support.js';

const TASK_ID = /TASK-\d{3}(?![\w-])/g;
const DR_ID = /(?<![\w-])DR-\d{3}(?![\w-])/g;

function taskItems(blocks: readonly IdBlock[], assess: (block: IdBlock) => Omit<CheckItem, 'id'>): CheckItem[] {
  const seen = new Map<string, number>();
  return blocks.map((block) => {
    const id = uniqueItemId(seen, block.id);
    return id === block.id ? { id, ...assess(block) } : { id, status: 'FAIL', reason: `Duplicate task ${block.id}.` };
  });
}

function dependencies(block: IdBlock): string[] {
  return [...fieldText(block.fields.get('Dependencies')).matchAll(TASK_ID)].map((match) => match[0]);
}

/** PLN-001: each task has Dependencies, Requirement Reference, Acceptance Criteria and a valid Complexity. */
const pln001: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.implPlan);
  if (!loaded.ok) return loaded.outcome;
  const required = rule.parameters.requiredFields as string[];
  const complexities = rule.parameters.complexities as string[];
  const items = taskItems(parseIdBlocks(loaded.text, 'TASK'), (block) => {
    const problems = required.filter((label) => fieldText(block.fields.get(label)) === '').map((label) => `missing ${label}`);
    const complexity = fieldText(block.fields.get('Complexity'));
    if (complexity !== '' && !complexities.includes(complexity)) problems.push(`invalid Complexity "${complexity}"`);
    return problems.length === 0 ? { status: 'PASS', reason: 'Well formed.' } : { status: 'FAIL', reason: problems.join('; ') };
  });
  return fromItems(context, 'Plan tasks', loaded.refs, items);
};

function cyclicTasks(blocks: readonly IdBlock[]): Set<string> {
  const graph = new Map(blocks.map((block) => [block.id, dependencies(block)]));
  const cyclic = new Set<string>();
  const visit = (start: string): void => {
    const stack: string[][] = [[start]];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const path = stack.pop()!;
      for (const next of graph.get(path[path.length - 1]) ?? []) {
        if (next === start) path.forEach((id) => cyclic.add(id));
        else if (!seen.has(next)) {
          seen.add(next);
          stack.push([...path, next]);
        }
      }
    }
  };
  for (const id of graph.keys()) visit(id);
  return cyclic;
}

/** PLN-002: dependencies name existing tasks and the dependency graph has no cycles. */
const pln002: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.implPlan);
  if (!loaded.ok) return loaded.outcome;
  const blocks = parseIdBlocks(loaded.text, 'TASK');
  const known = new Set(blocks.map((block) => block.id));
  const cyclic = cyclicTasks(blocks);
  const items = taskItems(blocks, (block) => {
    const unknown = dependencies(block).filter((id) => !known.has(id));
    if (unknown.length > 0) return { status: 'FAIL', reason: `Unknown dependencies: ${sortedUnique(unknown).join(', ')}.` };
    if (cyclic.has(block.id)) return { status: 'FAIL', reason: 'Part of a dependency cycle.' };
    return { status: 'PASS', reason: 'Dependencies exist and are acyclic.' };
  });
  return fromItems(context, 'Plan dependencies', loaded.refs, items);
};

/** PLN-003: every design review finding cited by a task exists in docs/design-review.md. */
const pln003: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.implPlan);
  if (!loaded.ok) return loaded.outcome;
  const cited = sortedUnique(parseIdBlocks(loaded.text, 'TASK').flatMap((block) => [...block.text.matchAll(DR_ID)].map((match) => match[0])));
  if (cited.length === 0) return fromItems(context, 'Cited design review findings', loaded.refs, []);
  const review = loadInputArtifact(context, ARTIFACTS.designReview);
  if (!review.ok) return { ...review.outcome, evidenceRefs: [...loaded.refs, ...review.outcome.evidenceRefs] };
  const existing = new Set(parseIdBlocks(review.text, 'DR').map((block) => block.id));
  const items: CheckItem[] = cited.map((id) => existing.has(id)
    ? { id, status: 'PASS', reason: 'Exists in docs/design-review.md.' }
    : { id, status: 'FAIL', reason: 'Not found in docs/design-review.md.' });
  return fromItems(context, 'Cited design review findings', [...loaded.refs, ...review.refs], items);
};

const pln004: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.implPlan);
  if (!loaded.ok) return loaded.outcome;
  const items = taskItems(parseIdBlocks(loaded.text, 'TASK'), (block) =>
    containsToken(fieldText(block.fields.get('Requirement Reference')), context.requirement.sourceId)
      ? { status: 'PASS', reason: 'Requirement Reference cites the requirement.' }
      : { status: 'FAIL', reason: 'Requirement Reference does not cite the requirement.' });
  return fromItems(context, 'Plan requirement references', loaded.refs, items);
};

export const planningEvaluators: Readonly<Record<string, RuleEvaluator>> = {
  'PLN-001': pln001,
  'PLN-002': pln002,
  'PLN-003': pln003,
  'PLN-004': pln004,
};
