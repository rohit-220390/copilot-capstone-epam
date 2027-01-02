import { readFileSync } from 'node:fs';
import { parseEvidenceInput, parseEvidenceInputText, reconcileRunIdentity } from '../../../../src/evals/evidence/input.js';

const minimal = { schemaVersion: 1, requirement: { source: 'jira', sourceId: 'ABC-1' } };

function verification(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'unit', kind: 'unit-tests', root: 'product', command: 'npm test', outcome: 'pass',
    exitCode: 0, passed: 3, failed: 0, recordedAt: '2027-01-01T00:00:00Z', provenance: 'synthetic', ...overrides,
  };
}

function approval(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'a1', gate: 'PLAN_APPROVAL', decision: 'approved', source: 'human-recorded',
    recordedAt: '2027-01-01T00:00:00Z', provenance: 'synthetic', ...overrides,
  };
}

describe('parseEvidenceInput', () => {
  it('accepts the committed example configuration', () => {
    const text = readFileSync('evals/config/evidence.example.json', 'utf-8');
    const input = parseEvidenceInputText(text, 'evidence.example.json');
    expect(input.requirement.sourceId).toBe('EXAMPLE-1');
    expect(input.verification?.map((item) => item.kind)).toEqual(['unit-tests', 'documentation-quality', 'secret-scan']);
  });

  it('accepts a minimal file and leaves absent sections undefined', () => {
    expect(parseEvidenceInput(minimal)).toEqual(minimal);
  });

  it('rejects approval gate identifiers as completedThrough', () => {
    for (const gate of ['PLAN_APPROVAL', 'REQUIREMENTS_APPROVAL', 'PR']) {
      expect(() => parseEvidenceInput({ ...minimal, workflow: { completedThrough: gate, provenance: 'synthetic' } }))
        .toThrow('is an approval gate, not a workflow state');
    }
  });

  it('accepts IMPLEMENTATION event-gate approval records alongside state gates', () => {
    const input = parseEvidenceInput({
      ...minimal,
      approvals: [approval({ id: 'i1', gate: 'IMPLEMENTATION' }), approval({ id: 'i2', gate: 'IMPLEMENTATION', decision: 'rejected' })],
    });
    expect(input.approvals?.map((record) => record.gate)).toEqual(['IMPLEMENTATION', 'IMPLEMENTATION']);
  });

  it('accepts a failing verification record that reports failed tests', () => {
    const input = parseEvidenceInput({ ...minimal, verification: [verification({ outcome: 'fail', exitCode: 1, failed: 2 })] });
    expect(input.verification?.[0]).toMatchObject({ outcome: 'fail', failed: 2 });
  });

  it('rejects a passing verification record that contradicts its exit code or failure count', () => {
    expect(() => parseEvidenceInput({ ...minimal, verification: [verification({ exitCode: 1 })] })).toThrow('declares outcome "pass"');
    expect(() => parseEvidenceInput({ ...minimal, verification: [verification({ failed: 1 })] })).toThrow('declares outcome "pass"');
  });

  it.each([
    ['unknown top-level field', { ...minimal, score: 1 }, 'Unexpected field evidence.score'],
    ['unknown nested field', { ...minimal, verification: [verification({ note: 'x' })] }, 'Unexpected field verification[0].note'],
    ['invalid schema version', { ...minimal, schemaVersion: 2 }, 'evidence.schemaVersion must be 1'],
    ['invalid Jira key', { ...minimal, requirement: { source: 'jira', sourceId: 'abc-1' } }, 'Jira issue key'],
    ['duplicate verification id', { ...minimal, verification: [verification(), verification()] }, 'duplicate id "unit"'],
    ['duplicate approval id', { ...minimal, approvals: [approval(), approval()] }, 'duplicate id "a1"'],
    ['timestamp without timezone', { ...minimal, approvals: [approval({ recordedAt: '2027-01-01T00:00:00' })] }, 'explicit timezone'],
    ['invalid fingerprint', { ...minimal, verification: [verification({ worktreeFingerprint: 'ABC' })] }, '64-character lowercase hex'],
    ['unknown gate', { ...minimal, approvals: [approval({ gate: 'MERGE' })] }, 'approvals[0].gate must be one of'],
    ['invalid verification kind', { ...minimal, verification: [verification({ kind: 'lint' })] }, 'verification[0].kind must be one of'],
    ['duplicate review area', {
      ...minimal,
      codeReview: { verdict: 'Approve', provenance: 'synthetic', areas: [{ area: 'dry', status: 'Pass' }, { area: 'dry', status: 'Fail' }] },
    }, 'duplicate area'],
    ['secret-like provenance', { ...minimal, approvals: [approval({ provenance: 'password=hunter22' })] }, 'contains sensitive data'],
    ['email provenance', { ...minimal, approvals: [approval({ provenance: 'by someone@example.com' })] }, 'contains sensitive data'],
  ])('rejects %s', (_name, value, message) => {
    expect(() => parseEvidenceInput(value)).toThrow(message);
  });

  it('rejects duplicate JSON keys in evidence text', () => {
    expect(() => parseEvidenceInputText('{"schemaVersion":1,"schemaVersion":1,"requirement":{"source":"jira","sourceId":"ABC-1"}}', 'evidence.json'))
      .toThrow('Duplicate JSON key "schemaVersion"');
  });
});

describe('reconcileRunIdentity', () => {
  const input = parseEvidenceInput({ ...minimal, executionId: 'run-1' });

  it('prefers a matching CLI execution ID and records its provenance', () => {
    expect(reconcileRunIdentity(input, { sourceId: 'ABC-1', executionId: 'run-1' })).toEqual({ value: 'run-1', provenance: 'cli' });
    expect(reconcileRunIdentity(input, { sourceId: 'ABC-1', executionId: null })).toEqual({ value: 'run-1', provenance: 'evidence-input' });
    expect(reconcileRunIdentity(null, { sourceId: 'ABC-1', executionId: null })).toBeNull();
  });

  it('rejects conflicting requirement or execution identity', () => {
    expect(() => reconcileRunIdentity(input, { sourceId: 'ABC-2', executionId: null })).toThrow('Evidence is for ABC-1');
    expect(() => reconcileRunIdentity(input, { sourceId: 'ABC-1', executionId: 'run-2' })).toThrow('does not match evidence.executionId');
  });
});
