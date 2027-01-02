import { ID, cleanupFixtures, designReviewDoc, drBlock, itemStatuses, planDoc, runRule, taskBlock } from './harness.js';

afterEach(cleanupFixtures);

const plan = (...blocks: string[]): Record<string, string> => ({ 'docs/impl-plan.md': planDoc(...blocks) });

describe('PLN-001 tasks well formed', () => {
  it('passes complete tasks and ignores non-TASK blocks such as P2-TASK', () => {
    const text = `${planDoc(taskBlock('TASK-001'))}\n\n### P2-TASK-001 — Other\n- **Complexity**: Huge`;
    const check = runRule('PLN-001', { docs: { 'docs/impl-plan.md': text } });
    expect(itemStatuses(check)).toEqual({ 'TASK-001': 'PASS' });
  });

  it('fails missing fields, empty acceptance criteria and invalid complexity', () => {
    const check = runRule('PLN-001', { docs: plan(
      taskBlock('TASK-001', { Complexity: 'Huge' }),
      taskBlock('TASK-002', { 'Requirement Reference': '__omit__' }),
      taskBlock('TASK-003', { 'Acceptance Criteria': '__omit__' }),
    ) });
    expect(itemStatuses(check)).toEqual({ 'TASK-001': 'FAIL', 'TASK-002': 'FAIL', 'TASK-003': 'FAIL' });
  });

  it('is not evaluated without tasks', () => {
    expect(runRule('PLN-001', { docs: plan() }).status).toBe('NOT_EVALUATED');
  });
});

describe('PLN-002 dependencies', () => {
  it('passes existing acyclic dependencies', () => {
    expect(runRule('PLN-002', { docs: plan(taskBlock('TASK-001'), taskBlock('TASK-002', { Dependencies: 'TASK-001' })) }).status).toBe('PASS');
  });

  it('fails unknown dependencies and every task on a cycle', () => {
    const check = runRule('PLN-002', { docs: plan(
      taskBlock('TASK-001', { Dependencies: 'TASK-003' }),
      taskBlock('TASK-002', { Dependencies: 'TASK-009' }),
      taskBlock('TASK-003', { Dependencies: 'TASK-001' }),
      taskBlock('TASK-004', { Dependencies: 'TASK-001' }),
      taskBlock('TASK-005', { Dependencies: 'TASK-005' }),
    ) });
    expect(itemStatuses(check)).toEqual({ 'TASK-001': 'FAIL', 'TASK-002': 'FAIL', 'TASK-003': 'FAIL', 'TASK-004': 'PASS', 'TASK-005': 'FAIL' });
  });
});

describe('PLN-003 cited design review findings', () => {
  const docs = (review: string | null, ...blocks: string[]): Record<string, string> => ({
    ...plan(...blocks),
    ...(review === null ? {} : { 'docs/design-review.md': review }),
  });

  it('passes citations that exist and fails citations that do not', () => {
    const check = runRule('PLN-003', { docs: docs(designReviewDoc(drBlock('DR-001')), taskBlock('TASK-001', { Description: 'Covers DR-001 and DR-007.' })) });
    expect(itemStatuses(check)).toEqual({ 'DR-001': 'PASS', 'DR-007': 'FAIL' });
  });

  it('is not evaluated without citations or without the design review', () => {
    expect(runRule('PLN-003', { docs: docs(designReviewDoc(drBlock('DR-001')), taskBlock('TASK-001')) }).status).toBe('NOT_EVALUATED');
    expect(runRule('PLN-003', { docs: docs(null, taskBlock('TASK-001', { Description: 'DR-001' })) }).status).toBe('NOT_EVALUATED');
  });
});

describe('PLN-004 requirement references', () => {
  it('fails incorrect requirement references', () => {
    const check = runRule('PLN-004', { docs: plan(taskBlock('TASK-001'), taskBlock('TASK-002', { 'Requirement Reference': `X${ID}` })) });
    expect(itemStatuses(check)).toEqual({ 'TASK-001': 'PASS', 'TASK-002': 'FAIL' });
  });
});
