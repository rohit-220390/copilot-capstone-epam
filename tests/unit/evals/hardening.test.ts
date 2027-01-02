import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCli } from '../../../src/evals/cli.js';
import { renderHtmlReport } from '../../../src/evals/html-report.js';
import { serializeResult } from '../../../src/evals/integrity.js';
import { captureSubjectRoot, resolveEvidenceRoot } from '../../../src/evals/evidence/roots.js';
import { parseEvidenceInput } from '../../../src/evals/evidence/input.js';
import { EvalStore } from '../../../src/evals/store.js';
import { containsAbsolutePath, maskAbsolutePaths, sanitizeForPersistence } from '../../../src/evals/util/sanitize.js';
import { SOURCE_ID, T1, T2, cleanupWorkspaces, workspace } from './store-fixtures.js';

jest.setTimeout(60_000);
afterEach(cleanupWorkspaces);

const ABSOLUTE_SAMPLES = ['C:/Users/someone/secret.md', 'D:\\work\\repo\\x.ts', '/home/someone/x.md', '\\\\server\\share\\x.md'];

describe('absolute path masking', () => {
  it.each(ABSOLUTE_SAMPLES)('detects and masks %s with a stable digest label', (path) => {
    expect(containsAbsolutePath(`see ${path} here`)).toBe(true);
    const masked = maskAbsolutePaths(`see ${path} here`);
    expect(masked).toMatch(/^see \[absolute-path:[0-9a-f]{12}\] here$/);
    expect(maskAbsolutePaths(`see ${path} here`)).toBe(masked);
  });

  it.each(['docs/requirements.md', '../../bookstore-app/src/a.ts', './b.md', 'https://example.org/a/b', '20/22 (90.9%)', 'n/a', 'link:docs/a.md -> ./b.md'])(
    'leaves relative paths, URLs and ratios unchanged: %s',
    (text) => {
      expect(containsAbsolutePath(text)).toBe(false);
      expect(sanitizeForPersistence(text)).toBe(text);
    },
  );

  it('never persists or renders absolute link targets written in artifacts', () => {
    const space = workspace();
    space.write('sdlc/docs/documentation-map.md', [
      '# Documentation Map', '', '| Requirement | Source | Repository Artifact | Impact Type |', '|---|---|---|---|',
      `| ${SOURCE_ID} | Jira | [abs](C:/Users/someone/private/map.md) | x |`, '',
    ].join('\n'));
    space.write('sdlc/docs/guide.md', '# Guide\n[abs](/home/someone/private/guide.md)\n');
    space.write('sdlc/docs/test-traceability.md', [
      `# ${SOURCE_ID} Test Traceability`, '', '| AC index | Scenario | Test |', '|---|---|---|', '| 1 | S | [t](D:/work/private/t.test.ts) |', '',
    ].join('\n'));
    const result = space.run();
    const stored = serializeResult(result);
    const html = renderHtmlReport(result, 'a'.repeat(64));
    for (const text of [stored, html]) {
      expect(text).not.toMatch(/someone|private|D:\/work/);
      expect(text).toContain('[absolute-path:');
    }
  });

  it('rejects absolute paths in declared evidence text', () => {
    const base = { schemaVersion: 1, requirement: { source: 'jira', sourceId: SOURCE_ID } };
    expect(() => parseEvidenceInput({ ...base, workflow: { completedThrough: 'PLAN', provenance: 'C:\\Users\\someone\\notes.txt' } }))
      .toThrow('workflow.provenance contains an absolute path');
    expect(() => parseEvidenceInput({ ...base, delivery: { draftPr: 'created', provenance: 'ok', prReference: 'https://github.com/o/r/pull/1' } })).not.toThrow();
  });
});

describe('CLI error output', () => {
  const run = (args: string[], cwd: string): { code: number; err: string } => {
    const err: string[] = [];
    const code = runCli(args, { cwd, stdout: () => undefined, stderr: (line) => err.push(line), now: () => new Date(T1) });
    return { code, err: err.join('\n') };
  };

  it('redacts credential-like arguments and email addresses echoed in errors', () => {
    const { root } = workspace();
    const token = run(['list', 'Bearer abc123def456ghi'], root);
    expect(token.code).toBe(1);
    expect(token.err).not.toContain('abc123def456ghi');
    expect(token.err).toContain('[REDACTED]');
    expect(run(['someone@example.com'], root).err).not.toContain('someone@example.com');
  });
});

describe('store tampering and unsafe identifiers', () => {
  const persisted = (): { store: EvalStore; id: string } => {
    const space = workspace();
    const store = new EvalStore(space.evalsDir);
    return { store, id: store.persist(space.run(T1)).evalRunId };
  };

  it('detects tampering with the index alone', () => {
    const { store, id } = persisted();
    const text = readFileSync(store.indexPath, 'utf-8');
    const tampered = text.replace(/"deterministicPassRate":[^,]+/, '"deterministicPassRate":0.123');
    expect(tampered).not.toBe(text);
    writeFileSync(store.indexPath, tampered);
    expect(() => store.verify(id)).toThrow('index entry does not match the result');
  });

  it.each(['../escape', 'a/b', '.hidden', 'x'.repeat(65)])('rejects the unsafe indexed run ID %s', (unsafe) => {
    const { store, id } = persisted();
    writeFileSync(store.indexPath, readFileSync(store.indexPath, 'utf-8').replace(`"evalRunId":"${id}"`, `"evalRunId":${JSON.stringify(unsafe)}`));
    expect(() => store.readIndex()).toThrow('invalid evalRunId');
  });
});

describe('Evals output does not alter the evaluated subject', () => {
  it('keeps the fingerprint stable when results, reports, index and lock exist under the repository .gitignore', () => {
    const space = workspace();
    const ignore = readFileSync('.gitignore', 'utf-8').split(/\r?\n/);
    for (const line of ['evals/results/', 'evals/reports/', 'evals/index.jsonl', 'evals/index.jsonl.lock']) expect(ignore).toContain(line);
    space.write('sdlc/.gitignore', `${ignore.filter((line) => line.startsWith('evals/')).join('\n')}\n`);
    execFileSync('git', ['init', '-q'], { cwd: space.root, stdio: 'pipe' });
    const root = resolveEvidenceRoot('orchestrator', space.root);
    const before = captureSubjectRoot(root).worktreeFingerprint;
    const store = new EvalStore(join(space.root, 'evals'));
    store.persist(space.run(T1), { report: '<html></html>\n' });
    writeFileSync(store.lockPath, '1\n');
    expect(captureSubjectRoot(root).worktreeFingerprint).toBe(before);
  });
});

describe('Revision 4 invariants across a complete run', () => {
  it('keeps gates separate from states, IMPLEMENTATION limited, no score and no verified approvals', () => {
    const space = workspace();
    const evidence = space.write('inputs/evidence.json', JSON.stringify({
      schemaVersion: 1,
      requirement: { source: 'jira', sourceId: SOURCE_ID },
      workflow: { completedThrough: 'COMPLETE', provenance: 'synthetic' },
      approvals: ['REQUIREMENTS_APPROVAL', 'DESIGN_APPROVAL', 'PLAN_APPROVAL', 'PR', 'IMPLEMENTATION'].map((gate, index) => ({
        id: `a${index}`, gate, decision: 'approved', source: 'human-recorded', recordedAt: '2027-01-01T09:00:00Z', provenance: 'synthetic',
      })),
    }));
    const result = space.run(T2, { evidenceFile: evidence });
    const text = serializeResult(result);
    expect(text).not.toMatch(/"score"|independently-verified-human/);
    const event = result.approvals.find((gate) => gate.kind === 'event')!;
    expect(event).toMatchObject({ gate: 'IMPLEMENTATION', status: 'PARTIAL', correlation: 'unavailable' });
    expect(event).not.toHaveProperty('decision');
    for (const gate of result.approvals) expect(gate.status).not.toBe('PASS');
    expect(result.approvals.filter((gate) => gate.kind === 'state').map((gate) => gate.gate)).toEqual(['REQUIREMENTS_APPROVAL', 'DESIGN_APPROVAL', 'PLAN_APPROVAL', 'PR']);
    expect(result.unsupportedCapabilities.map((capability) => capability.id)).toEqual(expect.arrayContaining([
      'UC-IMPLEMENTATION-GATE-TRIGGER', 'UC-IMPLEMENTATION-EVENT-CORRELATION', 'UC-GATE-ITERATION-CORRELATION',
    ]));
    expect(result.summaries.byDimension['defect-detection']).toMatchObject({ status: null, support: 'unsupported' });
  });
});
