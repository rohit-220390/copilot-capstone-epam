import { computeEvaluationKey, buildEvalRunId } from '../../../src/evals/run.js';
import { resultIntegrityProblems, serializeResult } from '../../../src/evals/integrity.js';
import { RULES, RULESET_VERSION, UNSUPPORTED_CAPABILITIES } from '../../../src/evals/ruleset.js';
import { EVAL_TOOL_VERSION } from '../../../src/evals/model.js';
import { SOURCE_ID, T1, T2, cleanupWorkspaces, workspace } from './store-fixtures.js';

afterEach(cleanupWorkspaces);

describe('runEvaluation', () => {
  it('assembles a complete, internally consistent result without absolute paths', () => {
    const space = workspace();
    const result = space.run();
    expect(result).toMatchObject({
      schemaVersion: 1,
      generatedAt: T1,
      tool: { evalVersion: EVAL_TOOL_VERSION, rulesetVersion: RULESET_VERSION },
      requirement: { source: 'jira', sourceId: SOURCE_ID },
      executionId: null,
    });
    expect(result.checks).toHaveLength(RULES.length);
    expect(result.approvals).toHaveLength(5);
    expect(result.unsupportedCapabilities).toHaveLength(UNSUPPORTED_CAPABILITIES.length);
    expect(resultIntegrityProblems(result)).toEqual([]);
    const serialized = serializeResult(result);
    expect(serialized).not.toContain(space.base.replaceAll('\\', '\\\\'));
    expect(serialized).not.toContain(space.base);
  });

  it('is byte-identical across repeated executions with the same clock and inputs', () => {
    const space = workspace();
    expect(serializeResult(space.run())).toBe(serializeResult(space.run()));
  });

  it('derives a deterministic run ID from the time and the evaluation identity', () => {
    const space = workspace();
    const first = space.run(T1);
    const later = space.run(T2);
    expect(first.evalRunId).toMatch(/^eval-ABC-1-20270102T100000Z-[0-9a-f]{6}$/);
    expect(later.evalRunId).toMatch(/^eval-ABC-1-20270102T113000Z-/);
    expect(computeEvaluationKey(later)).toBe(computeEvaluationKey(first));
    expect(first.evalRunId.slice(-6)).toBe(computeEvaluationKey(first).slice(0, 6));
  });

  it('changes the input digest with supplied inputs and execution identity, not with time', () => {
    const space = workspace();
    const base = space.run(T1).inputDigest;
    expect(space.run(T2).inputDigest).toBe(base);
    expect(space.run(T1, { executionId: 'run-1' }).inputDigest).not.toBe(base);
    const evidence = space.write('inputs/evidence.json', JSON.stringify({ schemaVersion: 1, requirement: { source: 'jira', sourceId: SOURCE_ID } }));
    expect(space.run(T1, { evidenceFile: evidence }).inputDigest).not.toBe(base);
  });

  it('rejects identities that cannot form a safe run ID and inputs for another requirement', () => {
    const space = workspace();
    expect(() => buildEvalRunId(`A-${'9'.repeat(40)}`, T1, 'a'.repeat(64))).toThrow('evalRunId must be 1-64 characters');
    const other = space.write('inputs/evidence.json', JSON.stringify({ schemaVersion: 1, requirement: { source: 'jira', sourceId: 'ABC-2' } }));
    expect(() => space.run(T1, { evidenceFile: other })).toThrow('Evidence is for ABC-2');
  });
});
