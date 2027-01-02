import {
  ID, cleanupFixtures, documentationMapDoc, itemStatuses, requirementRecord, requirementsDoc, runRule, traceabilityDoc,
} from './harness.js';

afterEach(cleanupFixtures);

const record = requirementRecord();
const hash = record.contentHash as string;

describe('DOC-001 documentation map covers the requirement', () => {
  it('passes for a CRLF map, which the reused helper needs normalized', () => {
    const map = documentationMapDoc('[requirements](./requirements.md)').replace(/\n/g, '\r\n');
    expect(runRule('DOC-001', { docs: { 'docs/documentation-map.md': map } }).status).toBe('PASS');
  });

  it('fails when no row names the requirement', () => {
    const map = documentationMapDoc('[requirements](./requirements.md)').replace(`| ${ID} |`, '| ABC-2 |');
    expect(runRule('DOC-001', { docs: { 'docs/documentation-map.md': map } }).status).toBe('FAIL');
  });
});

describe('DOC-002 mapped artifacts exist', () => {
  const map = documentationMapDoc(
    '[requirements](./requirements.md), [missing](./missing.md)',
    '[source](../../bookstore-app/src/a.ts)',
    '`docs/architecture.md`',
    'Product README (see repository)',
    '[site](https://example.org/page)',
  ).replace('| Jira | `docs/architecture.md`', '| Jira + user clarifications | `docs/architecture.md`');
  const docs = { 'docs/documentation-map.md': map, 'docs/requirements.md': '# R', 'docs/architecture.md': '# A' };

  it('checks links, plain paths and every source variant; external and unnamed cells are not evaluated', () => {
    const check = runRule('DOC-002', { docs, product: { 'src/a.ts': 'x' } });
    expect(itemStatuses(check)).toEqual({
      './requirements.md': 'PASS',
      './missing.md': 'FAIL',
      '../../bookstore-app/src/a.ts': 'PASS',
      'docs/architecture.md': 'PASS',
      'row-8': 'NOT_EVALUATED',
      'https://example.org/page': 'NOT_EVALUATED',
    });
  });

  it('does not evaluate product links without a product root', () => {
    expect(itemStatuses(runRule('DOC-002', { docs }))['../../bookstore-app/src/a.ts']).toBe('NOT_EVALUATED');
  });
});

describe('DOC-003 documentation quality', () => {
  it('checks every docs/*.md H1 and internal link, skipping external and anchor links', () => {
    const check = runRule('DOC-003', {
      docs: {
        'docs/a.md': '# A\n[b](./b.md) [gone](./gone.md) [web](https://example.org) [top](#a)',
        'docs/b.md': 'No title',
        'docs/nested/c.md': 'ignored: not directly under docs',
      },
    });
    expect(itemStatuses(check)).toEqual({
      'h1:docs/a.md': 'PASS',
      'h1:docs/b.md': 'FAIL',
      'link:docs/a.md -> ./b.md': 'PASS',
      'link:docs/a.md -> ./gone.md': 'FAIL',
    });
  });

  it('does not evaluate links that leave the orchestrator root without a product root', () => {
    const check = runRule('DOC-003', { docs: { 'docs/a.md': '# A\n[p](../../bookstore-app/README.md)' } });
    expect(check.status).toBe('PARTIAL');
    expect(check.items?.find((item) => item.id.startsWith('link:'))?.reason).toContain('no product root was supplied');
  });
});

describe('DOC-004 acceptance criteria mapped exactly once', () => {
  const fixture = (trace: string, requirements = requirementsDoc(record)): { docs: Record<string, string> } => ({
    docs: { 'docs/test-traceability.md': trace, 'docs/requirements.md': requirements },
  });

  it('passes when every index 1..N is mapped once', () => {
    expect(runRule('DOC-004', fixture(traceabilityDoc(hash, [1, 2, 3]))).status).toBe('PASS');
  });

  it('fails missing, duplicated, out-of-range and invalid indexes', () => {
    const trace = traceabilityDoc(hash, [1, 1, 4]).replace(/\n$/, '\n| x | Scenario | [t](a.ts) |\n');
    expect(itemStatuses(runRule('DOC-004', fixture(trace)))).toEqual({
      'AC-1': 'FAIL', 'AC-2': 'FAIL', 'AC-3': 'FAIL', 'AC-out-of-range-4': 'FAIL', 'row-10': 'FAIL',
    });
  });

  it('is not evaluated for another requirement, a missing table or an unusable marker', () => {
    expect(runRule('DOC-004', fixture(traceabilityDoc(hash, [1, 2, 3]).replace(`# ${ID}`, '# ABC-2'))).reason).toContain('not titled for this requirement');
    expect(runRule('DOC-004', fixture(`# ${ID} Test Traceability\n`)).reason).toContain('No "AC index" table');
    expect(runRule('DOC-004', fixture(traceabilityDoc(hash, [1]), '# Requirements\n')).status).toBe('NOT_EVALUATED');
  });
});

describe('DOC-005 traceability hash', () => {
  const run = (trace: string): string =>
    runRule('DOC-005', { docs: { 'docs/test-traceability.md': trace, 'docs/requirements.md': requirementsDoc(record) } }).status;

  it('passes a matching hash, fails a different hash and is not evaluated without one', () => {
    expect(run(traceabilityDoc(hash, [1]))).toBe('PASS');
    expect(run(traceabilityDoc('c'.repeat(64), [1]))).toBe('FAIL');
    expect(run(traceabilityDoc(hash, [1]).replace('content hash', 'hash'))).toBe('NOT_EVALUATED');
  });
});

describe('DOC-006 linked acceptance tests exist', () => {
  const docs = { 'docs/test-traceability.md': traceabilityDoc(hash, [1, 2]), 'docs/requirements.md': requirementsDoc(record) };

  it('passes present tests, fails missing tests, and is not evaluated without a product root', () => {
    expect(runRule('DOC-006', { docs, product: { 'tests/acceptance/a.test.ts': 'x' } }).status).toBe('PASS');
    expect(runRule('DOC-006', { docs, product: {} }).status).toBe('FAIL');
    expect(runRule('DOC-006', { docs }).status).toBe('NOT_EVALUATED');
  });
});
