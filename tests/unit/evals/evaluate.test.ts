import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  InvalidRuleOutcomeError,
  RuleRegistryError,
  V1_LIMITATIONS,
  createEvaluationContext,
  evaluate,
  type EvaluationContext,
  type RuleEvaluation,
  type RuleEvaluator,
} from '../../../src/evals/evaluate.js';
import { collectEvidence, type EvidenceCollection } from '../../../src/evals/evidence/manifest.js';
import { resolveEvidenceRoot, type EvidenceRoot } from '../../../src/evals/evidence/roots.js';
import type { EvalStatus, RuleMetadata, SubjectRoot, UnsupportedCapability } from '../../../src/evals/model.js';
import { RULES, UNSUPPORTED_CAPABILITIES } from '../../../src/evals/ruleset.js';
import { canonicalJson } from '../../../src/evals/util/canonical.js';
import type { WorkflowState } from '../../../src/evals/workflow.js';

const ORCHESTRATOR: SubjectRoot = {
  role: 'orchestrator', locationSha256: 'a'.repeat(64), gitHead: 'b'.repeat(40), dirty: false, worktreeFingerprint: 'c'.repeat(64),
};

let base: string;
let root: EvidenceRoot;

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'evals-engine-')));
  mkdirSync(join(base, 'root', 'docs'), { recursive: true });
  mkdirSync(join(base, 'inputs'));
  root = resolveEvidenceRoot('orchestrator', join(base, 'root'));
  writeFileSync(join(root.realPath, 'docs', 'a.md'), '# A');
  writeFileSync(join(root.realPath, 'docs', 'b.md'), '# B');
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

function collection(inputs: Record<string, unknown>[] = []): EvidenceCollection {
  const files = inputs.map((input, index) => {
    const path = join(base, 'inputs', `evidence-${index}.json`);
    writeFileSync(path, JSON.stringify(input));
    return { filePath: path, kind: 'evidence-input' as const };
  });
  return collectEvidence({
    roots: [root],
    requests: [{ root: 'orchestrator', path: 'docs/a.md', kind: 'docs-markdown' }, { root: 'orchestrator', path: 'docs/b.md', kind: 'docs-markdown' }],
    inputs: files,
  });
}

function evidenceInput(completedThrough?: WorkflowState): Record<string, unknown> {
  return {
    schemaVersion: 1,
    requirement: { source: 'jira', sourceId: 'ABC-1' },
    ...(completedThrough ? { workflow: { completedThrough, provenance: 'synthetic declaration' } } : {}),
  };
}

function context(completedThrough?: WorkflowState): EvaluationContext {
  const inputs = completedThrough ? [evidenceInput(completedThrough)] : [];
  return createEvaluationContext({ sourceId: 'ABC-1', evidence: collection(inputs), subject: [ORCHESTRATOR], productRootSupplied: false });
}

function rule(id: string, overrides: Partial<RuleMetadata> = {}): RuleMetadata {
  return {
    id, version: 1, title: id, scope: 'planning', dimension: 'completeness', ownerState: null,
    evidenceKinds: ['docs-markdown'], evidenceBasis: 'observed', parameters: {}, ...overrides,
  };
}

function returns(outcome: Partial<RuleEvaluation> = {}): RuleEvaluator {
  return () => ({ status: 'PASS', reason: 'synthetic reason', evidenceRefs: [], requirementIds: ['ABC-1'], ...outcome });
}

const partialItems = [
  { id: 'i1', status: 'PASS', reason: 'ok' },
  { id: 'i2', status: 'NOT_EVALUATED', reason: 'missing' },
] as const;

function byStatus(status: EvalStatus): RuleEvaluator {
  if (status === 'PARTIAL') return returns({ status, items: [...partialItems] });
  return returns({ status });
}

function run(
  entries: [RuleMetadata, RuleEvaluator][],
  ctx: EvaluationContext = context(),
  capabilities: readonly UnsupportedCapability[] = [],
): ReturnType<typeof evaluate> {
  return evaluate(ctx, { rules: entries.map(([metadata]) => metadata), evaluators: new Map(entries.map(([metadata, fn]) => [metadata.id, fn])), capabilities });
}

function overallFor(statuses: EvalStatus[]): EvalStatus | null {
  const entries = statuses.map((status, index): [RuleMetadata, RuleEvaluator] =>
    status === 'NOT_APPLICABLE' ? [rule(`R-${index}`, { ownerState: 'COMPLETE' }), returns()] : [rule(`R-${index}`), byStatus(status)]);
  return run(entries, context('DISCOVER')).summaries.overall.status;
}

describe('empty evaluation', () => {
  it('produces no checks and nullable summaries for every group', () => {
    const result = run([]);
    expect(result.checks).toEqual([]);
    expect(result.summaries.overall).toMatchObject({
      registeredChecks: 0, evaluated: 0, applicable: 0, status: null,
      deterministicPassRate: { numerator: 0, denominator: 0, value: null },
      evaluationCoverage: { numerator: 0, denominator: 0, value: null },
    });
    for (const summary of Object.values(result.summaries.byScope)) expect(summary.status).toBeNull();
    for (const summary of Object.values(result.summaries.byDimension)) expect(summary).toMatchObject({ status: null, support: 'unsupported' });
  });
});

describe('statuses and precedence', () => {
  it('produces all five statuses', () => {
    const result = run([
      [rule('R-1'), byStatus('PASS')],
      [rule('R-2'), byStatus('FAIL')],
      [rule('R-3'), byStatus('PARTIAL')],
      [rule('R-4'), byStatus('NOT_EVALUATED')],
      [rule('R-5', { ownerState: 'IMPLEMENT' }), returns()],
    ], context('PLAN'));
    expect(result.checks.map((check) => check.status)).toEqual(['PASS', 'FAIL', 'PARTIAL', 'NOT_EVALUATED', 'NOT_APPLICABLE']);
    expect(result.summaries.overall.counts).toEqual({ PASS: 1, FAIL: 1, PARTIAL: 1, NOT_EVALUATED: 1, NOT_APPLICABLE: 1 });
  });

  it.each<[EvalStatus[], EvalStatus]>([
    [['PARTIAL', 'NOT_EVALUATED', 'FAIL'], 'FAIL'],
    [['PASS', 'FAIL'], 'FAIL'],
    [['PARTIAL', 'NOT_EVALUATED'], 'PARTIAL'],
    [['PASS', 'NOT_EVALUATED'], 'PARTIAL'],
    [['NOT_EVALUATED', 'NOT_EVALUATED'], 'NOT_EVALUATED'],
    [['NOT_EVALUATED', 'NOT_APPLICABLE'], 'NOT_EVALUATED'],
    [['NOT_APPLICABLE', 'NOT_APPLICABLE'], 'NOT_APPLICABLE'],
    [['PASS', 'NOT_APPLICABLE'], 'PASS'],
    [['PASS', 'PASS'], 'PASS'],
  ])('aggregates %j to %s', (statuses, expected) => {
    expect(overallFor(statuses)).toBe(expected);
  });

  it('skips the evaluator when every check is NOT_APPLICABLE, excluding all from coverage', () => {
    const evaluator = jest.fn(returns());
    const result = run([
      [rule('R-1', { ownerState: 'PLAN' }), evaluator],
      [rule('R-2', { ownerState: 'COMPLETE' }), evaluator],
    ], context('DISCOVER'));
    expect(evaluator).not.toHaveBeenCalled();
    expect(result.summaries.overall).toMatchObject({
      status: 'NOT_APPLICABLE', applicable: 0, evaluationCoverage: { numerator: 0, denominator: 0, value: null },
    });
  });
});

describe('pass rate and coverage', () => {
  it('computes deterministicPassRate over evaluated checks and coverage over applicable checks', () => {
    const result = run([
      [rule('R-1'), byStatus('PASS')],
      [rule('R-2'), byStatus('PASS')],
      [rule('R-3'), byStatus('FAIL')],
      [rule('R-4'), byStatus('PARTIAL')],
      [rule('R-5'), byStatus('NOT_EVALUATED')],
      [rule('R-6', { ownerState: 'COMPLETE' }), returns()],
    ], context('PLAN'));
    expect(result.summaries.overall.deterministicPassRate).toEqual({ numerator: 2, denominator: 4, value: 0.5 });
    expect(result.summaries.overall.evaluationCoverage).toEqual({ numerator: 4, denominator: 5, value: 0.8 });
  });

  it('never counts PARTIAL as PASS', () => {
    const result = run([[rule('R-1'), byStatus('PARTIAL')], [rule('R-2'), byStatus('PARTIAL')]]);
    expect(result.summaries.overall.deterministicPassRate).toEqual({ numerator: 0, denominator: 2, value: 0 });
    expect(result.summaries.overall.evaluationCoverage.value).toBe(1);
  });
});

describe('unsupported capabilities and support levels', () => {
  it('reports capabilities separately from checks and derives support levels', () => {
    const result = evaluate(context(), {
      rules: [rule('R-1', { dimension: 'correctness' }), rule('R-2', { dimension: 'completeness' })],
      evaluators: new Map([['R-1', returns()], ['R-2', returns()]]),
    });
    expect(result.unsupportedCapabilities.map((capability) => capability.id)).toEqual(
      UNSUPPORTED_CAPABILITIES.map((capability) => capability.id).sort(),
    );
    expect(result.summaries.overall.registeredChecks).toBe(2);
    expect(result.summaries.byDimension.correctness.support).toBe('partially-supported');
    expect(result.summaries.byDimension.completeness.support).toBe('supported');
    expect(result.summaries.byDimension['defect-detection']).toMatchObject({ registeredChecks: 0, status: null, support: 'unsupported' });
  });
});

describe('basis and provenance preservation', () => {
  it('records the rule evidence basis and the engine-derived declared applicability basis', () => {
    const result = run([
      [rule('R-1', { evidenceBasis: 'declared' }), returns()],
      [rule('R-2', { ownerState: 'VERIFY', evidenceBasis: 'mixed' }), returns()],
    ], context('PLAN'));
    expect(result.checks[0]).toMatchObject({ evidenceBasis: 'declared', applicabilityBasis: null, method: 'deterministic' });
    expect(result.checks[1]).toMatchObject({
      status: 'NOT_APPLICABLE',
      evidenceBasis: 'mixed',
      evidenceRefs: [],
      requirementIds: ['ABC-1'],
      applicabilityBasis: { field: 'workflow.completedThrough', value: 'PLAN', provenance: 'synthetic declaration', declared: true, effect: 'not-applicable' },
    });
    expect(result.declaredWorkflow).toEqual({ completedThrough: 'PLAN', provenance: 'synthetic declaration' });
  });

  it('preserves an evaluator-supplied missing-artifact basis, NOT_APPLICABLE basis and item freshness', () => {
    const ctx = context('PLAN');
    const failBasis = { field: 'workflow.completedThrough', value: 'PLAN', provenance: 'synthetic declaration', declared: true, effect: 'missing-artifact-is-fail' } as const;
    const naBasis = { ...failBasis, effect: 'not-applicable' } as const;
    const result = run([
      [rule('R-1'), returns({ status: 'FAIL', applicabilityBasis: failBasis })],
      [rule('R-2', { evidenceBasis: 'declared' }), returns({ status: 'NOT_APPLICABLE', applicabilityBasis: naBasis })],
      [rule('R-3', { evidenceBasis: 'declared' }), returns({
        status: 'PARTIAL',
        items: [{ id: 'u', status: 'PASS', reason: 'current', freshness: 'current' }, { id: 's', status: 'NOT_EVALUATED', reason: 'stale', freshness: 'stale' }],
      })],
    ], ctx);
    expect(result.checks[0].applicabilityBasis).toEqual(failBasis);
    expect(result.checks[1].applicabilityBasis).toEqual(naBasis);
    expect(result.checks[2].items).toEqual([
      { id: 's', status: 'NOT_EVALUATED', reason: 'stale', freshness: 'stale' },
      { id: 'u', status: 'PASS', reason: 'current', freshness: 'current' },
    ]);
  });

  it('reflects manifest changes made while parsing and keeps supplied input declared', () => {
    const ctx = context('PLAN');
    const before = ctx.evidence.digest();
    const result = run([[rule('R-1'), (c) => {
      c.evidence.markParseFailed('orchestrator:docs/a.md');
      return { status: 'NOT_EVALUATED', reason: 'unparseable', evidenceRefs: ['orchestrator:docs/a.md'], requirementIds: ['ABC-1'] };
    }]], ctx);
    expect(result.evidenceManifest.entries.find((entry) => entry.id === 'orchestrator:docs/a.md')?.status).toBe('parse-failed');
    expect(result.evidenceManifest.entries.find((entry) => entry.root === 'input')?.basis).toBe('declared');
    expect(result.evidenceManifest.manifestDigest).not.toBe(before);
  });

  it('redacts sensitive text in reasons and items', () => {
    const result = run([[rule('R-1'), returns({
      status: 'FAIL', reason: 'password=hunter22', items: [{ id: 'x', status: 'FAIL', reason: 'by someone@example.com' }],
    })]]);
    expect(result.checks[0].reason).toBe('[REDACTED]');
    expect(result.checks[0].items?.[0].reason).toBe('[REDACTED]');
  });
});

describe('deterministic ordering', () => {
  const entries = (): [RuleMetadata, RuleEvaluator][] => [
    [rule('R-10'), returns({ evidenceRefs: ['orchestrator:docs/b.md', 'orchestrator:docs/a.md', 'orchestrator:docs/b.md'], requirementIds: ['ABC-1', 'ABC-1'] })],
    [rule('R-2'), returns({
      status: 'PARTIAL',
      items: [{ id: 'AC-10', status: 'PASS', reason: 'ok' }, { id: 'AC-2', status: 'NOT_EVALUATED', reason: 'x' }, { id: 'AC-1', status: 'PASS', reason: 'ok' }],
    })],
    [rule('R-1'), returns()],
  ];

  it('orders checks, items, evidence references and requirement IDs naturally and removes duplicates', () => {
    const result = run(entries());
    expect(result.checks.map((check) => check.ruleId)).toEqual(['R-1', 'R-2', 'R-10']);
    expect(result.checks[1].items?.map((item) => item.id)).toEqual(['AC-1', 'AC-2', 'AC-10']);
    expect(result.checks[2]).toMatchObject({ evidenceRefs: ['orchestrator:docs/a.md', 'orchestrator:docs/b.md'], requirementIds: ['ABC-1'] });
  });

  it('is byte-identical across repeated runs and independent of rule declaration order', () => {
    const ctx = context('PLAN');
    const first = canonicalJson(run(entries(), ctx));
    expect(canonicalJson(run(entries(), ctx))).toBe(first);
    expect(canonicalJson(run(entries().reverse(), ctx))).toBe(first);
  });
});

describe('invalid or inconsistent results', () => {
  const basis = { field: 'workflow.completedThrough', value: 'PLAN', provenance: 'synthetic declaration', declared: true } as const;

  it.each<[string, Partial<RuleEvaluation>, string, Partial<RuleMetadata>?]>([
    ['an unknown status', { status: 'DONE' as EvalStatus }, 'status must be one of'],
    ['an empty reason', { reason: ' ' }, 'a non-empty reason is required'],
    ['no requirement IDs', { requirementIds: [] }, 'at least one requirement ID'],
    ['an evidence reference outside the manifest', { evidenceRefs: ['orchestrator:docs/none.md'] }, 'is not in the evidence manifest'],
    ['items inconsistent with status', { status: 'PASS', items: [{ id: 'x', status: 'FAIL', reason: 'bad' }] }, 'does not match its items (FAIL)'],
    ['PARTIAL reported for passing items', { status: 'PARTIAL', items: [{ id: 'x', status: 'PASS', reason: 'ok' }] }, 'does not match its items (PASS)'],
    ['duplicate item IDs', { status: 'PASS', items: [{ id: 'x', status: 'PASS', reason: 'a' }, { id: 'x', status: 'PASS', reason: 'b' }] }, 'duplicate item id'],
    ['an item with NOT_APPLICABLE status', { status: 'PASS', items: [{ id: 'x', status: 'NOT_APPLICABLE' as 'PASS', reason: 'a' }] }, 'invalid status'],
    ['NOT_APPLICABLE without a basis', { status: 'NOT_APPLICABLE' }, 'requires a declared not-applicable applicability basis'],
    ['NOT_APPLICABLE with items', { status: 'NOT_APPLICABLE', applicabilityBasis: { ...basis, effect: 'not-applicable' }, items: [{ id: 'x', status: 'PASS', reason: 'a' }] }, 'cannot carry items'],
    ['a basis that differs from the declaration', { status: 'FAIL', applicabilityBasis: { ...basis, value: 'TEST', effect: 'missing-artifact-is-fail' } }, 'does not match the declared workflow'],
    ['a missing-artifact basis without FAIL', { status: 'NOT_EVALUATED', applicabilityBasis: { ...basis, effect: 'missing-artifact-is-fail' } }, 'requires status FAIL'],
    ['freshness on observed evidence', { status: 'PASS', items: [{ id: 'x', status: 'PASS', reason: 'a', freshness: 'current' }] }, 'uses observed evidence only'],
  ])('rejects %s', (_name, outcome, message, metadata = {}) => {
    expect(() => run([[rule('R-1', metadata), returns(outcome)]], context('PLAN'))).toThrow(InvalidRuleOutcomeError);
    expect(() => run([[rule('R-1', metadata), returns(outcome)]], context('PLAN'))).toThrow(message);
  });

  it('rejects a basis when no workflow progress was declared', () => {
    expect(() => run([[rule('R-1'), returns({ status: 'FAIL', applicabilityBasis: { ...basis, effect: 'missing-artifact-is-fail' } })]], context()))
      .toThrow('does not match the declared workflow');
  });

  it('names the rule when an evaluator throws', () => {
    expect(() => run([[rule('R-7'), () => { throw new Error('boom'); }]])).toThrow('Rule R-7 failed during evaluation: boom');
  });

  it('rejects inconsistent registries', () => {
    expect(() => run([[rule('R-1'), returns()], [rule('R-1'), returns()]])).toThrow('duplicate rule IDs: R-1');
    expect(() => evaluate(context(), { rules: [rule('R-1')], evaluators: new Map() })).toThrow(RuleRegistryError);
    expect(() => evaluate(context(), { rules: [], evaluators: new Map([['X-1', returns()]]) })).toThrow('evaluators for unregistered rules: X-1');
  });

  it('refuses to run the real registry until every rule has an evaluator', () => {
    expect(() => evaluate(context(), { evaluators: new Map() })).toThrow(`no evaluator for: ${RULES.map((r) => r.id).sort().join(', ')}`);
  });
});

describe('createEvaluationContext', () => {
  it('connects the validated evidence input, declared workflow and execution identity', () => {
    const ctx = createEvaluationContext({
      sourceId: 'ABC-1',
      evidence: collection([{ ...evidenceInput('VERIFY'), executionId: 'run-1' }]),
      subject: [ORCHESTRATOR],
      productRootSupplied: false,
    });
    expect(ctx.workflow).toEqual({ completedThrough: 'VERIFY', provenance: 'synthetic declaration' });
    expect(ctx.executionId).toEqual({ value: 'run-1', provenance: 'evidence-input' });
    expect(Object.isFrozen(ctx)).toBe(true);
  });

  it.each<[string, () => EvaluationContext, string]>([
    ['an invalid requirement key', () => createEvaluationContext({ sourceId: 'abc', evidence: collection(), subject: [ORCHESTRATOR], productRootSupplied: false }), 'Jira issue key'],
    ['invalid evidence input', () => createEvaluationContext({ sourceId: 'ABC-1', evidence: collection([{ schemaVersion: 1 }]), subject: [ORCHESTRATOR], productRootSupplied: false }), 'Missing field evidence.requirement'],
    ['evidence for another requirement', () => createEvaluationContext({ sourceId: 'ABC-2', evidence: collection([evidenceInput()]), subject: [ORCHESTRATOR], productRootSupplied: false }), 'Evidence is for ABC-1'],
    ['two evidence inputs', () => createEvaluationContext({ sourceId: 'ABC-1', evidence: collection([evidenceInput(), evidenceInput()]), subject: [ORCHESTRATOR], productRootSupplied: false }), 'At most one evidence input'],
    ['a missing orchestrator root', () => createEvaluationContext({ sourceId: 'ABC-1', evidence: collection(), subject: [], productRootSupplied: false }), 'Exactly one orchestrator'],
    ['a product root flag without a product subject', () => createEvaluationContext({ sourceId: 'ABC-1', evidence: collection(), subject: [ORCHESTRATOR], productRootSupplied: true }), 'product subject root'],
  ])('rejects %s', (_name, create, message) => {
    expect(create).toThrow(message);
  });
});

describe('limitations', () => {
  it('lists fixed V1 limitations and run-specific gaps including the declared workflow provenance', () => {
    expect(run([]).limitations).toEqual([
      ...V1_LIMITATIONS,
      'No evidence input file was supplied; checks that need declared evidence are NOT_EVALUATED.',
      'No product root was supplied; checks that need product repository files are NOT_EVALUATED.',
    ]);
    expect(run([], context('VERIFY')).limitations).toContain(
      'Applicability relies on the declared workflow.completedThrough = VERIFY (provenance: synthetic declaration).',
    );
  });
});
