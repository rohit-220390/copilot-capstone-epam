import { ID, cleanupFixtures, designReviewDoc, drBlock, itemStatuses, runRule } from './harness.js';

afterEach(cleanupFixtures);

const review = (...blocks: string[]): { docs: Record<string, string> } => ({ docs: { 'docs/design-review.md': designReviewDoc(...blocks) } });

describe('DRV-001 findings well formed', () => {
  it('passes well-formed findings', () => {
    expect(runRule('DRV-001', review(drBlock('DR-001'), drBlock('DR-002', { Type: 'Decision', Severity: 'Low' }))).status).toBe('PASS');
  });

  it('fails missing fields, invalid enumerations and duplicate IDs', () => {
    const check = runRule('DRV-001', review(
      drBlock('DR-001', { Recommendation: '' }),
      drBlock('DR-002', { Severity: 'Critical' }),
      drBlock('DR-003', { Type: 'Bug' }),
      drBlock('DR-003'),
    ));
    expect(itemStatuses(check)).toEqual({ 'DR-001': 'FAIL', 'DR-002': 'FAIL', 'DR-003': 'FAIL', 'DR-003#2': 'FAIL' });
    expect(check.items?.find((item) => item.id === 'DR-001')?.reason).toBe('missing Recommendation');
  });

  it('is not evaluated when the review has no findings', () => {
    expect(runRule('DRV-001', review()).status).toBe('NOT_EVALUATED');
  });
});

describe('DRV-002 findings cite the requirement', () => {
  it('fails an incorrect or missing requirement reference', () => {
    const check = runRule('DRV-002', review(
      drBlock('DR-001'),
      drBlock('DR-002', { 'Requirement Reference': `${ID}2: other` }),
      drBlock('DR-003', { 'Requirement Reference': '' }),
    ));
    expect(itemStatuses(check)).toEqual({ 'DR-001': 'PASS', 'DR-002': 'FAIL', 'DR-003': 'FAIL' });
  });
});

describe('DRV-003 unresolved Blocking findings', () => {
  it('accepts a resolved label or a disposition value that begins with Resolved', () => {
    const check = runRule('DRV-003', review(
      drBlock('DR-001', { Severity: 'Blocking', 'Disposition — Resolved': 'see tests' }),
      drBlock('DR-002', { Severity: 'Blocking', Disposition: 'Resolved in TASK-002' }),
      drBlock('DR-003', { Severity: 'Medium' }),
    ));
    expect(check.status).toBe('PASS');
  });

  it('fails a Blocking finding without a Resolved disposition, including "Not Resolved"', () => {
    const check = runRule('DRV-003', review(
      drBlock('DR-001', { Severity: 'Blocking' }),
      drBlock('DR-002', { Severity: 'Blocking', Disposition: 'Not Resolved' }),
      drBlock('DR-003', { Severity: 'Blocking', 'Disposition — Unresolved': 'open' }),
    ));
    expect(itemStatuses(check)).toEqual({ 'DR-001': 'FAIL', 'DR-002': 'FAIL', 'DR-003': 'FAIL' });
  });

  it('does not evaluate a finding whose severity is invalid', () => {
    expect(itemStatuses(runRule('DRV-003', review(drBlock('DR-001', { Severity: 'Severe' }))))).toEqual({ 'DR-001': 'NOT_EVALUATED' });
  });
});
