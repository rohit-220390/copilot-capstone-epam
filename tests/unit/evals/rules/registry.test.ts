import { readFileSync } from 'node:fs';
import { canonicalDigest } from '../../../../src/evals/util/canonical.js';
import { RULES } from '../../../../src/evals/ruleset.js';
import { RULE_EVALUATORS } from '../../../../src/evals/rules/index.js';
import { cleanupFixtures, runAll } from './harness.js';
import { referenceDigests, referenceFixtures } from './reference-cases.js';

interface RulesetLock {
  ruleset: { rulesetVersion: string; digest: string }[];
  rules: Record<string, { version: number; outputsDigest: string }[]>;
}

const lock = JSON.parse(readFileSync('tests/unit/evals/ruleset-lock.json', 'utf-8')) as RulesetLock;

jest.setTimeout(60_000);
afterEach(cleanupFixtures);

describe('evaluator registry', () => {
  it('has exactly one real evaluator for every registered rule', () => {
    expect([...RULE_EVALUATORS.keys()].sort()).toEqual(RULES.map((rule) => rule.id).sort());
    for (const evaluator of RULE_EVALUATORS.values()) expect(typeof evaluator).toBe('function');
  });

  it('runs the real 30-rule registry end to end on a complete fixture', () => {
    const result = runAll(referenceFixtures().complete);
    expect(result.checks).toHaveLength(30);
    const notPassing = result.checks.filter((check) => check.status !== 'PASS').map((check) => [check.ruleId, check.status]);
    expect(notPassing).toEqual([['ORC-001', 'PARTIAL']]);
    expect(result.summaries.overall).toMatchObject({
      status: 'PARTIAL',
      deterministicPassRate: { numerator: 29, denominator: 30 },
      evaluationCoverage: { numerator: 30, denominator: 30 },
    });
  });

  it('never passes a rule on an empty repository with no evidence', () => {
    const result = runAll({});
    expect(result.checks.filter((check) => check.status === 'PASS')).toEqual([]);
    expect(result.summaries.overall.status).toBe('NOT_EVALUATED');
  });

  it('marks owner states after the declared progress NOT_APPLICABLE on an early workflow', () => {
    const result = runAll(referenceFixtures().early);
    const notApplicable = result.checks.filter((check) => check.status === 'NOT_APPLICABLE').map((check) => check.ruleId);
    expect(notApplicable).toEqual(RULES.filter((rule) => rule.ownerState !== null && !['INGEST'].includes(rule.ownerState)).map((rule) => rule.id).sort());
  });
});

describe('per-rule reference-case lock (C15)', () => {
  const digests = referenceDigests();

  it('locks every registered rule and nothing else', () => {
    expect(Object.keys(lock.rules).sort()).toEqual(RULES.map((rule) => rule.id).sort());
  });

  it('never replaces historical per-rule entries: the version-1 entries of all 30 rules are pinned', () => {
    const firstEntries = Object.fromEntries(Object.entries(lock.rules).map(([id, history]) => [id, history[0]]));
    expect(canonicalDigest(firstEntries)).toBe('4c104ac9509c49ff2af0d10120242001c7da787f686b62fbeea373ba58683247');
  });

  it.each(RULES.map((rule) => [rule.id, rule.version]))('%s matches its latest locked version and outputs digest', (id, version) => {
    const history = lock.rules[id];
    const latest = history[history.length - 1];
    for (let i = 1; i < history.length; i++) expect(history[i].version).toBeGreaterThan(history[i - 1].version);
    expect({ id, version, outputsDigest: digests[id] }).toEqual({ id, version: latest.version, outputsDigest: latest.outputsDigest });
  });
});
