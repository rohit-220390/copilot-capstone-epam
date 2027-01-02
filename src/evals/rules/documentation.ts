import { parseDocumentationMap } from '../../documentation-sync/documentation-map.js';
import { checkDocumentQuality } from '../../validation/doc-quality.js';
import type { EvaluationContext, RuleEvaluation, RuleEvaluator } from '../evaluate.js';
import type { CheckItem } from '../model.js';
import {
  containsToken,
  linkFilePath,
  parseDocumentationMapRows,
  parseHeadings,
  parseMarkdownLinks,
  parseTables,
  plainArtifactPath,
  type MarkdownTable,
} from '../evidence/parsers.js';
import { sortedUnique } from '../util/order.js';
import {
  ARTIFACTS,
  fromItems,
  loadOwnedArtifact,
  loadRequirement,
  notEvaluated,
  outcome,
  referenceItem,
  requirementUnavailableReason,
  type Loaded,
} from './support.js';

const DOCS_MARKDOWN = /^docs\/[^/]+\.md$/i;
const STATED_HASH = /content hash\s*`([0-9a-f]{64})`/gi;

const dedupeById = (items: CheckItem[]): CheckItem[] => [...new Map(items.map((item) => [item.id, item])).values()];

/** The reused project helpers split on "\n" only; CRLF artifacts must be normalized before calling them. */
const lf = (text: string): string => text.replace(/\r\n?/g, '\n');

const docMap001: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.documentationMap);
  if (!loaded.ok) return loaded.outcome;
  const entries = parseDocumentationMap(lf(loaded.text)).filter((entry) => entry.requirementId === context.requirement.sourceId);
  return entries.length > 0
    ? outcome(context, 'PASS', `${entries.length} documentation map entries cover the requirement.`, loaded.refs)
    : outcome(context, 'FAIL', 'The documentation map has no entry for the requirement.', loaded.refs);
};

/** DOC-002: every artifact mapped to the requirement exists (links or plain paths; all source variants). */
const docMap002: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.documentationMap);
  if (!loaded.ok) return loaded.outcome;
  const rows = parseDocumentationMapRows(loaded.text).filter((row) => row.requirementId === context.requirement.sourceId);
  const refs = [...loaded.refs];
  const items: CheckItem[] = [];
  for (const row of rows) {
    const links = parseMarkdownLinks(row.artifactCell);
    const targets = links.length > 0 ? links.map((link) => link.target) : [plainArtifactPath(row.artifactCell)].filter((path) => path !== null);
    if (targets.length === 0) items.push({ id: `row-${row.line}`, status: 'NOT_EVALUATED', reason: 'The artifact cell names no link or file path.' });
    for (const target of targets) {
      if (linkFilePath(target) === null) {
        items.push({ id: target, status: 'NOT_EVALUATED', reason: 'External link; not evaluated.' });
        continue;
      }
      const { item, refs: itemRefs } = referenceItem(context, target, ARTIFACTS.documentationMap, target);
      items.push(item);
      refs.push(...itemRefs);
    }
  }
  return fromItems(context, 'Mapped artifacts', refs, dedupeById(items));
};

/** DOC-003: each docs/*.md file has an H1 (existing doc-quality rule) and its internal links resolve. */
const doc003: RuleEvaluator = (context) => {
  const documents = context.evidence.entries.filter((entry) => entry.root === 'orchestrator' && DOCS_MARKDOWN.test(entry.path) && entry.status !== 'missing');
  const refs: string[] = [];
  const items: CheckItem[] = [];
  for (const document of documents) {
    refs.push(document.id);
    if (document.status !== 'present') {
      items.push({ id: `h1:${document.path}`, status: 'NOT_EVALUATED', reason: `Document ${document.status}.` });
      continue;
    }
    const text = context.evidence.text(document.id) ?? '';
    const missingH1 = checkDocumentQuality(document.path, lf(text), new Set()).some((issue) => issue.rule === 'require-h1');
    items.push({ id: `h1:${document.path}`, status: missingH1 ? 'FAIL' : 'PASS', reason: missingH1 ? 'No H1 title.' : 'H1 title present.' });
    for (const link of parseMarkdownLinks(text)) {
      if (linkFilePath(link.target) === null) continue;
      const { item, refs: itemRefs } = referenceItem(context, `link:${document.path} -> ${link.target}`, document.id, link.target);
      items.push(item);
      refs.push(...itemRefs);
    }
  }
  return fromItems(context, 'Documentation quality', refs, dedupeById(items));
};

function acTable(text: string): MarkdownTable | undefined {
  return parseTables(text).find((table) => table.header[0]?.toLowerCase() === 'ac index');
}

/** Loads the traceability document and checks it is titled for the evaluated requirement. */
function loadTraceability(context: EvaluationContext, rule: Parameters<RuleEvaluator>[1]): Loaded {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.testTraceability);
  if (!loaded.ok) return loaded;
  const title = parseHeadings(loaded.text).find((heading) => heading.level === 1)?.text ?? '';
  if (!containsToken(title, context.requirement.sourceId)) {
    return { ok: false, outcome: notEvaluated(context, 'docs/test-traceability.md is not titled for this requirement.', loaded.refs) };
  }
  return loaded;
}

function criteriaCount(context: EvaluationContext, refs: readonly string[]): { count: number } | { problem: RuleEvaluation } {
  const state = loadRequirement(context);
  if (state.kind !== 'parsed') return { problem: notEvaluated(context, requirementUnavailableReason(state), refs) };
  if (state.inspection.record === null) return { problem: notEvaluated(context, 'The requirement marker is incomplete.', refs) };
  return { count: state.inspection.record.acceptanceCriteria.length };
}

/** DOC-004: AC indexes 1..N are each mapped to a test exactly once; N is the requirement's criteria count. */
const doc004: RuleEvaluator = (context, rule) => {
  const loaded = loadTraceability(context, rule);
  if (!loaded.ok) return loaded.outcome;
  const refs = [...loaded.refs, ARTIFACTS.requirements];
  const criteria = criteriaCount(context, refs);
  if ('problem' in criteria) return criteria.problem;
  if (criteria.count === 0) return notEvaluated(context, 'The requirement has no acceptance criteria to map.', refs);
  const table = acTable(loaded.text);
  if (!table) return notEvaluated(context, 'No "AC index" table was found.', refs);
  const testColumn = table.header.length - 1;
  const mapped = new Map<number, number>();
  const items: CheckItem[] = [];
  table.rows.forEach((row, index) => {
    const value = row[0] ?? '';
    if (!/^\d+$/.test(value)) {
      items.push({ id: `row-${table.line + 2 + index}`, status: 'FAIL', reason: `Invalid AC index "${value}".` });
      return;
    }
    const acIndex = Number(value);
    if (acIndex < 1 || acIndex > criteria.count) {
      items.push({ id: `AC-out-of-range-${acIndex}`, status: 'FAIL', reason: `AC index ${acIndex} is outside 1..${criteria.count}.` });
    } else if ((row[testColumn] ?? '').trim() !== '') {
      mapped.set(acIndex, (mapped.get(acIndex) ?? 0) + 1);
    }
  });
  for (let acIndex = 1; acIndex <= criteria.count; acIndex++) {
    const count = mapped.get(acIndex) ?? 0;
    items.push(count === 1
      ? { id: `AC-${acIndex}`, status: 'PASS', reason: 'Mapped to a test exactly once.' }
      : { id: `AC-${acIndex}`, status: 'FAIL', reason: count === 0 ? 'Not mapped to a test.' : `Mapped ${count} times.` });
  }
  return fromItems(context, 'Acceptance criteria mapping', refs, dedupeById(items));
};

/** DOC-005: every content hash stated in the traceability document equals the requirement's contentHash. */
const doc005: RuleEvaluator = (context, rule) => {
  const loaded = loadTraceability(context, rule);
  if (!loaded.ok) return loaded.outcome;
  const refs = [...loaded.refs, ARTIFACTS.requirements];
  const state = loadRequirement(context);
  if (state.kind !== 'parsed') return notEvaluated(context, requirementUnavailableReason(state), refs);
  if (state.inspection.record === null) return notEvaluated(context, 'The requirement marker is incomplete.', refs);
  const stated = sortedUnique([...loaded.text.matchAll(STATED_HASH)].map((match) => match[1].toLowerCase()));
  if (stated.length === 0) return notEvaluated(context, 'The traceability document states no content hash.', refs);
  return stated.every((hash) => hash === state.inspection.record!.contentHash)
    ? outcome(context, 'PASS', 'The stated content hash matches the requirement.', refs)
    : outcome(context, 'FAIL', 'The stated content hash differs from the requirement contentHash.', refs);
};

/** DOC-006: test files linked from the AC index table exist (existence only, not test quality). */
const doc006: RuleEvaluator = (context, rule) => {
  const loaded = loadTraceability(context, rule);
  if (!loaded.ok) return loaded.outcome;
  const table = acTable(loaded.text);
  if (!table) return notEvaluated(context, 'No "AC index" table was found.', loaded.refs);
  const testColumn = table.header.length - 1;
  const targets = sortedUnique(table.rows.flatMap((row) => parseMarkdownLinks(row[testColumn] ?? '').map((link) => link.target))
    .filter((target) => linkFilePath(target) !== null));
  const refs = [...loaded.refs];
  const items = targets.map((target) => {
    const { item, refs: itemRefs } = referenceItem(context, target, ARTIFACTS.testTraceability, target);
    refs.push(...itemRefs);
    return item;
  });
  return fromItems(context, 'Linked acceptance tests', refs, items);
};

export const documentationEvaluators: Readonly<Record<string, RuleEvaluator>> = {
  'DOC-001': docMap001,
  'DOC-002': docMap002,
  'DOC-003': doc003,
  'DOC-004': doc004,
  'DOC-005': doc005,
  'DOC-006': doc006,
};
