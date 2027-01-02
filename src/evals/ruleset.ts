import {
  CODE_REVIEW_AREAS,
  MANDATORY_VERIFICATION_KINDS,
  type EvidenceBasis,
  type EvidenceKind,
  type EvalDimension,
  type RuleMetadata,
  type RuleScope,
  type UnsupportedCapability,
} from './model.js';
import { canonicalDigest } from './util/canonical.js';
import { EVENT_GATES, STATE_GATES, type WorkflowState } from './workflow.js';

export const RULESET_SCHEMA_VERSION = 1;
/** Bump on any rule addition, removal or version change (enforced by the ruleset lock test). */
export const RULESET_VERSION = '1.1.0';

const OBSERVED_ARTIFACTS: readonly EvidenceKind[] = [
  'requirements', 'architecture', 'design-review', 'impl-plan', 'documentation-map', 'test-traceability', 'changelog', 'docs-markdown',
];

function rule(
  id: string,
  title: string,
  scope: RuleScope,
  dimension: EvalDimension,
  ownerState: WorkflowState | null,
  evidenceKinds: readonly EvidenceKind[],
  evidenceBasis: EvidenceBasis,
  parameters: Readonly<Record<string, unknown>> = {},
): RuleMetadata {
  return { id, version: 1, title, scope, dimension, ownerState, evidenceKinds, evidenceBasis, parameters };
}

export const RULES: readonly RuleMetadata[] = [
  rule('REQ-001', 'Requirement marker present and complete', 'requirement-analyst', 'completeness', 'INGEST', ['requirements'], 'observed'),
  rule('REQ-002', 'Requirement content hash integrity', 'requirement-analyst', 'correctness', 'INGEST', ['requirements'], 'observed'),
  rule('REQ-003', 'Acceptance criteria present', 'requirement-analyst', 'completeness', 'INGEST', ['requirements'], 'observed'),
  rule('REQ-004', 'Acceptance criteria match the same Jira source version', 'requirement-analyst', 'instruction-adherence', 'INGEST',
    ['requirements', 'jira-snapshot'], 'mixed', { versionFields: ['version', 'updatedAt'], versionComparison: 'exact-string' }),
  rule('REQ-005', 'Requirement delta record consistent', 'requirement-analyst', 'requirement-traceability', 'INGEST', ['requirements'], 'observed'),

  rule('ARC-001', 'Architecture has H1 and required sections', 'architecture', 'artifact-quality', 'ARCHITECTURE', ['architecture'], 'observed', {
    headingLevel: 2,
    matching: 'exact-after-normalization',
    requiredSections: [
      { section: 'System Overview', aliases: ['system overview'] },
      { section: 'Component Architecture', aliases: ['component architecture', 'components, interfaces, and dependencies'] },
      { section: 'Data Flow', aliases: ['data flow'] },
      { section: 'Integration Architecture', aliases: ['integration architecture'] },
      { section: 'Technology Decisions', aliases: ['technology decisions'] },
      { section: 'Security Architecture', aliases: ['security architecture'] },
      { section: 'Error Handling Strategy', aliases: ['error handling strategy'] },
    ],
  }),
  rule('ARC-002', 'Architecture cites the requirement', 'architecture', 'requirement-traceability', 'ARCHITECTURE', ['architecture'], 'observed'),

  rule('DRV-001', 'Design review findings are well formed', 'design-review', 'artifact-quality', 'DESIGN_REVIEW', ['design-review'], 'observed', {
    types: ['Risk', 'Gap', 'Decision'],
    severities: ['Blocking', 'High', 'Medium', 'Low'],
    requiredFields: ['Type', 'Severity', 'Description', 'Recommendation', 'Requirement Reference'],
  }),
  rule('DRV-002', 'Design review findings cite the requirement', 'design-review', 'requirement-traceability', 'DESIGN_REVIEW', ['design-review'], 'observed'),
  rule('DRV-003', 'No unresolved Blocking findings', 'design-review', 'workflow-compliance', 'DESIGN_REVIEW', ['design-review'], 'observed', {
    severities: ['Blocking', 'High', 'Medium', 'Low'],
    blockingSeverity: 'Blocking',
    resolvedDisposition: 'Resolved',
  }),

  rule('PLN-001', 'Plan tasks are well formed', 'planning', 'artifact-quality', 'PLAN', ['impl-plan'], 'observed', {
    requiredFields: ['Dependencies', 'Requirement Reference', 'Acceptance Criteria', 'Complexity'],
    complexities: ['Low', 'Medium', 'High'],
  }),
  rule('PLN-002', 'Task dependencies exist and are acyclic', 'planning', 'handoff-consistency', 'PLAN', ['impl-plan'], 'observed'),
  rule('PLN-003', 'Plan cites only existing design review findings', 'planning', 'handoff-consistency', 'PLAN', ['impl-plan', 'design-review'], 'observed'),
  rule('PLN-004', 'Plan tasks cite the requirement', 'planning', 'requirement-traceability', 'PLAN', ['impl-plan'], 'observed'),

  rule('IMP-001', 'Planned task files exist in the product repository', 'implementation', 'completeness', 'IMPLEMENT', ['impl-plan', 'product-file', 'referenced-file'], 'observed'),

  rule('DOC-001', 'Documentation map covers the requirement', 'documentation', 'requirement-traceability', 'IMPLEMENT', ['documentation-map'], 'observed'),
  rule('DOC-002', 'Mapped artifacts exist', 'documentation', 'handoff-consistency', 'IMPLEMENT', ['documentation-map', 'referenced-file', 'product-file'], 'observed'),
  rule('DOC-003', 'Documentation has H1 and resolvable internal links', 'documentation', 'artifact-quality', 'IMPLEMENT', ['docs-markdown', 'referenced-file', 'product-file'], 'observed'),
  rule('DOC-004', 'Every acceptance criterion is mapped to a test exactly once', 'documentation', 'completeness', 'IMPLEMENT', ['test-traceability', 'requirements'], 'observed'),
  rule('DOC-005', 'Traceability hash matches the requirement', 'documentation', 'requirement-traceability', 'IMPLEMENT', ['test-traceability', 'requirements'], 'observed'),
  rule('DOC-006', 'Linked acceptance tests exist', 'documentation', 'verification-quality', 'IMPLEMENT', ['test-traceability', 'referenced-file', 'product-file'], 'observed'),

  rule('TST-001', 'Current verification outcomes', 'test-verification', 'correctness', 'TEST', ['evidence-input'], 'declared'),
  rule('TST-002', 'Mandatory verification categories present', 'test-verification', 'verification-quality', 'TEST', ['evidence-input'], 'declared', {
    mandatoryKinds: MANDATORY_VERIFICATION_KINDS,
  }),
  rule('TST-003', 'Verification evidence bound to the current state', 'test-verification', 'verification-quality', 'TEST', ['evidence-input'], 'declared'),

  rule('CRV-001', 'Code review verdict and all areas present', 'code-review', 'completeness', 'CODE_REVIEW', ['evidence-input'], 'declared', {
    areas: CODE_REVIEW_AREAS,
  }),
  rule('CRV-002', 'A failed review area requires a Block verdict', 'code-review', 'instruction-adherence', 'CODE_REVIEW', ['evidence-input'], 'declared', {
    failedAreaRequiresVerdict: 'Block',
  }),

  rule('PRA-001', 'Changelog entry heading cites the requirement', 'pr', 'requirement-traceability', 'PR_READY', ['changelog'], 'observed', {
    entryRegionMarker: '<!-- Entries added by the PR Agent -->',
    entryHeadingPattern: '^## \\[[^\\]]+\\]',
    idLocations: ['entry-heading', 'entry-subheading'],
  }),
  rule('PRA-002', 'Draft pull request created', 'pr', 'completeness', 'PR_READY', ['evidence-input'], 'declared'),

  rule('ORC-001', 'Human approval gates', 'sdlc-orchestrator', 'human-approval-compliance', null, ['evidence-input'], 'declared', {
    stateGates: STATE_GATES,
    eventGates: EVENT_GATES,
    trustStatus: {
      'independently-verified-human': 'PASS',
      'declared-human': 'PARTIAL',
      'system-recorded': 'PARTIAL',
      'self-declared': 'PARTIAL',
    },
  }),

  rule('REP-001', 'No secret-like content in evaluated artifacts', 'repository', 'artifact-quality', null, OBSERVED_ARTIFACTS, 'observed'),
];

export const UNSUPPORTED_CAPABILITIES: readonly UnsupportedCapability[] = [
  { id: 'UC-DEFECT-GROUND-TRUTH', dimension: 'defect-detection', scope: null, reason: 'No labelled or seeded defect ground truth exists.', decisionRef: 'C14' },
  { id: 'UC-WORKFLOW-STATE-ORDER', dimension: 'workflow-compliance', scope: 'sdlc-orchestrator', reason: 'Workflow state transitions and ownership are not instrumented.', decisionRef: 'D3, C5' },
  { id: 'UC-APPROVAL-AUTHENTICATION', dimension: 'human-approval-compliance', scope: 'sdlc-orchestrator', reason: 'No mechanism independently verifies human approvals; source declarations are not authenticated.', decisionRef: 'C4, D3' },
  { id: 'UC-IMPLEMENTATION-GATE-TRIGGER', dimension: 'human-approval-compliance', scope: 'sdlc-orchestrator', reason: 'Triggering of the event-based IMPLEMENTATION gate is not instrumented.', decisionRef: 'D3' },
  { id: 'UC-IMPLEMENTATION-EVENT-CORRELATION', dimension: 'human-approval-compliance', scope: 'sdlc-orchestrator', reason: 'Approval records cannot be correlated to individual production-change proposals; compliance per proposal is not established.', decisionRef: 'D3' },
  { id: 'UC-GATE-ITERATION-CORRELATION', dimension: 'human-approval-compliance', scope: 'sdlc-orchestrator', reason: 'State gate records are not correlated to rework iterations; the latest record is assumed to govern the current progression.', decisionRef: 'D3' },
  { id: 'UC-EDIT-SCOPE', dimension: 'instruction-adherence', scope: null, reason: 'Per-agent file edits are not recorded.', decisionRef: 'D3' },
  { id: 'UC-VERIFICATION-OBSERVATION', dimension: 'verification-quality', scope: 'test-verification', reason: 'Evals does not run verification; verification results are declared.', decisionRef: 'D1' },
  { id: 'UC-SEMANTIC-CORRECTNESS', dimension: 'correctness', scope: null, reason: 'Whether the design or code satisfies the requirement intent needs semantic judgement.', decisionRef: 'D13' },
  { id: 'UC-SEMANTIC-CONSISTENCY', dimension: 'handoff-consistency', scope: null, reason: 'Consistency of meaning across artifacts needs semantic judgement.', decisionRef: 'D13' },
  { id: 'UC-PROSE-QUALITY', dimension: 'artifact-quality', scope: null, reason: 'Clarity and readability need semantic judgement.', decisionRef: 'D13' },
  { id: 'UC-HISTORICAL', dimension: null, scope: null, reason: 'Historical baseline evaluation is deferred.', decisionRef: 'D12' },
];

export function findRule(id: string): RuleMetadata | undefined {
  return RULES.find((candidate) => candidate.id === id);
}

/** Digest over every behaviour-relevant registry field, independent of declaration order. */
export function computeRulesetDigest(rules: readonly RuleMetadata[] = RULES, rulesetVersion: string = RULESET_VERSION): string {
  const sorted = [...rules]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(({ id, version, scope, dimension, ownerState, evidenceKinds, evidenceBasis, parameters }) => ({
      id, version, scope, dimension, ownerState, evidenceKinds, evidenceBasis, parameters,
    }));
  return canonicalDigest({ schemaVersion: RULESET_SCHEMA_VERSION, rulesetVersion, rules: sorted });
}
