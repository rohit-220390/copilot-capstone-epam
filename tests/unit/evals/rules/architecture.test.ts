import { ARCHITECTURE, ID, cleanupFixtures, evidenceInput, itemStatuses, runRule, workflow } from './harness.js';

afterEach(cleanupFixtures);

const arch = (text: string): { docs: Record<string, string> } => ({ docs: { 'docs/architecture.md': text } });

describe('ARC-001 heading aliases', () => {
  it('matches every documented alias, including the numbered observed components heading', () => {
    const check = runRule('ARC-001', arch(ARCHITECTURE));
    expect(check.status).toBe('PASS');
    expect(itemStatuses(check)).toMatchObject({ h1: 'PASS', 'Component Architecture': 'PASS', 'Error Handling Strategy': 'PASS' });
  });

  it('accepts the skill heading form, subsection numbering, trailing punctuation and "&"', () => {
    const text = ARCHITECTURE.replace('## 2. Components, Interfaces, and Dependencies', '## Component Architecture:')
      .replace('## 7. Error Handling Strategy', '## 7.1 Error Handling Strategy.');
    expect(runRule('ARC-001', arch(text)).status).toBe('PASS');
    const ampersand = ARCHITECTURE.replace('## 2. Components, Interfaces, and Dependencies', '## Components, Interfaces, & Dependencies');
    expect(itemStatuses(runRule('ARC-001', arch(ampersand)))['Component Architecture']).toBe('PASS');
    const noSerialComma = ARCHITECTURE.replace('## 2. Components, Interfaces, and Dependencies', '## Components, Interfaces & Dependencies');
    expect(itemStatuses(runRule('ARC-001', arch(noSerialComma)))['Component Architecture']).toBe('FAIL');
  });

  it.each([
    ['a near-miss heading', '## 3. Data Flow', '## Data Flow Notes'],
    ['a prefix-only heading', '## 2. Components, Interfaces, and Dependencies', '## Components Roadmap'],
    ['a level-3 heading', '## 3. Data Flow', '### Data Flow'],
    ['a heading inside a fenced code block', '## 3. Data Flow', '```\n## Data Flow\n```'],
  ])('rejects %s', (_name, from, to) => {
    const check = runRule('ARC-001', arch(ARCHITECTURE.replace(from, to)));
    expect(check.status).toBe('FAIL');
    expect(Object.values(itemStatuses(check)).filter((status) => status === 'FAIL')).toHaveLength(1);
  });

  it('passes a duplicated required section but records the duplicate', () => {
    const check = runRule('ARC-001', arch(`${ARCHITECTURE}\n\n## Data Flow`));
    expect(check.status).toBe('PASS');
    expect(check.items?.find((item) => item.id === 'Data Flow')?.reason).toBe('Present (2 matching headings).');
  });

  it('fails without an H1 and applies missing-artifact semantics', () => {
    expect(itemStatuses(runRule('ARC-001', arch(ARCHITECTURE.replace(/^# .*$/m, 'Title'))))).toMatchObject({ h1: 'FAIL' });
    expect(runRule('ARC-001', { docs: {} }).status).toBe('NOT_EVALUATED');
    expect(runRule('ARC-001', { docs: {}, input: evidenceInput(workflow('ARCHITECTURE')) }).status).toBe('FAIL');
  });

  it('is not applicable before ARCHITECTURE is reached', () => {
    expect(runRule('ARC-001', { ...arch(ARCHITECTURE), input: evidenceInput(workflow('CLARIFY')) }).status).toBe('NOT_APPLICABLE');
  });
});

describe('ARC-002 requirement citation', () => {
  it('requires the exact requirement token', () => {
    expect(runRule('ARC-002', arch(ARCHITECTURE)).status).toBe('PASS');
    expect(runRule('ARC-002', arch(ARCHITECTURE.replace(ID, `${ID}2`))).status).toBe('FAIL');
  });
});
