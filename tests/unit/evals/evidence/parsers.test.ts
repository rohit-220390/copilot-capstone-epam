import {
  containsToken,
  findRequirementMarker,
  inspectRequirement,
  linkFilePath,
  normalizeHeading,
  parseChangelogEntries,
  parseDocumentationMapRows,
  parseHeadings,
  parseIdBlocks,
  parseMarkdownLinks,
  plainArtifactPath,
} from '../../../../src/evals/evidence/parsers.js';

describe('Markdown parsing', () => {
  it('ignores headings and links inside fenced code blocks and handles CRLF', () => {
    const text = '# Title\r\n```\r\n## Hidden\r\n[x](hidden.md)\r\n```\r\n## Shown\r\n[y](<a file.md>) ![img](i.png "t")';
    expect(parseHeadings(text).map((heading) => [heading.level, heading.text])).toEqual([[1, 'Title'], [2, 'Shown']]);
    expect(parseMarkdownLinks(text).map((link) => link.target)).toEqual(['a file.md', 'i.png']);
  });

  it('normalizes headings for exact alias matching', () => {
    expect(normalizeHeading('2.1. Components, Interfaces & Dependencies:')).toBe('components, interfaces and dependencies');
    expect(normalizeHeading('Error\u2013Handling   Strategy')).toBe('error-handling strategy');
  });

  it('extracts local link paths and skips external or anchor-only targets', () => {
    expect(linkFilePath('./a%20b.md#section')).toBe('./a b.md');
    for (const target of ['https://x.org', '#top', 'mailto:someone', '']) expect(linkFilePath(target)).toBeNull();
  });

  it('matches whole tokens only', () => {
    expect(containsToken('See ABC-1.', 'ABC-1')).toBe(true);
    expect(containsToken('See ABC-12', 'ABC-1')).toBe(false);
    expect(containsToken('XABC-1', 'ABC-1')).toBe(false);
  });
});

describe('ID blocks and fields', () => {
  it('parses `### PREFIX-NNN` blocks up to the next level-3-or-higher heading, with continuation lines', () => {
    const text = [
      '### TASK-001: First', '- **Complexity**: Low', '- **Acceptance Criteria**:', '  1. One', '#### Detail', '- **Files**: `a/b.ts`',
      '### P2-TASK-001 — Other', '- **Complexity**: High', '### TASK-002', '- **Disposition — Resolved:** done',
    ].join('\n');
    const blocks = parseIdBlocks(text, 'TASK');
    expect(blocks.map((block) => block.id)).toEqual(['TASK-001', 'TASK-002']);
    expect(blocks[0].fields.get('Acceptance Criteria')?.continuation).toEqual(['1. One', '#### Detail']);
    expect(blocks[0].fields.get('Files')?.value).toBe('`a/b.ts`');
    expect(blocks[1].fields.get('Disposition — Resolved')?.value).toBe('done');
  });
});

describe('tables and changelog entries', () => {
  it('reads documentation map rows for every source variant', () => {
    const text = '| Requirement | Source | Repository Artifact | Impact Type |\n|---|---|---|---|\n| A-1 | Jira + notes | [x](./x.md) | y |\n| A-1 | Jira | `docs/z.md` | y |';
    const rows = parseDocumentationMapRows(text);
    expect(rows.map((row) => [row.source, row.line])).toEqual([['Jira + notes', 3], ['Jira', 4]]);
    expect(plainArtifactPath(rows[1].artifactCell)).toBe('docs/z.md');
    expect(plainArtifactPath('Product README')).toBeNull();
  });

  it('collects changelog entries after the region marker with their direct subheadings', () => {
    const text = '# C\n## [0] - before\n<!-- m -->\n## [1] - one\n### Added - X-1\n## Not an entry\n### Orphan\n## [2] - two';
    expect(parseChangelogEntries(text, '<!-- m -->')).toEqual([
      { heading: '[1] - one', line: 4, subheadings: ['Added - X-1'] },
      { heading: '[2] - two', line: 8, subheadings: [] },
    ]);
  });
});

describe('requirement markers', () => {
  it('distinguishes absent, duplicate, unparseable and present markers', () => {
    const marker = '<!-- requirement:jira:A-1 {"a":1} -->';
    expect(findRequirementMarker('', 'jira', 'A-1')).toEqual({ state: 'absent' });
    expect(findRequirementMarker(marker + marker, 'jira', 'A-1')).toEqual({ state: 'duplicate' });
    expect(findRequirementMarker('<!-- requirement:jira:A-1 {"a":1,"a":2} -->', 'jira', 'A-1')).toEqual({ state: 'unparseable' });
    expect(findRequirementMarker(marker, 'jira', 'A-1')).toEqual({ state: 'present', value: { a: 1 } });
    expect(findRequirementMarker(marker, 'jira', 'A-10')).toEqual({ state: 'absent' });
  });

  it('keeps version problems separate from the fields needed for hashing', () => {
    const value = { source: 'jira', sourceId: 'A-1', title: 't', description: 'd', acceptanceCriteria: [], contentHash: 'a'.repeat(64), links: [] };
    const inspection = inspectRequirement(value, 'jira', 'A-1');
    expect(inspection.record).not.toBeNull();
    expect(inspection.problems).toEqual(['invalid or missing version', 'invalid or missing updatedAt']);
    expect(inspectRequirement({ ...value, contentHash: 'bad' }, 'jira', 'A-1').record).toBeNull();
  });
});
