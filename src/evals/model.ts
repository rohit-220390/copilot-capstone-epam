import type {
  ApplicabilityBasis,
  EventGate,
  GatePhase,
  StateGate,
  WorkflowState,
} from './workflow.js';

export const EVAL_RESULT_SCHEMA_VERSION = 1;
export const EVAL_EVIDENCE_SCHEMA_VERSION = 1;
/** Version of the Evals engine; a change prevents reuse of results produced by another version. */
export const EVAL_TOOL_VERSION = '1.0.0';

export const EVAL_STATUSES = ['PASS', 'FAIL', 'PARTIAL', 'NOT_EVALUATED', 'NOT_APPLICABLE'] as const;
export type EvalStatus = (typeof EVAL_STATUSES)[number];
export type ItemStatus = Exclude<EvalStatus, 'NOT_APPLICABLE'>;

export const EVAL_DIMENSIONS = [
  'correctness', 'completeness', 'requirement-traceability', 'instruction-adherence',
  'artifact-quality', 'handoff-consistency', 'verification-quality',
  'defect-detection', 'workflow-compliance', 'human-approval-compliance',
] as const;
export type EvalDimension = (typeof EVAL_DIMENSIONS)[number];

/** The nine functional SDLC agents; the orchestrator is a separate role. */
export const FUNCTIONAL_AGENTS = [
  'requirement-analyst', 'architecture', 'design-review', 'planning', 'implementation',
  'documentation', 'test-verification', 'code-review', 'pr',
] as const;
export type FunctionalAgentId = (typeof FUNCTIONAL_AGENTS)[number];
export type OrchestratorRole = 'sdlc-orchestrator';
export type RuleScope = FunctionalAgentId | OrchestratorRole | 'repository';
export const RULE_SCOPES: readonly RuleScope[] = [...FUNCTIONAL_AGENTS, 'sdlc-orchestrator', 'repository'];

export type EvidenceKind =
  | 'requirements' | 'architecture' | 'design-review' | 'impl-plan' | 'documentation-map'
  | 'test-traceability' | 'changelog' | 'docs-markdown' | 'product-file' | 'referenced-file'
  | 'jira-snapshot' | 'evidence-input';

/** observed = derived from bytes Evals read and hashed in this run; declared = supplied claims. */
export type EvidenceBasis = 'observed' | 'declared' | 'mixed';
export type Freshness = 'current' | 'stale' | 'unbound' | 'root-not-supplied';

export type RootRole = 'orchestrator' | 'product' | 'input';
export type SubjectRootRole = Exclude<RootRole, 'input'>;

export const CODE_REVIEW_AREAS = [
  'correctness', 'security', 'error-handling', 'test-coverage', 'code-clarity', 'dry', 'dependency-safety',
] as const;
export type CodeReviewArea = (typeof CODE_REVIEW_AREAS)[number];

export const VERIFICATION_KINDS = [
  'unit-tests', 'integration-tests', 'security-tests', 'secret-scan',
  'documentation-quality', 'typecheck', 'build', 'other',
] as const;
export type VerificationKind = (typeof VERIFICATION_KINDS)[number];

/** Categories the test-verification agent must cover ("Verification must cover: ..."). */
export const MANDATORY_VERIFICATION_KINDS: readonly VerificationKind[] = ['unit-tests', 'documentation-quality', 'secret-scan'];

/** Registry entry. The evaluation function is attached per rule when rules are implemented. */
export interface RuleMetadata {
  id: string;
  version: number;
  title: string;
  scope: RuleScope;
  dimension: EvalDimension;
  ownerState: WorkflowState | null;
  evidenceKinds: readonly EvidenceKind[];
  evidenceBasis: EvidenceBasis;
  parameters: Readonly<Record<string, unknown>>;
}

export interface CheckItem {
  id: string;
  status: ItemStatus;
  reason: string;
  freshness?: Freshness;
}

export interface RuleOutcome {
  status: EvalStatus;
  reason: string;
  evidenceRefs: string[];
  requirementIds: string[];
  items?: CheckItem[];
}

export interface CheckResult extends RuleOutcome {
  ruleId: string;
  ruleVersion: number;
  scope: RuleScope;
  dimension: EvalDimension;
  method: 'deterministic';
  evidenceBasis: EvidenceBasis;
  applicabilityBasis: ApplicabilityBasis | null;
}

/** `forbidden`: the path is a protected or sensitive location and was never read. */
export type ManifestEntryStatus = 'present' | 'missing' | 'outside-root' | 'unreadable' | 'forbidden' | 'parse-failed';

export interface ManifestEntry {
  /** `${root}:${path}` */
  id: string;
  root: RootRole;
  /** Root-relative POSIX path; basename only for supplied input files. */
  path: string;
  kind: EvidenceKind;
  basis: Exclude<EvidenceBasis, 'mixed'>;
  status: ManifestEntryStatus;
  sha256: string | null;
  bytes: number | null;
}

export interface SubjectRoot {
  role: SubjectRootRole;
  /** Digest of the absolute root path; the path itself is never persisted. */
  locationSha256: string;
  gitHead: string | null;
  dirty: boolean | null;
  worktreeFingerprint: string | null;
}

export interface Ratio {
  numerator: number;
  denominator: number;
  value: number | null;
}

export interface Summary {
  registeredChecks: number;
  counts: Record<EvalStatus, number>;
  evaluated: number;
  applicable: number;
  /** Share of evaluated checks that passed. Not an overall AI quality score. */
  deterministicPassRate: Ratio;
  evaluationCoverage: Ratio;
  /** null when no checks are registered for this group. */
  status: EvalStatus | null;
}

export type SupportLevel = 'supported' | 'partially-supported' | 'unsupported';

export interface DimensionSummary extends Summary {
  support: SupportLevel;
}

export interface UnsupportedCapability {
  id: string;
  /** null when the limitation spans every dimension. */
  dimension: EvalDimension | null;
  scope: RuleScope | null;
  reason: string;
  decisionRef: string;
}

export type ApprovalSourceDeclaration = 'human-recorded' | 'system-recorded' | 'self-declared';
export type ApprovalTrust = 'independently-verified-human' | 'declared-human' | 'system-recorded' | 'self-declared';

export interface StateGateAssessment {
  kind: 'state';
  gate: StateGate;
  trigger: WorkflowState;
  successor: WorkflowState;
  phase: GatePhase;
  latestRecordId: string | null;
  recordCount: number;
  decision: 'approved' | 'rejected' | null;
  declaredSource: ApprovalSourceDeclaration | null;
  trust: ApprovalTrust | null;
  status: EvalStatus;
  reason: string;
  applicabilityBasis: ApplicabilityBasis | null;
}

/** Event gates expose record counts only: records cannot be correlated to individual events in V1. */
export interface EventGateAssessment {
  kind: 'event';
  gate: EventGate;
  correlation: 'unavailable';
  approvedRecords: number;
  rejectedRecords: number;
  declaredSources: ApprovalSourceDeclaration[];
  status: 'PARTIAL' | 'NOT_EVALUATED';
  reason: string;
}

export type ApprovalAssessment = StateGateAssessment | EventGateAssessment;

export interface EvalResult {
  schemaVersion: typeof EVAL_RESULT_SCHEMA_VERSION;
  evalRunId: string;
  generatedAt: string;
  tool: { evalVersion: string; rulesetVersion: string; rulesetSha256: string };
  requirement: { source: 'jira'; sourceId: string };
  executionId: { value: string; provenance: 'cli' | 'evidence-input' } | null;
  declaredWorkflow: { completedThrough: WorkflowState; provenance: string } | null;
  subject: { roots: SubjectRoot[]; subjectDigest: string };
  evidenceManifest: { entries: ManifestEntry[]; manifestDigest: string };
  inputDigest: string;
  checks: CheckResult[];
  summaries: {
    overall: Summary;
    byScope: Record<RuleScope, Summary>;
    byDimension: Record<EvalDimension, DimensionSummary>;
  };
  approvals: ApprovalAssessment[];
  unsupportedCapabilities: UnsupportedCapability[];
  limitations: string[];
}

export interface EvalIndexEntry {
  evalRunId: string;
  generatedAt: string;
  sourceId: string;
  evalVersion: string;
  rulesetSha256: string;
  subjectDigest: string;
  manifestDigest: string;
  inputDigest: string;
  resultSha256: string;
  status: EvalStatus | null;
  deterministicPassRate: number | null;
  evaluationCoverage: number | null;
}
