import {
  EVAL_DIMENSIONS,
  EVAL_RESULT_SCHEMA_VERSION,
  EVAL_STATUSES,
  RULE_SCOPES,
  type EvalResult,
} from './model.js';
import { RULESET_VERSION, computeRulesetDigest } from './ruleset.js';
import { summarizeChecks } from './status.js';
import { computeManifestDigest } from './evidence/manifest.js';
import { computeSubjectDigest } from './evidence/roots.js';
import { canonicalJson, canonicalPretty } from './util/canonical.js';
import { isSafeId } from './util/safe-id.js';
import { parseStrictJson } from './util/strict-json.js';
import { parseZonedTimestamp } from './util/timestamp.js';

export class IntegrityError extends Error {
  constructor(readonly subject: string, readonly problems: readonly string[]) {
    super(`Integrity check failed for ${subject}: ${problems.join('; ')}. Nothing was repaired or overwritten.`);
    this.name = 'IntegrityError';
  }
}

const SHA256 = /^[0-9a-f]{64}$/;
const RESULT_KEYS = [
  'schemaVersion', 'evalRunId', 'generatedAt', 'tool', 'requirement', 'executionId', 'declaredWorkflow', 'subject',
  'evidenceManifest', 'inputDigest', 'checks', 'summaries', 'approvals', 'unsupportedCapabilities', 'limitations',
];

/** The exact persisted form: canonical sorted-key JSON, two-space indentation, trailing newline. */
export function serializeResult(result: EvalResult): string {
  return `${canonicalPretty(result)}\n`;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isStringArray = (value: unknown): boolean => Array.isArray(value) && value.every(isString);

function shapeProblems(value: unknown): string[] {
  if (!isObject(value)) return ['result is not an object'];
  const problems: string[] = [];
  const keys = Object.keys(value);
  for (const key of keys) if (!RESULT_KEYS.includes(key)) problems.push(`unexpected field ${key}`);
  for (const key of RESULT_KEYS) if (!keys.includes(key)) problems.push(`missing field ${key}`);
  if (problems.length > 0) return problems;
  const tool = value.tool;
  const subject = value.subject;
  const manifest = value.evidenceManifest;
  if (value.schemaVersion !== EVAL_RESULT_SCHEMA_VERSION) problems.push('unsupported schemaVersion');
  if (!isString(value.evalRunId) || !isSafeId(value.evalRunId)) problems.push('invalid evalRunId');
  if (!isObject(tool) || !isString(tool.evalVersion) || !isString(tool.rulesetVersion) || !isString(tool.rulesetSha256) || !SHA256.test(tool.rulesetSha256)) {
    problems.push('invalid tool identity');
  }
  if (!isObject(value.requirement) || value.requirement.source !== 'jira' || !isString(value.requirement.sourceId)) problems.push('invalid requirement');
  if (!isObject(subject) || !Array.isArray(subject.roots) || !isString(subject.subjectDigest)
    || !subject.roots.every((root) => isObject(root) && (root.role === 'orchestrator' || root.role === 'product'))) {
    problems.push('invalid subject');
  }
  if (!isObject(manifest) || !Array.isArray(manifest.entries) || !isString(manifest.manifestDigest)
    || !manifest.entries.every((entry) => isObject(entry) && isString(entry.id))) {
    problems.push('invalid evidence manifest');
  }
  if (!isString(value.inputDigest) || !SHA256.test(value.inputDigest)) problems.push('invalid inputDigest');
  if (!Array.isArray(value.checks) || !value.checks.every((check) => isObject(check)
    && isString(check.ruleId) && (EVAL_STATUSES as readonly unknown[]).includes(check.status)
    && (RULE_SCOPES as readonly unknown[]).includes(check.scope) && (EVAL_DIMENSIONS as readonly unknown[]).includes(check.dimension)
    && isStringArray(check.evidenceRefs) && isStringArray(check.requirementIds))) {
    problems.push('invalid checks');
  }
  if (!isObject(value.summaries) || !Array.isArray(value.unsupportedCapabilities) || !isStringArray(value.limitations)) {
    problems.push('invalid summaries, capabilities or limitations');
  }
  if (!Array.isArray(value.approvals) || !value.approvals.every((approval) => isObject(approval)
    && (approval.kind === 'state' || approval.kind === 'event') && isString(approval.gate)
    && (EVAL_STATUSES as readonly unknown[]).includes(approval.status) && isString(approval.reason))) {
    problems.push('invalid approvals');
  }
  if (isString(value.generatedAt)) {
    try {
      parseZonedTimestamp(value.generatedAt, 'generatedAt');
    } catch {
      problems.push('invalid generatedAt');
    }
  } else {
    problems.push('invalid generatedAt');
  }
  return problems;
}

/** Parses a stored result strictly; malformed content is an integrity error, never a partial result. */
export function parseStoredResult(text: string, label: string): EvalResult {
  let value: unknown;
  try {
    value = parseStrictJson(text, label);
  } catch (error: unknown) {
    throw new IntegrityError(label, [error instanceof Error ? error.message : 'invalid JSON']);
  }
  const problems = shapeProblems(value);
  if (problems.length > 0) throw new IntegrityError(label, problems);
  return value as EvalResult;
}

/**
 * Recomputes everything derivable from the stored content. Any disagreement means the result was altered or
 * produced inconsistently; it is reported, never corrected.
 */
export function resultIntegrityProblems(result: EvalResult, storedText?: string): string[] {
  const problems: string[] = [];
  if (storedText !== undefined && serializeResult(result) !== storedText) problems.push('not in canonical serialized form');
  if (computeManifestDigest(result.evidenceManifest.entries) !== result.evidenceManifest.manifestDigest) problems.push('manifestDigest mismatch');
  if (computeSubjectDigest(result.subject.roots) !== result.subject.subjectDigest) problems.push('subjectDigest mismatch');
  const ids = result.checks.map((check) => check.ruleId);
  if (new Set(ids).size !== ids.length) problems.push('duplicate rule results');
  const manifestIds = new Set(result.evidenceManifest.entries.map((entry) => entry.id));
  if (result.checks.some((check) => check.evidenceRefs.some((ref) => !manifestIds.has(ref)))) problems.push('evidence reference outside the manifest');
  if (canonicalJson(summarizeChecks(result.checks, result.unsupportedCapabilities)) !== canonicalJson(result.summaries)) problems.push('summaries do not match checks');
  if (result.tool.rulesetVersion === RULESET_VERSION && result.tool.rulesetSha256 !== computeRulesetDigest()) {
    problems.push('rulesetSha256 does not match the current ruleset of the same version');
  }
  return problems;
}

export function assertResultIntegrity(result: EvalResult, subject: string, storedText?: string): void {
  const problems = resultIntegrityProblems(result, storedText);
  if (problems.length > 0) throw new IntegrityError(subject, problems);
}

/** True when the result was produced by the ruleset currently registered. */
export function matchesCurrentRuleset(result: EvalResult): boolean {
  return result.tool.rulesetVersion === RULESET_VERSION && result.tool.rulesetSha256 === computeRulesetDigest();
}

export type EvidenceDrift = 'unchanged' | 'drifted' | 'missing' | 'new';

export interface DriftReport {
  evidence: { id: string; drift: EvidenceDrift }[];
  subject: { role: string; changed: boolean }[];
  rulesetMatchesCurrent: boolean;
  unchanged: boolean;
}

/** Compares a stored result's evidence and subject with a fresh read-only evaluation of the same inputs. */
export function compareWithCurrent(stored: EvalResult, current: EvalResult): DriftReport {
  const previous = new Map(stored.evidenceManifest.entries.map((entry) => [entry.id, entry]));
  const now = new Map(current.evidenceManifest.entries.map((entry) => [entry.id, entry]));
  const ids = [...new Set([...previous.keys(), ...now.keys()])].sort();
  const evidence = ids.map((id) => {
    const before = previous.get(id);
    const after = now.get(id);
    const drift: EvidenceDrift = !before ? 'new'
      : !after || (after.status === 'missing' && before.status !== 'missing') ? 'missing'
        : before.status === after.status && before.sha256 === after.sha256 ? 'unchanged' : 'drifted';
    return { id, drift };
  });
  const roles = [...new Set([...stored.subject.roots, ...current.subject.roots].map((root) => root.role))].sort();
  const subject = roles.map((role) => ({
    role,
    changed: canonicalJson(stored.subject.roots.find((root) => root.role === role) ?? null)
      !== canonicalJson(current.subject.roots.find((root) => root.role === role) ?? null),
  }));
  const rulesetMatchesCurrent = matchesCurrentRuleset(stored);
  return {
    evidence,
    subject,
    rulesetMatchesCurrent,
    unchanged: rulesetMatchesCurrent && evidence.every((item) => item.drift === 'unchanged') && subject.every((item) => !item.changed),
  };
}
