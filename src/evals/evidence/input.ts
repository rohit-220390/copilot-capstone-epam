import {
  CODE_REVIEW_AREAS,
  EVAL_EVIDENCE_SCHEMA_VERSION,
  VERIFICATION_KINDS,
  type ApprovalSourceDeclaration,
  type CodeReviewArea,
  type VerificationKind,
} from '../model.js';
import { parseStrictJson } from '../util/strict-json.js';
import { assertSafeId } from '../util/safe-id.js';
import { assertSafeText } from '../util/sanitize.js';
import { parseZonedTimestamp } from '../util/timestamp.js';
import { isApprovalGate, parseCompletedThrough, type ApprovalGate, type DeclaredWorkflow } from '../workflow.js';

export interface VerificationRecord {
  id: string;
  kind: VerificationKind;
  root: 'orchestrator' | 'product';
  command: string | null;
  outcome: 'pass' | 'fail';
  exitCode: number | null;
  passed: number | null;
  failed: number | null;
  worktreeFingerprint?: string;
  recordedAt: string;
  provenance: string;
}

export interface CodeReviewRecord {
  verdict: 'Approve' | 'Request Changes' | 'Block';
  areas: { area: CodeReviewArea; status: 'Pass' | 'Concern' | 'Fail' }[];
  provenance: string;
}

export interface ApprovalRecord {
  id: string;
  gate: ApprovalGate;
  decision: 'approved' | 'rejected';
  source: ApprovalSourceDeclaration;
  recordedAt: string;
  provenance: string;
}

export interface DeliveryRecord {
  draftPr: 'created' | 'not-created';
  prReference?: string;
  provenance: string;
}

/** Declared evidence supplied to Evals. Every claim carries provenance; none is authenticated. */
export interface EvalEvidenceInput {
  schemaVersion: typeof EVAL_EVIDENCE_SCHEMA_VERSION;
  requirement: { source: 'jira'; sourceId: string };
  executionId?: string;
  workflow?: DeclaredWorkflow;
  verification?: VerificationRecord[];
  codeReview?: CodeReviewRecord;
  approvals?: ApprovalRecord[];
  delivery?: DeliveryRecord;
}

const JIRA_KEY = /^[A-Z][A-Z0-9_]*-[1-9]\d*$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;

export function isJiraKey(value: unknown): value is string {
  return typeof value === 'string' && JIRA_KEY.test(value);
}

function object(value: unknown, label: string, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!required.includes(key) && !optional.includes(key)) throw new Error(`Unexpected field ${label}.${key}.`);
  }
  for (const key of required) {
    if (!Object.hasOwn(record, key)) throw new Error(`Missing field ${label}.${key}.`);
  }
  return record;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new Error(`${label} must be one of: ${allowed.join(', ')}.`);
  }
  return value as T;
}

function array(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  return value;
}

function nullableInteger(value: unknown, label: string, nonnegative: boolean): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || (nonnegative && value < 0)) {
    throw new Error(`${label} must be ${nonnegative ? 'a non-negative integer' : 'an integer'} or null.`);
  }
  return value;
}

function timestamp(value: unknown, label: string): string {
  parseZonedTimestamp(value, label);
  return value as string;
}

function assertUniqueIds(items: readonly { id: string }[], label: string): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) throw new Error(`${label} contains duplicate id "${item.id}".`);
    seen.add(item.id);
  }
}

function parseVerification(value: unknown, index: number): VerificationRecord {
  const label = `verification[${index}]`;
  const item = object(value, label, ['id', 'kind', 'root', 'command', 'outcome', 'exitCode', 'passed', 'failed', 'recordedAt', 'provenance'], ['worktreeFingerprint']);
  const record: VerificationRecord = {
    id: assertSafeId(item.id, `${label}.id`),
    kind: oneOf(item.kind, VERIFICATION_KINDS, `${label}.kind`),
    root: oneOf(item.root, ['orchestrator', 'product'] as const, `${label}.root`),
    command: item.command === null ? null : assertSafeText(item.command, `${label}.command`),
    outcome: oneOf(item.outcome, ['pass', 'fail'] as const, `${label}.outcome`),
    exitCode: nullableInteger(item.exitCode, `${label}.exitCode`, false),
    passed: nullableInteger(item.passed, `${label}.passed`, true),
    failed: nullableInteger(item.failed, `${label}.failed`, true),
    recordedAt: timestamp(item.recordedAt, `${label}.recordedAt`),
    provenance: assertSafeText(item.provenance, `${label}.provenance`),
  };
  if (item.worktreeFingerprint !== undefined) {
    if (typeof item.worktreeFingerprint !== 'string' || !FINGERPRINT.test(item.worktreeFingerprint)) {
      throw new Error(`${label}.worktreeFingerprint must be a 64-character lowercase hex SHA-256.`);
    }
    record.worktreeFingerprint = item.worktreeFingerprint;
  }
  if (record.outcome === 'pass' && ((record.exitCode !== null && record.exitCode !== 0) || (record.failed !== null && record.failed > 0))) {
    throw new Error(`${label} declares outcome "pass" but reports a non-zero exit code or failed tests.`);
  }
  return record;
}

function parseCodeReview(value: unknown): CodeReviewRecord {
  const review = object(value, 'codeReview', ['verdict', 'areas', 'provenance']);
  const areas = array(review.areas, 'codeReview.areas').map((entry, index) => {
    const area = object(entry, `codeReview.areas[${index}]`, ['area', 'status']);
    return {
      area: oneOf(area.area, CODE_REVIEW_AREAS, `codeReview.areas[${index}].area`),
      status: oneOf(area.status, ['Pass', 'Concern', 'Fail'] as const, `codeReview.areas[${index}].status`),
    };
  });
  if (new Set(areas.map((area) => area.area)).size !== areas.length) throw new Error('codeReview.areas contains a duplicate area.');
  return {
    verdict: oneOf(review.verdict, ['Approve', 'Request Changes', 'Block'] as const, 'codeReview.verdict'),
    areas,
    provenance: assertSafeText(review.provenance, 'codeReview.provenance'),
  };
}

function parseApproval(value: unknown, index: number): ApprovalRecord {
  const label = `approvals[${index}]`;
  const item = object(value, label, ['id', 'gate', 'decision', 'source', 'recordedAt', 'provenance']);
  if (!isApprovalGate(item.gate)) throw new Error(`${label}.gate must be one of: REQUIREMENTS_APPROVAL, DESIGN_APPROVAL, PLAN_APPROVAL, PR, IMPLEMENTATION.`);
  return {
    id: assertSafeId(item.id, `${label}.id`),
    gate: item.gate,
    decision: oneOf(item.decision, ['approved', 'rejected'] as const, `${label}.decision`),
    source: oneOf(item.source, ['human-recorded', 'system-recorded', 'self-declared'] as const, `${label}.source`),
    recordedAt: timestamp(item.recordedAt, `${label}.recordedAt`),
    provenance: assertSafeText(item.provenance, `${label}.provenance`),
  };
}

function parseDelivery(value: unknown): DeliveryRecord {
  const delivery = object(value, 'delivery', ['draftPr', 'provenance'], ['prReference']);
  const record: DeliveryRecord = {
    draftPr: oneOf(delivery.draftPr, ['created', 'not-created'] as const, 'delivery.draftPr'),
    provenance: assertSafeText(delivery.provenance, 'delivery.provenance'),
  };
  if (delivery.prReference !== undefined) record.prReference = assertSafeText(delivery.prReference, 'delivery.prReference');
  return record;
}

/** Validates an Evals evidence input object; any unknown, contradictory or sensitive content is rejected. */
export function parseEvidenceInput(value: unknown): EvalEvidenceInput {
  const input = object(value, 'evidence', ['schemaVersion', 'requirement'], ['executionId', 'workflow', 'verification', 'codeReview', 'approvals', 'delivery']);
  if (input.schemaVersion !== EVAL_EVIDENCE_SCHEMA_VERSION) throw new Error(`evidence.schemaVersion must be ${EVAL_EVIDENCE_SCHEMA_VERSION}.`);
  const requirement = object(input.requirement, 'requirement', ['source', 'sourceId']);
  if (requirement.source !== 'jira') throw new Error('requirement.source must be "jira".');
  if (!isJiraKey(requirement.sourceId)) {
    throw new Error('requirement.sourceId must be a Jira issue key such as ABC-123.');
  }
  const result: EvalEvidenceInput = {
    schemaVersion: EVAL_EVIDENCE_SCHEMA_VERSION,
    requirement: { source: 'jira', sourceId: requirement.sourceId },
  };
  if (input.executionId !== undefined) result.executionId = assertSafeId(input.executionId, 'executionId');
  if (input.workflow !== undefined) {
    const workflow = object(input.workflow, 'workflow', ['completedThrough', 'provenance']);
    result.workflow = {
      completedThrough: parseCompletedThrough(workflow.completedThrough, 'workflow.completedThrough'),
      provenance: assertSafeText(workflow.provenance, 'workflow.provenance'),
    };
  }
  if (input.verification !== undefined) {
    result.verification = array(input.verification, 'verification').map(parseVerification);
    assertUniqueIds(result.verification, 'verification');
  }
  if (input.codeReview !== undefined) result.codeReview = parseCodeReview(input.codeReview);
  if (input.approvals !== undefined) {
    result.approvals = array(input.approvals, 'approvals').map(parseApproval);
    assertUniqueIds(result.approvals, 'approvals');
  }
  if (input.delivery !== undefined) result.delivery = parseDelivery(input.delivery);
  return result;
}

export function parseEvidenceInputText(text: string, label: string): EvalEvidenceInput {
  return parseEvidenceInput(parseStrictJson(text, label));
}

/** Cross-checks declared identity against the run; returns the execution ID with its provenance, if any. */
export function reconcileRunIdentity(
  input: EvalEvidenceInput | null,
  run: { sourceId: string; executionId: string | null },
): { value: string; provenance: 'cli' | 'evidence-input' } | null {
  if (input && input.requirement.sourceId !== run.sourceId) {
    throw new Error(`Evidence is for ${input.requirement.sourceId}, but the run evaluates ${run.sourceId}.`);
  }
  const declared = input?.executionId ?? null;
  if (run.executionId !== null && declared !== null && run.executionId !== declared) {
    throw new Error('The --execution-id value does not match evidence.executionId.');
  }
  if (run.executionId !== null) return { value: assertSafeId(run.executionId, 'executionId'), provenance: 'cli' };
  return declared === null ? null : { value: declared, provenance: 'evidence-input' };
}
