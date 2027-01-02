import type { RuleEvaluator } from '../evaluate.js';
import type { CheckItem } from '../model.js';
import { containsToken, fieldText, normalizeHeading, parseIdBlocks, type FieldEntry, type IdBlock } from '../evidence/parsers.js';
import { ARTIFACTS, fromItems, loadOwnedArtifact, uniqueItemId } from './support.js';

function blockItems(blocks: readonly IdBlock[], assess: (block: IdBlock) => Omit<CheckItem, 'id'>): CheckItem[] {
  const seen = new Map<string, number>();
  return blocks.map((block) => {
    const id = uniqueItemId(seen, block.id);
    return id === block.id ? { id, ...assess(block) } : { id, status: 'FAIL', reason: `Duplicate finding ${block.id}.` };
  });
}

/** DRV-001: each finding has every required field, and Type/Severity use the documented values. */
const drv001: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.designReview);
  if (!loaded.ok) return loaded.outcome;
  const types = rule.parameters.types as string[];
  const severities = rule.parameters.severities as string[];
  const required = rule.parameters.requiredFields as string[];
  const items = blockItems(parseIdBlocks(loaded.text, 'DR'), (block) => {
    const problems = required.filter((label) => fieldText(block.fields.get(label)) === '').map((label) => `missing ${label}`);
    const type = fieldText(block.fields.get('Type'));
    const severity = fieldText(block.fields.get('Severity'));
    if (type !== '' && !types.includes(type)) problems.push(`invalid Type "${type}"`);
    if (severity !== '' && !severities.includes(severity)) problems.push(`invalid Severity "${severity}"`);
    return problems.length === 0 ? { status: 'PASS', reason: 'Well formed.' } : { status: 'FAIL', reason: problems.join('; ') };
  });
  return fromItems(context, 'Design review findings', loaded.refs, items);
};

const drv002: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.designReview);
  if (!loaded.ok) return loaded.outcome;
  const items = blockItems(parseIdBlocks(loaded.text, 'DR'), (block) =>
    containsToken(fieldText(block.fields.get('Requirement Reference')), context.requirement.sourceId)
      ? { status: 'PASS', reason: 'Requirement Reference cites the requirement.' }
      : { status: 'FAIL', reason: 'Requirement Reference does not cite the requirement.' });
  return fromItems(context, 'Design review requirement references', loaded.refs, items);
};

/** DRV-003: every Blocking finding carries a disposition marked Resolved (DESIGN_APPROVAL precondition). */
const drv003: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.designReview);
  if (!loaded.ok) return loaded.outcome;
  const severities = rule.parameters.severities as string[];
  const blocking = rule.parameters.blockingSeverity as string;
  const resolved = rule.parameters.resolvedDisposition as string;
  const isResolved = (field: FieldEntry): boolean => {
    const label = normalizeHeading(field.label);
    return label === `disposition - ${resolved.toLowerCase()}` || (label === 'disposition' && new RegExp(`^${resolved}\\b`).test(field.value));
  };
  const items = blockItems(parseIdBlocks(loaded.text, 'DR'), (block) => {
    const severity = fieldText(block.fields.get('Severity'));
    if (!severities.includes(severity)) return { status: 'NOT_EVALUATED', reason: 'Severity is missing or invalid.' };
    if (severity !== blocking) return { status: 'PASS', reason: `Not blocking (${severity}).` };
    return [...block.fields.values()].some(isResolved)
      ? { status: 'PASS', reason: 'Blocking finding is resolved.' }
      : { status: 'FAIL', reason: 'Blocking finding has no Resolved disposition.' };
  });
  return fromItems(context, 'Blocking design review findings', loaded.refs, items);
};

export const designReviewEvaluators: Readonly<Record<string, RuleEvaluator>> = {
  'DRV-001': drv001,
  'DRV-002': drv002,
  'DRV-003': drv003,
};
