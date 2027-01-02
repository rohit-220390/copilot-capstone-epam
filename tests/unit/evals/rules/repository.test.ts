import { ARCHITECTURE, cleanupFixtures, itemStatuses, runRule } from './harness.js';

afterEach(cleanupFixtures);

describe('REP-001 secret-like content in evaluated artifacts', () => {
  it('passes clean artifacts and ignores artifacts that do not exist', () => {
    const check = runRule('REP-001', { docs: { 'docs/architecture.md': ARCHITECTURE, 'docs/notes.md': '# Notes' } });
    expect(itemStatuses(check)).toEqual({ 'docs/architecture.md': 'PASS', 'docs/notes.md': 'PASS' });
  });

  it('fails an artifact with a credential pattern and reports only pattern names and lines', () => {
    const check = runRule('REP-001', { docs: { 'docs/notes.md': '# Notes\n\npassword = "correct-horse-9"\n' } });
    expect(check.status).toBe('FAIL');
    const reason = check.items?.find((item) => item.id === 'docs/notes.md')?.reason ?? '';
    expect(reason).toBe('1 secret-like match(es) (hardcoded-credential) at line(s) 3.');
    expect(JSON.stringify(check)).not.toContain('correct-horse-9');
  });

  it('does not scan product files or supplied inputs', () => {
    const check = runRule('REP-001', { docs: { 'docs/a.md': '# A' }, product: { 'src/secret.ts': 'password = "correct-horse-9"' } });
    expect(Object.keys(itemStatuses(check))).toEqual(['docs/a.md']);
  });

  it('is not evaluated when no artifact exists', () => {
    expect(runRule('REP-001', { docs: {} }).status).toBe('NOT_EVALUATED');
  });
});
