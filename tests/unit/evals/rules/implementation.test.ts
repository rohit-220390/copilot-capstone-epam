import { cleanupFixtures, itemStatuses, planDoc, runRule, taskBlock } from './harness.js';

afterEach(cleanupFixtures);

const plan = (files: string): Record<string, string> => ({ 'docs/impl-plan.md': planDoc(taskBlock('TASK-001', { Files: files })) });

describe('IMP-001 planned task files exist', () => {
  it('is not evaluated without a product root', () => {
    expect(runRule('IMP-001', { docs: plan('`bookstore-app/src/a.ts`') })).toMatchObject({ status: 'NOT_EVALUATED', reason: 'No product root was supplied.' });
  });

  it('checks product-prefixed paths only in the product repository', () => {
    const check = runRule('IMP-001', { docs: plan('`bookstore-app/src/a.ts`, `bookstore-app/src/missing.ts`'), product: { 'src/a.ts': 'x' } });
    expect(itemStatuses(check)).toEqual({ 'bookstore-app/src/a.ts': 'PASS', 'bookstore-app/src/missing.ts': 'FAIL' });
  });

  it('accepts unprefixed paths found in either repository and fails paths found in neither', () => {
    const check = runRule('IMP-001', {
      docs: { ...plan('`src/a.ts`, `docs/requirements.md`, `src/none.ts`'), 'docs/requirements.md': '# R' },
      product: { 'src/a.ts': 'x' },
    });
    expect(itemStatuses(check)).toEqual({ 'docs/requirements.md': 'PASS', 'src/a.ts': 'PASS', 'src/none.ts': 'FAIL' });
  });

  it('reports non-file tokens and absolute paths as not evaluated without persisting absolute paths', () => {
    const check = runRule('IMP-001', { docs: plan('`query-builder.ts`, `tests/web`, `src/web/`, `C:\\repo\\bookstore-app\\README.md`'), product: {} });
    expect(check.status).toBe('NOT_EVALUATED');
    expect(Object.keys(itemStatuses(check)).sort()).toEqual([expect.stringMatching(/^absolute-path:[0-9a-f]{12}$/), 'query-builder.ts', 'src/web/', 'tests/web'].sort());
    expect(JSON.stringify(check)).not.toContain('C:\\\\repo');
  });

  it('does not infer correctness from existence: a present file is only PASS for existence', () => {
    const check = runRule('IMP-001', { docs: plan('`src/a.ts`'), product: { 'src/a.ts': '' } });
    expect(check.items?.[0].reason).toBe('Exists (product:src/a.ts).');
  });
});
