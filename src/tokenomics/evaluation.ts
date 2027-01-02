import { validateCorrelation } from './ingest.js';
import { object, readJson, string } from './optimization/json-store.js';
import { redact } from '../security/redactor.js';
import { scanContent } from '../security/secret-scanner.js';

export type EvaluationOutcome = 'pass' | 'fail' | 'unavailable';
export type EvidenceCategory = 'requirements' | 'tests' | 'acceptance' | 'agents';
export type EvaluationResult = 'passed' | 'failed' | 'partial' | 'unavailable';

export interface EvaluationItem {
  id: string;
  outcome: EvaluationOutcome;
  provenance: string;
  agentId?: string;
  agentProvenance?: string;
  exitCode?: number;
  passed?: number;
  failed?: number;
}

export interface EvidenceEvaluation {
  executionId: string;
  categories: Record<EvidenceCategory, CategoryEvaluation>;
  summary: {
    outcome: EvaluationResult;
    hasUnavailableEvidence: boolean;
    coverage: 'unknown';
    categoryCounts: Record<EvaluationResult, number>;
    assertionCounts: Record<EvaluationOutcome, number>;
    reason: string;
  };
}

export interface CategoryEvaluation {
  status: 'provided' | 'unavailable';
  evidenceStatus: 'not-supplied' | 'empty' | 'incomplete' | 'evaluated';
  outcome: EvaluationResult;
  assertionCounts: Record<EvaluationOutcome, number>;
  failureEvidenceCount: number;
  reason: string;
  items: EvaluationItem[];
}

const CATEGORIES: readonly EvidenceCategory[] = ['requirements', 'tests', 'acceptance', 'agents'];

export function evidenceString(value: unknown, label: string): string {
  const result = string(value, label);
  if (redact(result) !== result || scanContent('evidence', result).length > 0 || /\b[^\s@]+@[^\s@]+\.[^\s@]+\b/.test(result)) {
    throw new Error(`${label} contains sensitive data and cannot be persisted.`);
  }
  return result;
}

function integer(value: unknown, label: string, nonnegative: boolean): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || (nonnegative && value < 0)) {
    throw new Error(`${label} must be ${nonnegative ? 'a non-negative ' : 'an '}integer.`);
  }
  return value;
}

function evaluateItem(value: unknown, category: EvidenceCategory): EvaluationItem {
  const optional = ['agentId', 'agentProvenance', ...(category === 'tests' ? ['exitCode', 'passed', 'failed'] : [])];
  const item = object(value, `${category} evidence`, ['id', 'outcome', 'provenance'], optional);
  const id = evidenceString(item.id, `${category}.id`);
  const provenance = evidenceString(item.provenance, `${category}.provenance`);
  const outcome = item.outcome;
  if (outcome !== 'pass' && outcome !== 'fail' && outcome !== 'unavailable') {
    throw new Error(`${category}.outcome must be pass, fail, or unavailable.`);
  }
  if ((item.agentId === undefined) !== (item.agentProvenance === undefined)) {
    throw new Error(`${category} agent attribution requires both agentId and agentProvenance.`);
  }
  if (category === 'agents' && item.agentId === undefined) {
    throw new Error('Agent evidence requires explicit agentId and agentProvenance.');
  }
  const agentId = item.agentId === undefined ? undefined : evidenceString(item.agentId, `${category}.agentId`);
  const agentProvenance = item.agentProvenance === undefined ? undefined : evidenceString(item.agentProvenance, `${category}.agentProvenance`);
  const exitCode = item.exitCode === undefined ? undefined : integer(item.exitCode, 'tests.exitCode', false);
  const passed = item.passed === undefined ? undefined : integer(item.passed, 'tests.passed', true);
  const failed = item.failed === undefined ? undefined : integer(item.failed, 'tests.failed', true);
  if (category === 'tests' && outcome === 'pass' && ((exitCode !== undefined && exitCode !== 0) || (failed !== undefined && failed > 0))) {
    throw new Error('Passing test evidence contradicts its exit code or failed count.');
  }
  return {
    id, outcome, provenance,
    ...(agentId === undefined ? {} : { agentId, agentProvenance }),
    ...(exitCode === undefined ? {} : { exitCode }),
    ...(passed === undefined ? {} : { passed }),
    ...(failed === undefined ? {} : { failed }),
  };
}

function evaluateCategory(items: EvaluationItem[], supplied: boolean): CategoryEvaluation {
  const assertionCounts: Record<EvaluationOutcome, number> = { pass: 0, fail: 0, unavailable: 0 };
  for (const item of items) assertionCounts[item.outcome]++;
  const failureEvidenceCount = items.filter((item) => item.outcome === 'fail' || (item.failed !== undefined && item.failed > 0)).length;
  const evidenceStatus = !supplied ? 'not-supplied' : !items.length ? 'empty' : assertionCounts.unavailable ? 'incomplete' : 'evaluated';
  const outcome = failureEvidenceCount ? 'failed' : !assertionCounts.pass ? 'unavailable' : assertionCounts.unavailable ? 'partial' : 'passed';
  const reason = evidenceStatus === 'not-supplied' ? 'No evidence was supplied for this category.'
    : evidenceStatus === 'empty' ? 'The supplied evidence array is empty.'
    : evidenceStatus === 'incomplete' ? `${assertionCounts.unavailable} supplied assertion(s) have unavailable outcomes; ${failureEvidenceCount} evidence item(s) indicate failure.`
    : failureEvidenceCount ? `${failureEvidenceCount} supplied evidence item(s) indicate failure.`
    : 'All supplied assertions passed; completeness against expected evidence is unknown.';
  return { status: items.length ? 'provided' : 'unavailable', evidenceStatus, outcome, assertionCounts, failureEvidenceCount, reason, items };
}

/** Evaluates only explicitly supplied outcomes; absent categories remain unavailable. */
export function evaluateEvidence(value: unknown): EvidenceEvaluation {
  const evidence = object(value, 'evidence', ['executionId'], CATEGORIES);
  const executionId = evidenceString(evidence.executionId, 'evidence.executionId');
  validateCorrelation({ executionId });
  const categories = {} as EvidenceEvaluation['categories'];
  for (const category of CATEGORIES) {
    const raw = evidence[category];
    if (raw !== undefined && !Array.isArray(raw)) throw new Error(`${category} evidence must be an array.`);
    const items = (raw ?? []).map((item: unknown) => evaluateItem(item, category));
    if (new Set(items.map((item) => item.id)).size !== items.length) {
      throw new Error(`${category} evidence contains duplicate IDs.`);
    }
    categories[category] = evaluateCategory(items, raw !== undefined);
  }
  const categoryCounts: Record<EvaluationResult, number> = { passed: 0, failed: 0, partial: 0, unavailable: 0 };
  const assertionCounts: Record<EvaluationOutcome, number> = { pass: 0, fail: 0, unavailable: 0 };
  for (const category of CATEGORIES) {
    const result = categories[category];
    categoryCounts[result.outcome]++;
    for (const outcome of ['pass', 'fail', 'unavailable'] as const) assertionCounts[outcome] += result.assertionCounts[outcome];
  }
  const hasUnavailableEvidence = CATEGORIES.some((category) => categories[category].evidenceStatus !== 'evaluated');
  const outcome: EvaluationResult = categoryCounts.failed ? 'failed' : !assertionCounts.pass ? 'unavailable' : hasUnavailableEvidence ? 'partial' : 'passed';
  const reason = outcome === 'failed' ? 'One or more supplied evidence items indicate failure.'
    : outcome === 'partial' ? 'Some supplied assertions passed, but one or more categories are missing or have unavailable outcomes.'
    : outcome === 'unavailable' ? 'No supplied assertion has an evaluable outcome.'
    : 'All supplied assertions passed in all categories.';
  return { executionId, categories, summary: { outcome, hasUnavailableEvidence, coverage: 'unknown', categoryCounts, assertionCounts, reason } };
}

export function loadEvidence(path: string): EvidenceEvaluation {
  return evaluateEvidence(readJson(path));
}
