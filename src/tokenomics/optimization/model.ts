/** Metadata only; no prompts, responses, tool arguments, or user identities. */
export interface ModelConfiguration {
  provider: string | null;
  model: string;
}

export interface ExperimentResult {
  resultId: string;
  reportId: string;
  createdAt: string;
  integrityState?: 'comparable' | 'comparable-with-caveats' | 'not-comparable';
}

export type ComparisonMode = 'legacy' | 'v2';

export interface Experiment {
  experimentId: string;
  comparisonMode?: ComparisonMode;
  name: string;
  description: string;
  baselineId: string;
  target: { type: 'agent' | 'workflow'; name: string };
  category: 'orchestrator-context' | 'agent-instruction' | 'prompt' | 'skill-loading' | 'context-handoff' | 'agent-delegation' | 'redundant-model-calls';
  configurationFingerprints: { before: string | null; after: string | null };
  executionIds: { before: string[]; after: string[] };
  modelConfiguration: ModelConfiguration[];
  workflowScope: string[];
  status: 'draft' | 'running' | 'completed' | 'abandoned';
  createdAt: string;
  results: ExperimentResult[];
  intendedConfigurationChanges?: string[];
}

export interface Reproducibility {
  baselineId: string | null;
  launchSnapshotId: string;
  completionSnapshotId: string;
  launchSnapshotSha256: string;
  completionSnapshotSha256: string;
  startedAt: string;
  endedAt: string;
  finalState: { repositories: { name: string; commit: string; dirty: boolean }[] };
  agentMappingSha256: string | null;
  modelNormalizationSha256: string | null;
  telemetryFile: { name: string; sha256: string };
  testEvidence: { command: string; exitCode: number; passed: number | null; failed: number | null }[];
  acceptance: { met: number; total: number } | null;
  codeReview: { verdict: string; blockingFindings: number } | null;
  delivery: { draftPr: 'created' | 'not-created' | 'unknown'; humanReview: 'pending' | 'approved' | 'rejected'; merge: 'not-merged' | 'merged' };
  approvals: { gate: string; decision: string; waitMs: number | null }[];
  externalBlockers: string[];
}

export interface RunManifest {
  executionId: string;
  reproducibility?: Reproducibility;
  jiraKey: string;
  approvedEquivalentTask?: { approvedBy: string; reason: string };
  workflowStages: string[];
  completedThrough: string | null;
  acceptanceCriteria: string[];
  agentScope: string[];
  startingState: { repositories: { name: string; commit: string; dirty: boolean }[] };
  configurationFingerprint: string | null;
  fileManifestAvailable: boolean;
  modelConfiguration: ModelConfiguration[];
  quality: {
    acceptanceCriteriaCompletion: string | null;
    testResults: string | null;
    codeReviewOutcome: string | null;
    workflowCompletion: string | null;
    humanReviewStatus: string | null;
  } | null;
}

export interface BaselineAnnotation {
  baselineId: string;
  provisional: boolean;
  limitations: string[];
}
