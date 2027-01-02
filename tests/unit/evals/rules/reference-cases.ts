import { canonicalDigest } from '../../../../src/evals/util/canonical.js';
import type { CheckResult } from '../../../../src/evals/model.js';
import {
  ID, ORCHESTRATOR_FINGERPRINT, STALE_FINGERPRINT, completeFixture, designReviewDoc, drBlock, evidenceInput, planDoc,
  requirementRecord, requirementsDoc, runAll, taskBlock, traceabilityDoc, type Fixture,
} from './harness.js';

function verification(id: string, kind: string, outcome: 'pass' | 'fail', fingerprint: string): Record<string, unknown> {
  return {
    id, kind, root: 'orchestrator', command: null, outcome, exitCode: outcome === 'fail' ? 1 : 0, passed: 1, failed: outcome === 'fail' ? 1 : 0,
    worktreeFingerprint: fingerprint, recordedAt: '2027-01-01T10:00:00Z', provenance: 'reference case',
  };
}

const approval = (id: string, gate: string, decision: string): Record<string, unknown> =>
  ({ id, gate, decision, source: 'human-recorded', recordedAt: '2027-01-01T09:00:00Z', provenance: 'reference case' });

const AREAS = ['correctness', 'security', 'error-handling', 'test-coverage', 'code-clarity', 'dry', 'dependency-safety'];

/** Fixed synthetic fixtures whose per-rule outcomes are locked (C15): any behaviour change alters a digest. */
export function referenceFixtures(): Record<string, Fixture> {
  const complete = completeFixture();
  const record = requirementRecord();
  return {
    complete: {
      ...complete,
      snapshot: { normalized: record },
      input: evidenceInput({
        workflow: { completedThrough: 'COMPLETE', provenance: 'reference case' },
        verification: [
          verification('unit', 'unit-tests', 'pass', ORCHESTRATOR_FINGERPRINT),
          verification('docs', 'documentation-quality', 'pass', ORCHESTRATOR_FINGERPRINT),
          verification('secrets', 'secret-scan', 'pass', ORCHESTRATOR_FINGERPRINT),
        ],
        codeReview: { verdict: 'Approve', provenance: 'reference case', areas: AREAS.map((area) => ({ area, status: 'Pass' })) },
        approvals: ['REQUIREMENTS_APPROVAL', 'DESIGN_APPROVAL', 'PLAN_APPROVAL', 'PR', 'IMPLEMENTATION'].map((gate, index) => approval(`a${index}`, gate, 'approved')),
        delivery: { draftPr: 'created', provenance: 'reference case' },
      }),
    },
    defective: {
      docs: {
        'docs/requirements.md': requirementsDoc(requirementRecord({ contentHash: 'f'.repeat(64), acceptanceCriteria: [] })),
        'docs/architecture.md': '# Architecture\n\n## Data Flow Notes',
        'docs/design-review.md': designReviewDoc(drBlock('DR-001', { Severity: 'Blocking', 'Requirement Reference': 'ABC-12' })),
        'docs/impl-plan.md': planDoc(taskBlock('TASK-001', { Dependencies: 'TASK-001', Complexity: 'Huge', Files: '`bookstore-app/src/none.ts`', Description: 'DR-009' })),
        'docs/documentation-map.md': '# Documentation Map\n\n| Requirement | Source | Repository Artifact | Impact Type |\n|---|---|---|---|\n| ABC-2 | Jira | [x](./none.md) | x |\n',
        'docs/test-traceability.md': traceabilityDoc('c'.repeat(64), [1, 1, 9]),
        'docs/changelog.md': `# Changelog\n\n## [1] - other\n\n- mentions ${ID} in text only\n`,
        'docs/notes.md': 'no title\n\npassword = "reference-9"\n',
      },
      product: {},
      snapshot: { normalized: requirementRecord({ acceptanceCriteria: ['Other'] }) },
      input: evidenceInput({
        workflow: { completedThrough: 'PR_READY', provenance: 'reference case' },
        verification: [verification('unit', 'unit-tests', 'fail', ORCHESTRATOR_FINGERPRINT), verification('old', 'secret-scan', 'fail', STALE_FINGERPRINT)],
        codeReview: { verdict: 'Approve', provenance: 'reference case', areas: [{ area: 'security', status: 'Fail' }] },
        approvals: [approval('r', 'PR', 'rejected'), approval('i', 'IMPLEMENTATION', 'rejected')],
        delivery: { draftPr: 'not-created', provenance: 'reference case' },
      }),
    },
    early: { ...completeFixture(), input: evidenceInput({ workflow: { completedThrough: 'CLARIFY', provenance: 'reference case' } }) },
    empty: {},
  };
}

/** Per-rule digest of the check results across every reference fixture, in fixture-name order. */
export function referenceDigests(): Record<string, string> {
  const fixtures = referenceFixtures();
  const results: Record<string, CheckResult[]> = {};
  for (const name of Object.keys(fixtures).sort()) {
    for (const check of runAll(fixtures[name]).checks) (results[check.ruleId] ??= []).push(check);
  }
  return Object.fromEntries(Object.entries(results).map(([ruleId, checks]) => [ruleId, canonicalDigest(checks)]));
}
