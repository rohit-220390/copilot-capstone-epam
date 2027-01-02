import { CHANGELOG_MARKER, ID, cleanupFixtures, evidenceInput, runRule, workflow } from './harness.js';

afterEach(cleanupFixtures);

const changelog = (...lines: string[]): { docs: Record<string, string> } => ({ docs: { 'docs/changelog.md': ['# Changelog', ...lines, ''].join('\n') } });

describe('PRA-001 changelog association', () => {
  it('passes for the ID in an entry heading (skill format)', () => {
    expect(runRule('PRA-001', changelog(CHANGELOG_MARKER, `## [2027-01-01] - ${ID} - Filters`)).status).toBe('PASS');
  });

  it('passes for the ID in a ### heading within an entry (current format)', () => {
    expect(runRule('PRA-001', changelog(CHANGELOG_MARKER, '## [Unreleased] - 2027-01-01', `### Added - ${ID}: filters`)).status).toBe('PASS');
  });

  it('fails when the ID appears only in entry text', () => {
    expect(runRule('PRA-001', changelog(CHANGELOG_MARKER, '## [Unreleased] - 2027-01-01', '### Changed - Tokenomics', `- Baseline for ${ID}.`)).status).toBe('FAIL');
  });

  it('fails for a partial-token match or a heading outside the entry region', () => {
    expect(runRule('PRA-001', changelog(CHANGELOG_MARKER, `## [1] - ${ID}1 - Other`)).status).toBe('FAIL');
    expect(runRule('PRA-001', changelog(`## [0] - ${ID} - before marker`, CHANGELOG_MARKER, '## [1] - other')).status).toBe('FAIL');
  });

  it('ignores ### headings that are not within an entry', () => {
    expect(runRule('PRA-001', changelog(CHANGELOG_MARKER, `### ${ID} orphan heading`)).status).toBe('FAIL');
  });

  it('uses the whole file when no region marker exists', () => {
    expect(runRule('PRA-001', changelog(`## [1] - ${ID} - entry`)).status).toBe('PASS');
  });

  it('is not applicable before PR_READY and fails a missing changelog once PR_READY is declared', () => {
    expect(runRule('PRA-001', { ...changelog(), input: evidenceInput(workflow('VERIFY')) }).status).toBe('NOT_APPLICABLE');
    expect(runRule('PRA-001', { docs: {}, input: evidenceInput(workflow('PR_READY')) }).status).toBe('FAIL');
  });
});

describe('PRA-002 draft pull request', () => {
  it('passes created, fails not-created and is not evaluated without delivery evidence', () => {
    const delivery = (draftPr: string): Record<string, unknown> => evidenceInput({ delivery: { draftPr, provenance: 'synthetic' } });
    expect(runRule('PRA-002', { input: delivery('created') })).toMatchObject({ status: 'PASS', evidenceBasis: 'declared', evidenceRefs: ['input:evidence.json'] });
    expect(runRule('PRA-002', { input: delivery('not-created') }).status).toBe('FAIL');
    expect(runRule('PRA-002', { input: evidenceInput() }).status).toBe('NOT_EVALUATED');
    expect(runRule('PRA-002', {}).status).toBe('NOT_EVALUATED');
  });
});
