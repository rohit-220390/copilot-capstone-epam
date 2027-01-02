import {
  EVAL_RESULT_SCHEMA_VERSION,
  EVAL_TOOL_VERSION,
  type EvalResult,
  type ManifestEntry,
} from './model.js';
import { RULESET_VERSION, computeRulesetDigest } from './ruleset.js';
import { createEvaluationContext, evaluate } from './evaluate.js';
import { prepareEvidence } from './evidence/prepare.js';
import { assertSubjectStable, captureSubject, computeSubjectDigest, resolveEvidenceRoot } from './evidence/roots.js';
import type { InputFileRequest } from './evidence/manifest.js';
import { RULE_EVALUATORS } from './rules/index.js';
import { assessApprovals } from './rules/sdlc-orchestrator.js';
import { canonicalDigest } from './util/canonical.js';
import { assertSafeId } from './util/safe-id.js';

export interface RunOptions {
  orchestratorRoot: string;
  sourceId: string;
  productRoot?: string | null;
  evidenceFile?: string | null;
  jiraSnapshotFile?: string | null;
  executionId?: string | null;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
}

/** Digest of every run option that affects evaluation: requirement, execution ID, product root presence and input bytes. */
export function computeInputDigest(options: {
  sourceId: string;
  executionId: string | null;
  productRootSupplied: boolean;
  entries: readonly ManifestEntry[];
}): string {
  const inputs = options.entries
    .filter((entry) => entry.root === 'input')
    .map((entry) => ({ kind: entry.kind, sha256: entry.sha256 }))
    .sort((a, b) => a.kind.localeCompare(b.kind));
  return canonicalDigest({ sourceId: options.sourceId, executionId: options.executionId, productRootSupplied: options.productRootSupplied, inputs });
}

/** Identity used for reuse: the same engine, ruleset, subject, evidence and inputs produce the same key. */
export function computeEvaluationKey(result: Pick<EvalResult, 'tool' | 'subject' | 'evidenceManifest' | 'inputDigest'>): string {
  return canonicalDigest({
    evalVersion: result.tool.evalVersion,
    rulesetSha256: result.tool.rulesetSha256,
    subjectDigest: result.subject.subjectDigest,
    manifestDigest: result.evidenceManifest.manifestDigest,
    inputDigest: result.inputDigest,
  });
}

/** `eval-<sourceId>-<yyyyMMddTHHmmssZ>-<first 6 hex of the evaluation key>`: deterministic for a given time and identity. */
export function buildEvalRunId(sourceId: string, generatedAt: string, evaluationKey: string): string {
  const stamp = generatedAt.replace(/\.\d+Z$/, 'Z').replace(/[-:]/g, '');
  return assertSafeId(`eval-${sourceId}-${stamp}-${evaluationKey.slice(0, 6)}`, 'evalRunId');
}

/**
 * Runs a complete read-only evaluation and assembles the result. The subject is captured before evidence is
 * read and again after evaluation; any change aborts the run before anything could be persisted.
 */
export function runEvaluation(options: RunOptions): EvalResult {
  const orchestrator = resolveEvidenceRoot('orchestrator', options.orchestratorRoot);
  const product = options.productRoot ? resolveEvidenceRoot('product', options.productRoot) : null;
  const roots = product ? [orchestrator, product] : [orchestrator];
  const before = captureSubject(roots);

  const inputs: InputFileRequest[] = [
    ...(options.evidenceFile ? [{ filePath: options.evidenceFile, kind: 'evidence-input' as const }] : []),
    ...(options.jiraSnapshotFile ? [{ filePath: options.jiraSnapshotFile, kind: 'jira-snapshot' as const }] : []),
  ];
  const prepared = prepareEvidence({ orchestrator, product, inputs });
  const context = createEvaluationContext({
    sourceId: options.sourceId,
    evidence: prepared.collection,
    subject: before,
    productRootSupplied: product !== null,
    executionId: options.executionId ?? null,
    references: prepared.references,
  });
  const engine = evaluate(context, { evaluators: RULE_EVALUATORS });
  const approvals = assessApprovals(context);

  assertSubjectStable(before, captureSubject(roots));

  const generatedAt = (options.now?.() ?? new Date()).toISOString();
  const tool = { evalVersion: EVAL_TOOL_VERSION, rulesetVersion: RULESET_VERSION, rulesetSha256: computeRulesetDigest() };
  const subject = { roots: before, subjectDigest: computeSubjectDigest(before) };
  const evidenceManifest = engine.evidenceManifest;
  const inputDigest = computeInputDigest({
    sourceId: options.sourceId,
    executionId: engine.executionId?.value ?? null,
    productRootSupplied: product !== null,
    entries: evidenceManifest.entries,
  });
  const evalRunId = buildEvalRunId(options.sourceId, generatedAt, computeEvaluationKey({ tool, subject, evidenceManifest, inputDigest }));
  return {
    schemaVersion: EVAL_RESULT_SCHEMA_VERSION,
    evalRunId,
    generatedAt,
    tool,
    requirement: engine.requirement,
    executionId: engine.executionId,
    declaredWorkflow: engine.declaredWorkflow,
    subject,
    evidenceManifest,
    inputDigest,
    checks: engine.checks,
    summaries: engine.summaries,
    approvals,
    unsupportedCapabilities: engine.unsupportedCapabilities,
    limitations: engine.limitations,
  };
}
