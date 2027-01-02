import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { computeContentHash } from '../../../../src/change-detection/hasher.js';
import { formatDeltaRecord } from '../../../../src/change-detection/delta-record.js';
import { createEvaluationContext, evaluate, executeRule, type EvaluationContext } from '../../../../src/evals/evaluate.js';
import { prepareEvidence } from '../../../../src/evals/evidence/prepare.js';
import { resolveEvidenceRoot } from '../../../../src/evals/evidence/roots.js';
import type { CheckResult, SubjectRoot } from '../../../../src/evals/model.js';
import { findRule } from '../../../../src/evals/ruleset.js';
import { RULE_EVALUATORS } from '../../../../src/evals/rules/index.js';

export const ID = 'ABC-1';
export const ORCHESTRATOR_FINGERPRINT = 'a'.repeat(64);
export const PRODUCT_FINGERPRINT = 'b'.repeat(64);
export const STALE_FINGERPRINT = 'e'.repeat(64);

export interface Fixture {
  /** Orchestrator-root-relative files. */
  docs?: Record<string, string>;
  /** Product-root-relative files; omit for no product root. The product directory is named `bookstore-app`. */
  product?: Record<string, string>;
  input?: Record<string, unknown>;
  snapshot?: unknown;
}

const created: string[] = [];

export function cleanupFixtures(): void {
  while (created.length > 0) rmSync(created.pop()!, { recursive: true, force: true });
}

function writeAll(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

export function buildContext(fixture: Fixture): EvaluationContext {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'evals-rules-')));
  created.push(base);
  const sdlc = join(base, 'sdlc');
  mkdirSync(join(sdlc, 'docs'), { recursive: true });
  writeAll(sdlc, fixture.docs ?? {});
  const inputs: { filePath: string; kind: 'evidence-input' | 'jira-snapshot' }[] = [];
  mkdirSync(join(base, 'inputs'));
  if (fixture.input !== undefined) {
    writeFileSync(join(base, 'inputs', 'evidence.json'), JSON.stringify(fixture.input));
    inputs.push({ filePath: join(base, 'inputs', 'evidence.json'), kind: 'evidence-input' });
  }
  if (fixture.snapshot !== undefined) {
    writeFileSync(join(base, 'inputs', 'snapshot.json'), typeof fixture.snapshot === 'string' ? fixture.snapshot : JSON.stringify(fixture.snapshot));
    inputs.push({ filePath: join(base, 'inputs', 'snapshot.json'), kind: 'jira-snapshot' });
  }
  const orchestrator = resolveEvidenceRoot('orchestrator', sdlc);
  let product = null;
  if (fixture.product !== undefined) {
    mkdirSync(join(base, 'bookstore-app'));
    writeAll(join(base, 'bookstore-app'), fixture.product);
    product = resolveEvidenceRoot('product', join(base, 'bookstore-app'));
  }
  const prepared = prepareEvidence({ orchestrator, product, inputs });
  const subject: SubjectRoot[] = [
    { role: 'orchestrator', locationSha256: '0'.repeat(64), gitHead: null, dirty: true, worktreeFingerprint: ORCHESTRATOR_FINGERPRINT },
    ...(product ? [{ role: 'product' as const, locationSha256: '1'.repeat(64), gitHead: null, dirty: true, worktreeFingerprint: PRODUCT_FINGERPRINT }] : []),
  ];
  return createEvaluationContext({
    sourceId: ID, evidence: prepared.collection, subject, productRootSupplied: product !== null, references: prepared.references,
  });
}

/** Runs one registered rule through the engine (applicability, validation and normalization included). */
export function runRule(id: string, fixture: Fixture): CheckResult {
  return executeRule(findRule(id)!, RULE_EVALUATORS.get(id)!, buildContext(fixture));
}

export function runAll(fixture: Fixture): ReturnType<typeof evaluate> {
  return evaluate(buildContext(fixture), { evaluators: RULE_EVALUATORS });
}

export function itemStatuses(check: CheckResult): Record<string, string> {
  return Object.fromEntries((check.items ?? []).map((item) => [item.id, item.status]));
}

// ---------- artifact builders ----------

export interface RequirementFields {
  source?: string;
  sourceId?: string;
  title?: string;
  description?: string;
  acceptanceCriteria?: string[];
  version?: string | undefined;
  updatedAt?: string | undefined;
  links?: string[];
  contentHash?: string;
}

export const VERSION = '2026-12-28T14:03:07.794+0000';

export function requirementRecord(overrides: RequirementFields = {}): Record<string, unknown> {
  const base = {
    source: 'jira',
    sourceId: ID,
    title: 'Filter results',
    description: 'Users filter search results.',
    acceptanceCriteria: ['Given results', 'When I filter', 'Then results match'],
    version: VERSION,
    updatedAt: VERSION,
    links: [],
    ...overrides,
  };
  const contentHash = overrides.contentHash ?? computeContentHash({ title: base.title, description: base.description, acceptanceCriteria: base.acceptanceCriteria });
  const record: Record<string, unknown> = { ...base, contentHash };
  for (const key of Object.keys(record)) if (record[key] === undefined) delete record[key];
  return record;
}

export function requirementsDoc(record: Record<string, unknown> = requirementRecord(), extra = ''): string {
  return `# Requirements\n\n### ${ID} (jira)\n\n**Title:** ${String(record.title)}\n\n${extra}<!-- requirement:jira:${ID} ${JSON.stringify(record)} -->\n`;
}

export function deltaMarker(toHash: string): string {
  return `${formatDeltaRecord({ source: 'jira', sourceId: ID, fromHash: null, toHash, delta: { added: [], removed: [], modified: [], impactType: 'unclear' } })}\n`;
}

export const ARCHITECTURE = [
  `# Architecture for ${ID}`,
  '## 1. System Overview', '## 2. Components, Interfaces, and Dependencies', '## 3. Data Flow', '## 4. Integration Architecture',
  '## 5. Technology Decisions', '## 6. Security Architecture', '## 7. Error Handling Strategy',
].join('\n\n');

export function drBlock(id: string, fields: Record<string, string> = {}): string {
  const all: Record<string, string> = {
    Type: 'Gap', Severity: 'High', Description: 'Something is missing.', Recommendation: 'Add it.', 'Requirement Reference': `${ID}: scenario`, ...fields,
  };
  return [`### ${id}`, ...Object.entries(all).filter(([, value]) => value !== '').map(([label, value]) => `- **${label}**: ${value}`)].join('\n');
}

export function designReviewDoc(...blocks: string[]): string {
  return ['# Design Review', '## Findings', ...blocks].join('\n\n');
}

export function taskBlock(id: string, fields: Record<string, string> = {}): string {
  const all: Record<string, string> = {
    Dependencies: 'None', 'Requirement Reference': `${ID} — scenario`, 'Acceptance Criteria': '', Complexity: 'Low', ...fields,
  };
  const lines = [`### ${id}: Task`];
  for (const [label, value] of Object.entries(all)) {
    if (label === 'Acceptance Criteria' && value === '') lines.push('- **Acceptance Criteria**:', '  1. It works.');
    else if (value !== '__omit__') lines.push(`- **${label}**: ${value}`);
  }
  return lines.join('\n');
}

export function planDoc(...blocks: string[]): string {
  return ['# Implementation Plan', `## Plan: ${ID}`, '### Task List', ...blocks, '### Dependency Graph', 'TASK-001'].join('\n\n');
}

export function traceabilityDoc(hash: string, indexes: number[], link = '../../bookstore-app/tests/acceptance/a.test.ts'): string {
  const rows = indexes.map((index) => `| ${index} | Scenario | [Acceptance test](${link}) |`);
  return [`# ${ID} Test Traceability`, '## Jira acceptance criteria', `Source: Jira \`${ID}\`; content hash \`${hash}\`.`, '', '| AC index | Scenario group | Test |', '|---:|---|---|', ...rows, ''].join('\n');
}

export function documentationMapDoc(...artifacts: string[]): string {
  return ['# Documentation Map', '', '| Requirement | Source | Repository Artifact | Impact Type |', '|-------------|--------|-------------------|-------------|',
    ...artifacts.map((artifact) => `| ${ID} | Jira | ${artifact} | code-impacting |`), ''].join('\n');
}

export const CHANGELOG_MARKER = '<!-- Entries added by the PR Agent -->';

export function evidenceInput(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { schemaVersion: 1, requirement: { source: 'jira', sourceId: ID }, ...extra };
}

export function workflow(completedThrough: string): Record<string, unknown> {
  return { workflow: { completedThrough, provenance: 'synthetic declaration' } };
}

/** A complete, consistent fixture on which every artifact rule can pass. */
export function completeFixture(): Fixture {
  const record = requirementRecord();
  const hash = record.contentHash as string;
  return {
    docs: {
      'docs/requirements.md': requirementsDoc(record, deltaMarker(hash)),
      'docs/architecture.md': ARCHITECTURE,
      'docs/design-review.md': designReviewDoc(drBlock('DR-001'), drBlock('DR-002', { Severity: 'Blocking', 'Disposition — Resolved': 'fixed in TASK-001' })),
      'docs/impl-plan.md': planDoc(
        taskBlock('TASK-001', { Files: '`bookstore-app/src/a.ts`; `tests/a.test.ts`', Description: 'Addresses DR-001.' }),
        taskBlock('TASK-002', { Dependencies: 'TASK-001', Files: '`docs/requirements.md`' }),
      ),
      'docs/documentation-map.md': documentationMapDoc('[requirements](./requirements.md)', '[source](../../bookstore-app/src/a.ts)'),
      'docs/test-traceability.md': traceabilityDoc(hash, [1, 2, 3]),
      'docs/changelog.md': ['# Changelog', CHANGELOG_MARKER, '## [Unreleased] - 2027-01-01', `### Added - ${ID}: filters`, '- Done.', ''].join('\n'),
    },
    product: { 'src/a.ts': 'export {};', 'tests/a.test.ts': 'test', 'tests/acceptance/a.test.ts': 'test' },
  };
}
