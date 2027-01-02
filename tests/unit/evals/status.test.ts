import type { CheckResult, EvalStatus, ItemStatus, UnsupportedCapability } from '../../../src/evals/model.js';
import { aggregateItemStatuses, dimensionSupport, summarizeChecks, summarizeStatuses } from '../../../src/evals/status.js';

describe('aggregateItemStatuses', () => {
  const cases: [ItemStatus[], ItemStatus][] = [
    [[], 'NOT_EVALUATED'],
    [['PASS', 'PASS'], 'PASS'],
    [['PASS', 'FAIL', 'NOT_EVALUATED'], 'FAIL'],
    [['NOT_EVALUATED', 'NOT_EVALUATED'], 'NOT_EVALUATED'],
    [['PASS', 'NOT_EVALUATED'], 'PARTIAL'],
    [['PARTIAL'], 'PARTIAL'],
    [['PARTIAL', 'NOT_EVALUATED'], 'PARTIAL'],
  ];
  it.each(cases)('aggregates %j to %s', (items, expected) => {
    expect(aggregateItemStatuses(items)).toBe(expected);
  });
});

describe('summarizeStatuses', () => {
  it('computes pass rate over evaluated checks and coverage over applicable checks without weighting', () => {
    const summary = summarizeStatuses(['PASS', 'PASS', 'FAIL', 'PARTIAL', 'NOT_EVALUATED', 'NOT_APPLICABLE']);
    expect(summary.registeredChecks).toBe(6);
    expect(summary.evaluated).toBe(4);
    expect(summary.applicable).toBe(5);
    expect(summary.deterministicPassRate).toEqual({ numerator: 2, denominator: 4, value: 0.5 });
    expect(summary.evaluationCoverage).toEqual({ numerator: 4, denominator: 5, value: 0.8 });
    expect(summary.status).toBe('FAIL');
  });

  it('never exposes a field named score', () => {
    expect(Object.keys(summarizeStatuses(['PASS']))).not.toContain('score');
  });

  const statusCases: [EvalStatus[], EvalStatus | null][] = [
    [[], null],
    [['NOT_APPLICABLE', 'NOT_APPLICABLE'], 'NOT_APPLICABLE'],
    [['NOT_EVALUATED', 'NOT_APPLICABLE'], 'NOT_EVALUATED'],
    [['PASS', 'NOT_APPLICABLE'], 'PASS'],
    [['PASS', 'NOT_EVALUATED'], 'PARTIAL'],
    [['PASS', 'PARTIAL'], 'PARTIAL'],
    [['PARTIAL', 'FAIL'], 'FAIL'],
  ];
  it.each(statusCases)('summarizes %j as %s', (statuses, expected) => {
    expect(summarizeStatuses(statuses).status).toBe(expected);
  });

  it('returns null ratios for zero denominators', () => {
    const summary = summarizeStatuses(['NOT_APPLICABLE']);
    expect(summary.deterministicPassRate.value).toBeNull();
    expect(summary.evaluationCoverage.value).toBeNull();
  });
});

describe('summarizeChecks', () => {
  const capabilities: UnsupportedCapability[] = [
    { id: 'UC-A', dimension: 'defect-detection', scope: null, reason: 'synthetic', decisionRef: 'C14' },
    { id: 'UC-B', dimension: 'correctness', scope: null, reason: 'synthetic', decisionRef: 'D13' },
  ];
  const checks: Pick<CheckResult, 'status' | 'scope' | 'dimension'>[] = [
    { status: 'PASS', scope: 'planning', dimension: 'correctness' },
    { status: 'NOT_EVALUATED', scope: 'planning', dimension: 'completeness' },
    { status: 'FAIL', scope: 'documentation', dimension: 'completeness' },
  ];

  it('keeps unsupported capabilities out of every count', () => {
    const summaries = summarizeChecks(checks, capabilities);
    expect(summaries.overall.registeredChecks).toBe(3);
    expect(summaries.byDimension['defect-detection']).toMatchObject({ registeredChecks: 0, status: null, support: 'unsupported' });
  });

  it('derives support levels and per-scope summaries', () => {
    const summaries = summarizeChecks(checks, capabilities);
    expect(summaries.byDimension.correctness.support).toBe('partially-supported');
    expect(summaries.byDimension.completeness.support).toBe('supported');
    expect(summaries.byScope.planning.status).toBe('PARTIAL');
    expect(summaries.byScope['sdlc-orchestrator']).toMatchObject({ registeredChecks: 0, status: null });
  });

  it('classifies a dimension without registered checks as unsupported', () => {
    expect(dimensionSupport('workflow-compliance', 0, [])).toBe('unsupported');
  });
});
