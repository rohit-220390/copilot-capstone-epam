import { computeContentHash } from '../../change-detection/hasher.js';
import { deltaMarkerPrefix, parseDeltaRecord } from '../../change-detection/delta-record.js';
import type { EvaluationContext, RuleEvaluation, RuleEvaluator } from '../evaluate.js';
import { findRequirementMarker, inspectRequirement, type RequirementRecord } from '../evidence/parsers.js';
import { parseStrictJson } from '../util/strict-json.js';
import { missingArtifactOutcome } from '../workflow.js';
import {
  ARTIFACTS,
  loadOwnedArtifact,
  loadRequirement,
  notEvaluated,
  outcome,
  requirementUnavailableReason,
} from './support.js';

const REFS = [ARTIFACTS.requirements];

function hashMatches(record: RequirementRecord): boolean {
  return computeContentHash(record) === record.contentHash;
}

/** The parsed, hash-valid marker record, or the outcome explaining why it cannot be used. */
function markerRecord(context: EvaluationContext): { record: RequirementRecord } | { problem: RuleEvaluation } {
  const state = loadRequirement(context);
  if (state.kind !== 'parsed') return { problem: notEvaluated(context, requirementUnavailableReason(state), REFS) };
  if (state.inspection.record === null) return { problem: notEvaluated(context, 'The requirement marker is incomplete (see REQ-001).', REFS) };
  return { record: state.inspection.record };
}

const req001: RuleEvaluator = (context, rule) => {
  const loaded = loadOwnedArtifact(context, rule, ARTIFACTS.requirements);
  if (!loaded.ok) return loaded.outcome;
  const marker = findRequirementMarker(loaded.text, 'jira', context.requirement.sourceId);
  if (marker.state === 'absent') {
    const missing = missingArtifactOutcome(rule.ownerState, context.workflow);
    return missing.status === 'FAIL'
      ? { ...outcome(context, 'FAIL', 'No marker for the requirement although INGEST is declared complete.', REFS), applicabilityBasis: missing.basis }
      : notEvaluated(context, 'No marker for the requirement in docs/requirements.md.', REFS);
  }
  if (marker.state === 'duplicate') return outcome(context, 'FAIL', 'The requirement marker appears more than once.', REFS);
  if (marker.state === 'unparseable') return notEvaluated(context, 'The requirement marker JSON cannot be parsed.', REFS);
  const { problems } = inspectRequirement(marker.value, 'jira', context.requirement.sourceId);
  return problems.length === 0
    ? outcome(context, 'PASS', 'The requirement marker is present and complete.', REFS)
    : outcome(context, 'FAIL', `The requirement marker is incomplete: ${problems.join('; ')}.`, REFS);
};

const req002: RuleEvaluator = (context) => {
  const marker = markerRecord(context);
  if ('problem' in marker) return marker.problem;
  return hashMatches(marker.record)
    ? outcome(context, 'PASS', 'The stored contentHash matches the title, description and acceptance criteria.', REFS)
    : outcome(context, 'FAIL', 'The stored contentHash does not match the requirement content.', REFS);
};

const req003: RuleEvaluator = (context) => {
  const marker = markerRecord(context);
  if ('problem' in marker) return marker.problem;
  const count = marker.record.acceptanceCriteria.length;
  return count > 0
    ? outcome(context, 'PASS', `${count} acceptance criteria are present.`, REFS)
    : outcome(context, 'FAIL', 'The requirement has no acceptance criteria.', REFS);
};

const nonEmptyString = (value: unknown): value is string => typeof value === 'string' && value !== '';

function sameCriteria(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((criterion, index) => criterion === b[index]);
}

/** REQ-004: the eight-step decision procedure (Revision 3, section 3). Only step 8 can PASS or FAIL. */
const req004: RuleEvaluator = (context) => {
  const snapshotEntry = context.evidence.entries.find((entry) => entry.kind === 'jira-snapshot');
  const refs = [...REFS, ...(snapshotEntry ? [snapshotEntry.id] : [])];
  // Step 1
  if (!snapshotEntry || snapshotEntry.status !== 'present') return notEvaluated(context, 'Step 1: no Jira snapshot was supplied.', refs);
  // Step 2
  let normalized: unknown;
  try {
    const snapshot = parseStrictJson(context.evidence.text(snapshotEntry.id) ?? '', snapshotEntry.path);
    normalized = typeof snapshot === 'object' && snapshot !== null && !Array.isArray(snapshot) ? (snapshot as Record<string, unknown>).normalized : undefined;
  } catch {
    return notEvaluated(context, 'Step 2: the Jira snapshot is not valid JSON.', refs);
  }
  if (typeof normalized !== 'object' || normalized === null || Array.isArray(normalized)) {
    return notEvaluated(context, 'Step 2: the Jira snapshot has no normalized requirement.', refs);
  }
  // Step 3
  const raw = normalized as Record<string, unknown>;
  if (raw.source !== 'jira' || raw.sourceId !== context.requirement.sourceId) {
    return notEvaluated(context, 'Step 3: the snapshot is for a different requirement.', refs);
  }
  const snapshot = inspectRequirement(normalized, 'jira', context.requirement.sourceId).record;
  if (snapshot === null) return notEvaluated(context, 'Step 2: the snapshot normalized requirement fails the shape check.', refs);
  // Step 4
  if (!hashMatches(snapshot)) return notEvaluated(context, 'Step 4: snapshot integrity failed (stored hash does not match its content).', refs);
  // Step 5
  const marker = markerRecord(context);
  if ('problem' in marker || !hashMatches(marker.record)) {
    return notEvaluated(context, 'Step 5: the requirement marker is unavailable or fails REQ-002 integrity.', refs);
  }
  // Step 6
  const fields = [marker.record.version, marker.record.updatedAt, snapshot.version, snapshot.updatedAt];
  if (!fields.every(nonEmptyString)) return notEvaluated(context, 'Step 6: the source version is not established.', refs);
  // Step 7
  if (marker.record.version !== snapshot.version || marker.record.updatedAt !== snapshot.updatedAt) {
    return notEvaluated(context, 'Step 7: different or unestablished source version (exact string comparison).', refs);
  }
  // Step 8
  return marker.record.contentHash === snapshot.contentHash && sameCriteria(marker.record.acceptanceCriteria, snapshot.acceptanceCriteria)
    ? outcome(context, 'PASS', 'Acceptance criteria and content hash match the same Jira source version. Version equality is declared, not authenticated.', refs)
    : outcome(context, 'FAIL', 'Acceptance criteria differ from the same Jira source version.', refs);
};

const req005: RuleEvaluator = (context) => {
  const marker = markerRecord(context);
  if ('problem' in marker) return marker.problem;
  const text = context.evidence.text(ARTIFACTS.requirements) ?? '';
  if (!text.includes(deltaMarkerPrefix('jira', context.requirement.sourceId))) {
    return notEvaluated(context, 'No requirement-delta record exists for the requirement.', REFS);
  }
  const delta = parseDeltaRecord(text, 'jira', context.requirement.sourceId);
  if (!delta) return notEvaluated(context, 'The requirement-delta record cannot be parsed.', REFS);
  return delta.toHash === marker.record.contentHash
    ? outcome(context, 'PASS', 'The requirement-delta record describes the current requirement content.', REFS)
    : outcome(context, 'FAIL', 'The requirement-delta toHash differs from the requirement contentHash.', REFS);
};

export const requirementAnalystEvaluators: Readonly<Record<string, RuleEvaluator>> = {
  'REQ-001': req001,
  'REQ-002': req002,
  'REQ-003': req003,
  'REQ-004': req004,
  'REQ-005': req005,
};
