import { readFileSync } from 'node:fs';
import { canonicalDigest } from '../../../src/evals/util/canonical.js';
import { EVAL_DIMENSIONS, RULE_SCOPES, type RuleScope } from '../../../src/evals/model.js';
import { RULES, RULESET_VERSION, UNSUPPORTED_CAPABILITIES, computeRulesetDigest, findRule } from '../../../src/evals/ruleset.js';
import { STATE_GATES, isWorkflowState, type WorkflowState } from '../../../src/evals/workflow.js';

interface RulesetLock {
  ruleset: { rulesetVersion: string; digest: string }[];
  rules: Record<string, { version: number; outputsDigest: string }[]>;
}

const lock = JSON.parse(readFileSync('tests/unit/evals/ruleset-lock.json', 'utf-8')) as RulesetLock;

const EXPECTED_IDS = [
  'REQ-001', 'REQ-002', 'REQ-003', 'REQ-004', 'REQ-005', 'ARC-001', 'ARC-002', 'DRV-001', 'DRV-002', 'DRV-003',
  'PLN-001', 'PLN-002', 'PLN-003', 'PLN-004', 'IMP-001', 'DOC-001', 'DOC-002', 'DOC-003', 'DOC-004', 'DOC-005',
  'DOC-006', 'TST-001', 'TST-002', 'TST-003', 'CRV-001', 'CRV-002', 'PRA-001', 'PRA-002', 'ORC-001', 'REP-001',
];

const OWNER_STATE_BY_SCOPE: Record<RuleScope, WorkflowState | null> = {
  'requirement-analyst': 'INGEST',
  architecture: 'ARCHITECTURE',
  'design-review': 'DESIGN_REVIEW',
  planning: 'PLAN',
  implementation: 'IMPLEMENT',
  documentation: 'IMPLEMENT',
  'test-verification': 'TEST',
  'code-review': 'CODE_REVIEW',
  pr: 'PR_READY',
  'sdlc-orchestrator': null,
  repository: null,
};

function compareSemver(a: string, b: string): number {
  const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

describe('rule registry', () => {
  it('registers exactly the 30 specified rules with unique IDs and positive versions', () => {
    expect(RULES.map((rule) => rule.id)).toEqual(EXPECTED_IDS);
    for (const rule of RULES) expect(Number.isInteger(rule.version) && rule.version >= 1).toBe(true);
  });

  it('uses the Revision 4 owner state for every scope, and only workflow states or null', () => {
    for (const rule of RULES) {
      expect({ id: rule.id, ownerState: rule.ownerState }).toEqual({ id: rule.id, ownerState: OWNER_STATE_BY_SCOPE[rule.scope] });
      expect(rule.ownerState === null || isWorkflowState(rule.ownerState)).toBe(true);
    }
  });

  it('assigns DOC-004 to DOC-006 to the documentation agent', () => {
    for (const id of ['DOC-004', 'DOC-005', 'DOC-006']) expect(findRule(id)?.scope).toBe('documentation');
  });

  it('covers the nine functional agents, the orchestrator and repository scope', () => {
    expect(new Set(RULES.map((rule) => rule.scope))).toEqual(new Set(RULE_SCOPES));
  });

  it('registers no placeholder check: defect detection has no rules and is an unsupported capability', () => {
    const withRules = new Set(RULES.map((rule) => rule.dimension));
    expect(EVAL_DIMENSIONS.filter((dimension) => !withRules.has(dimension))).toEqual(['defect-detection']);
    expect(RULES.some((rule) => ['ORC-002', 'DEF-001'].includes(rule.id))).toBe(false);
  });

  it('enforces only the three mandatory verification categories in TST-002', () => {
    expect(findRule('TST-002')?.parameters.mandatoryKinds).toEqual(['unit-tests', 'documentation-quality', 'secret-scan']);
  });

  it('carries the state gate table and the IMPLEMENTATION event gate in ORC-001', () => {
    const parameters = findRule('ORC-001')?.parameters;
    expect(parameters?.stateGates).toEqual(STATE_GATES);
    expect(parameters?.eventGates).toEqual(['IMPLEMENTATION']);
    expect(parameters?.trustStatus).toEqual({
      'independently-verified-human': 'PASS',
      'declared-human': 'PARTIAL',
      'system-recorded': 'PARTIAL',
      'self-declared': 'PARTIAL',
    });
  });

  it('documents the architecture heading aliases, including the observed components heading', () => {
    const sections = findRule('ARC-001')?.parameters.requiredSections as { section: string; aliases: string[] }[];
    expect(sections.map((entry) => entry.section)).toEqual([
      'System Overview', 'Component Architecture', 'Data Flow', 'Integration Architecture',
      'Technology Decisions', 'Security Architecture', 'Error Handling Strategy',
    ]);
    expect(sections[1].aliases).toEqual(['component architecture', 'components, interfaces, and dependencies']);
  });
});

describe('unsupported capabilities', () => {
  it('lists the Revision 4 capabilities with unique IDs, separate from rules', () => {
    const ids = UNSUPPORTED_CAPABILITIES.map((capability) => capability.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining([
      'UC-IMPLEMENTATION-GATE-TRIGGER',
      'UC-IMPLEMENTATION-EVENT-CORRELATION',
      'UC-GATE-ITERATION-CORRELATION',
      'UC-DEFECT-GROUND-TRUTH',
      'UC-WORKFLOW-STATE-ORDER',
    ]));
    for (const id of ids) expect(findRule(id)).toBeUndefined();
  });
});

describe('ruleset digest lock', () => {
  it('matches the latest locked digest and version', () => {
    const latest = lock.ruleset[lock.ruleset.length - 1];
    expect({ rulesetVersion: RULESET_VERSION, digest: computeRulesetDigest() }).toEqual(latest);
  });

  it('keeps lock history strictly increasing with distinct digests', () => {
    for (let i = 1; i < lock.ruleset.length; i++) {
      expect(compareSemver(lock.ruleset[i].rulesetVersion, lock.ruleset[i - 1].rulesetVersion)).toBeGreaterThan(0);
      expect(lock.ruleset[i].digest).not.toBe(lock.ruleset[i - 1].digest);
    }
  });

  it('never replaces historical entries: the recorded history prefix is pinned (append-only)', () => {
    // Appending a new version leaves this prefix unchanged; editing an existing entry breaks it.
    expect(lock.ruleset.slice(0, 2)).toEqual([
      { rulesetVersion: '1.0.0', digest: '53b6970064b13e18410bd78980ce717f969b30cc7eb8fd79b7d6defcb3058830' },
      { rulesetVersion: '1.1.0', digest: 'd0645fff46b1c37defe952bd176d7de31ac58bdd60aa64040af4c41a4aa12dea' },
    ]);
    expect(canonicalDigest(lock.ruleset.slice(0, 2))).toBe('bf89ba985d48877e0bbc29837ffcb68e044b72c862a1e5f553c2a3d81576cbb5');
  });

  it('changes when a parameter or version changes and ignores declaration order', () => {
    const base = computeRulesetDigest();
    expect(computeRulesetDigest([...RULES].reverse())).toBe(base);
    const changed = RULES.map((rule) => (rule.id === 'TST-002' ? { ...rule, parameters: { mandatoryKinds: ['unit-tests'] } } : rule));
    expect(computeRulesetDigest(changed)).not.toBe(base);
    const bumped = RULES.map((rule) => (rule.id === 'REQ-001' ? { ...rule, version: 2 } : rule));
    expect(computeRulesetDigest(bumped)).not.toBe(base);
    expect(computeRulesetDigest(RULES, '1.0.1')).not.toBe(base);
  });
});
