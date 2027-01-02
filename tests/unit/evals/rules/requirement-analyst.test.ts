import {
  ID, VERSION, cleanupFixtures, deltaMarker, evidenceInput, requirementRecord, requirementsDoc, runRule, workflow,
} from './harness.js';

afterEach(cleanupFixtures);

const docs = (requirements: string): { docs: Record<string, string> } => ({ docs: { 'docs/requirements.md': requirements } });
const declared = (state: string): Record<string, unknown> => evidenceInput(workflow(state));

describe('REQ-001 requirement marker present and complete', () => {
  it('passes for a complete marker', () => {
    expect(runRule('REQ-001', docs(requirementsDoc()))).toMatchObject({ status: 'PASS', evidenceRefs: ['orchestrator:docs/requirements.md'], evidenceBasis: 'observed' });
  });

  it('is not evaluated when the marker is absent and INGEST is not declared complete', () => {
    expect(runRule('REQ-001', docs('# Requirements\n')).status).toBe('NOT_EVALUATED');
  });

  it('fails with a declared basis when the marker is absent and INGEST is declared complete', () => {
    const check = runRule('REQ-001', { ...docs('# Requirements\n'), input: declared('CLARIFY') });
    expect(check.status).toBe('FAIL');
    expect(check.applicabilityBasis).toMatchObject({ effect: 'missing-artifact-is-fail', value: 'CLARIFY', declared: true });
  });

  it('applies the same semantics to a missing requirements file', () => {
    expect(runRule('REQ-001', { docs: {} }).status).toBe('NOT_EVALUATED');
    expect(runRule('REQ-001', { docs: {}, input: declared('INGEST') }).status).toBe('FAIL');
  });

  it('fails for duplicate or incomplete markers and is not evaluated for unparseable JSON', () => {
    const doc = requirementsDoc();
    expect(runRule('REQ-001', docs(doc + doc)).status).toBe('FAIL');
    expect(runRule('REQ-001', docs(requirementsDoc(requirementRecord({ version: undefined })))).reason).toContain('invalid or missing version');
    expect(runRule('REQ-001', docs(requirementsDoc(requirementRecord({ sourceId: 'ABC-2' })))).status).toBe('FAIL');
    expect(runRule('REQ-001', docs(`<!-- requirement:jira:${ID} {not json} -->`)).status).toBe('NOT_EVALUATED');
  });
});

describe('REQ-002 content hash integrity', () => {
  it('passes when the stored hash matches and fails when content was edited', () => {
    expect(runRule('REQ-002', docs(requirementsDoc())).status).toBe('PASS');
    const tampered = requirementRecord({ contentHash: 'f'.repeat(64) });
    expect(runRule('REQ-002', docs(requirementsDoc(tampered))).status).toBe('FAIL');
  });

  it('is not evaluated without a usable marker', () => {
    expect(runRule('REQ-002', docs('# Requirements\n')).status).toBe('NOT_EVALUATED');
    expect(runRule('REQ-002', { docs: {} }).status).toBe('NOT_EVALUATED');
  });
});

describe('REQ-003 acceptance criteria present', () => {
  it('passes with criteria, fails without, and is not evaluated without a marker', () => {
    expect(runRule('REQ-003', docs(requirementsDoc())).reason).toBe('3 acceptance criteria are present.');
    expect(runRule('REQ-003', docs(requirementsDoc(requirementRecord({ acceptanceCriteria: [] })))).status).toBe('FAIL');
    expect(runRule('REQ-003', docs('# Requirements\n')).status).toBe('NOT_EVALUATED');
  });
});

describe('REQ-004 Jira source-version comparison (J1-J9)', () => {
  const snapshot = (overrides = {}): unknown => ({ fetchedAt: '2026-12-30T14:07:01Z', normalized: requirementRecord(overrides) });

  it('J1: same sourceId, version, updatedAt, hash and criteria → PASS (mixed basis)', () => {
    const check = runRule('REQ-004', { ...docs(requirementsDoc()), snapshot: snapshot() });
    expect(check).toMatchObject({ status: 'PASS', evidenceBasis: 'mixed', evidenceRefs: ['input:snapshot.json', 'orchestrator:docs/requirements.md'] });
    expect(check.reason).toContain('not authenticated');
  });

  it('J2: same version but different acceptance criteria → FAIL', () => {
    expect(runRule('REQ-004', { ...docs(requirementsDoc()), snapshot: snapshot({ acceptanceCriteria: ['Other'] }) }).status).toBe('FAIL');
  });

  it('J3: updatedAt differing only in offset format → NOT_EVALUATED (exact matching only)', () => {
    const check = runRule('REQ-004', { ...docs(requirementsDoc()), snapshot: snapshot({ updatedAt: '2026-12-28T14:03:07.794+00:00' }) });
    expect(check).toMatchObject({ status: 'NOT_EVALUATED' });
    expect(check.reason).toContain('Step 7');
  });

  it('J4: marker version missing or empty → NOT_EVALUATED', () => {
    expect(runRule('REQ-004', { ...docs(requirementsDoc(requirementRecord({ version: undefined }))), snapshot: snapshot() }).reason).toContain('Step 6');
    expect(runRule('REQ-004', { ...docs(requirementsDoc(requirementRecord({ version: '' }))), snapshot: snapshot() }).status).toBe('NOT_EVALUATED');
  });

  it('J5: snapshot hash does not match its own content → NOT_EVALUATED', () => {
    expect(runRule('REQ-004', { ...docs(requirementsDoc()), snapshot: snapshot({ contentHash: 'f'.repeat(64) }) }).reason).toContain('Step 4');
  });

  it('J6: snapshot for a different requirement → NOT_EVALUATED', () => {
    expect(runRule('REQ-004', { ...docs(requirementsDoc()), snapshot: snapshot({ sourceId: 'ABC-2' }) }).reason).toContain('Step 3');
  });

  it('J7: versions differ even though content hashes are equal → NOT_EVALUATED, never PASS', () => {
    const check = runRule('REQ-004', { ...docs(requirementsDoc()), snapshot: snapshot({ version: '2027-01-01T00:00:00.000+0000', updatedAt: '2027-01-01T00:00:00.000+0000' }) });
    expect(check.status).toBe('NOT_EVALUATED');
  });

  it('J8: no snapshot supplied → NOT_EVALUATED', () => {
    expect(runRule('REQ-004', docs(requirementsDoc())).reason).toContain('Step 1');
  });

  it('J9: marker fails REQ-002 → REQ-004 NOT_EVALUATED while REQ-002 FAILs', () => {
    const fixture = { ...docs(requirementsDoc(requirementRecord({ contentHash: 'f'.repeat(64) }))), snapshot: snapshot() };
    expect(runRule('REQ-004', fixture).reason).toContain('Step 5');
    expect(runRule('REQ-002', fixture).status).toBe('FAIL');
  });

  it('treats malformed or shapeless snapshots as not evaluated', () => {
    expect(runRule('REQ-004', { ...docs(requirementsDoc()), snapshot: '{"normalized":' }).reason).toContain('Step 2');
    expect(runRule('REQ-004', { ...docs(requirementsDoc()), snapshot: { fetchedAt: 'x' } }).reason).toContain('Step 2');
    expect(runRule('REQ-004', { ...docs(requirementsDoc()), snapshot: { normalized: { source: 'jira', sourceId: ID } } }).reason).toContain('shape check');
  });

  it('keeps the shared version constant exact', () => {
    expect(VERSION).toBe('2026-12-28T14:03:07.794+0000');
  });
});

describe('REQ-005 requirement delta record', () => {
  const hash = requirementRecord().contentHash as string;

  it('passes when toHash matches and fails when it differs', () => {
    expect(runRule('REQ-005', docs(requirementsDoc(requirementRecord(), deltaMarker(hash)))).status).toBe('PASS');
    expect(runRule('REQ-005', docs(requirementsDoc(requirementRecord(), deltaMarker('d'.repeat(64))))).status).toBe('FAIL');
  });

  it('is not evaluated when the record is absent or malformed', () => {
    expect(runRule('REQ-005', docs(requirementsDoc())).reason).toContain('No requirement-delta record');
    const malformed = `<!-- requirement-delta:jira:${ID} {"toHash":1} -->\n`;
    expect(runRule('REQ-005', docs(requirementsDoc(requirementRecord(), malformed))).reason).toContain('cannot be parsed');
  });
});
