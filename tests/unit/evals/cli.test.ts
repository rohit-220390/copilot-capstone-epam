import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { USAGE, runCli } from '../../../src/evals/cli.js';
import { renderHtmlReport } from '../../../src/evals/html-report.js';
import { parseStoredResult } from '../../../src/evals/integrity.js';
import { RULES, RULESET_VERSION } from '../../../src/evals/ruleset.js';
import { EvalStore } from '../../../src/evals/store.js';
import { requirementRecord, requirementsDoc } from './rules/harness.js';
import { SOURCE_ID, T1, T2, cleanupWorkspaces, workspace, type Workspace } from './store-fixtures.js';

jest.setTimeout(60_000);
afterEach(cleanupWorkspaces);

interface Outcome {
  code: number;
  out: string;
  err: string;
}

function gitWorkspace(): Workspace {
  const space = workspace();
  space.write('sdlc/.gitignore', 'evals/results/\nevals/reports/\nevals/index.jsonl\n');
  execFileSync('git', ['init', '-q'], { cwd: space.root, stdio: 'pipe' });
  return space;
}

function cli(space: Workspace, args: string[], at = T1, cwd = space.root): Outcome {
  const out: string[] = [];
  const err: string[] = [];
  const code = runCli(args, { cwd, stdout: (line) => out.push(line), stderr: (line) => err.push(line), now: () => new Date(at) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const runId = (outcome: Outcome): string => /(?:Created|Reused) (\S+)/.exec(outcome.out)![1];
const store = (space: Workspace): EvalStore => new EvalStore(join(space.root, 'evals'));

describe('usage and argument validation', () => {
  it.each<[string, string[], string]>([
    ['no command', [], USAGE],
    ['an unknown command', ['judge'], 'unknown command "judge"'],
    ['a missing required option', ['run'], '--requirement is required.'],
    ['an unknown option', ['run', '--requirement', SOURCE_ID, '--llm'], 'Unknown option --llm.'],
    ['a duplicated option', ['run', '--requirement', SOURCE_ID, '--requirement', SOURCE_ID], '--requirement was given more than once.'],
    ['an option without a value', ['run', '--requirement'], '--requirement requires a value.'],
    ['an unsupported source', ['run', '--requirement', SOURCE_ID, '--source', 'github'], '--source must be "jira".'],
    ['a positional argument', ['list', 'extra'], 'Unexpected argument "extra".'],
    ['an invalid report format', ['report', '--id', 'x', '--format', 'pdf'], '--format must be html, text or json.'],
    ['an invalid requirement key', ['run', '--requirement', 'abc'], 'Jira issue key'],
  ])('exits 1 for %s', (_name, args, message) => {
    const outcome = cli(gitWorkspace(), args);
    expect(outcome.code).toBe(1);
    expect(outcome.err).toContain(message);
  });

  it('prints usage and exits 0 for --help', () => {
    const outcome = cli(gitWorkspace(), ['--help']);
    expect(outcome).toMatchObject({ code: 0, out: USAGE });
  });

  it('exits 1 for missing or forbidden evidence inputs and outside a git repository', () => {
    const space = gitWorkspace();
    expect(cli(space, ['run', '--requirement', SOURCE_ID, '--evidence', 'none.json']).err).toContain('does not exist');
    space.write('sdlc/.env', 'X=1');
    expect(cli(space, ['run', '--requirement', SOURCE_ID, '--evidence', '.env']).err).toContain('Refusing to read a environment file');
    mkdirSync(join(space.base, 'plain'));
    expect(cli(space, ['rules'], T1, join(space.base, 'plain')).code).toBe(0);
    expect(cli(space, ['run', '--requirement', SOURCE_ID], T1, join(space.base, 'plain')).err).toContain('not inside a git repository');
  });
});

describe('evals run', () => {
  it('creates a result, report and index entry and prints the run summary', () => {
    const space = gitWorkspace();
    const outcome = cli(space, ['run', '--requirement', SOURCE_ID]);
    expect(outcome.code).toBe(0);
    const id = runId(outcome);
    expect(outcome.out).toMatch(/^Created eval-ABC-1-20270102T100000Z-[0-9a-f]{6}$/m);
    expect(outcome.out).toMatch(/^Status: \S+/m);
    expect(outcome.out).toMatch(/^Deterministic pass rate: \d+\/\d+ \(/m);
    expect(outcome.out).toMatch(/^Evaluation coverage: \d+\/\d+ \(/m);
    expect(outcome.out).toContain('not an overall AI quality score');
    expect(outcome.out).toContain(`Report: ${join('evals', 'reports', `${id}.html`)}`);
    const verified = store(space).verify(id);
    expect(readFileSync(store(space).reportPath(id), 'utf-8')).toBe(renderHtmlReport(verified.result, verified.resultSha256));
  });

  it('reuses an identical evaluation and creates a new one with --force-new', () => {
    const space = gitWorkspace();
    const first = runId(cli(space, ['run', '--requirement', SOURCE_ID]));
    const again = cli(space, ['run', '--requirement', SOURCE_ID], T2);
    expect(again.out).toContain(`Reused ${first}`);
    expect(again.out).toContain('use "evals report --id');
    const forced = cli(space, ['run', '--requirement', SOURCE_ID, '--force-new'], T2);
    expect(forced.code).toBe(0);
    expect(runId(forced)).not.toBe(first);
    expect(store(space).readIndex()).toHaveLength(2);
  });

  it('exits 0 when the evaluation itself is FAIL', () => {
    const space = gitWorkspace();
    space.write('sdlc/docs/requirements.md', requirementsDoc(requirementRecord({ sourceId: SOURCE_ID, contentHash: 'f'.repeat(64) })));
    const outcome = cli(space, ['run', '--requirement', SOURCE_ID]);
    expect(outcome.code).toBe(0);
    expect(outcome.out).toContain('Status: FAIL');
  });

  it('accepts an explicit evals directory and evidence input', () => {
    const space = gitWorkspace();
    const evidence = space.write('inputs/evidence.json', JSON.stringify({ schemaVersion: 1, requirement: { source: 'jira', sourceId: SOURCE_ID }, executionId: 'run-7' }));
    const outcome = cli(space, ['run', '--requirement', SOURCE_ID, '--evidence', evidence, '--evals-dir', join(space.base, 'out')]);
    expect(outcome.code).toBe(0);
    const result = new EvalStore(join(space.base, 'out')).verify(runId(outcome)).result;
    expect(result.executionId).toEqual({ value: 'run-7', provenance: 'evidence-input' });
    expect(existsSync(join(space.root, 'evals'))).toBe(false);
  });
});

describe('evals report', () => {
  function persistedWithoutReport(space: Workspace): string {
    return store(space).persist(space.run(T1)).evalRunId;
  }

  it('writes the HTML report for a verified result create-only', () => {
    const space = gitWorkspace();
    const id = persistedWithoutReport(space);
    const outcome = cli(space, ['report', '--id', id]);
    expect(outcome).toMatchObject({ code: 0, out: `Report written: ${join('evals', 'reports', `${id}.html`)}` });
    const verified = store(space).verify(id);
    expect(readFileSync(store(space).reportPath(id), 'utf-8')).toBe(renderHtmlReport(verified.result, verified.resultSha256));
  });

  it('never overwrites an existing report', () => {
    const space = gitWorkspace();
    const id = runId(cli(space, ['run', '--requirement', SOURCE_ID]));
    writeFileSync(store(space).reportPath(id), 'kept');
    const outcome = cli(space, ['report', '--id', id]);
    expect(outcome.code).toBe(1);
    expect(outcome.err).toContain(`Report ${id} already exists; existing files are never overwritten.`);
    expect(readFileSync(store(space).reportPath(id), 'utf-8')).toBe('kept');
  });

  it('prints the stored result as JSON or text without writing a report', () => {
    const space = gitWorkspace();
    const id = persistedWithoutReport(space);
    const json = cli(space, ['report', '--id', id, '--format', 'json']);
    expect(parseStoredResult(`${json.out}\n`, 'stdout').evalRunId).toBe(id);
    const text = cli(space, ['report', '--id', id, '--format', 'text']);
    expect(text.out).toContain('REQ-001');
    expect(existsSync(store(space).reportPath(id))).toBe(false);
  });

  it('exits 1 for an unknown run or a corrupted stored result, writing no report', () => {
    const space = gitWorkspace();
    expect(cli(space, ['report', '--id', 'eval-unknown']).err).toContain('unknown evaluation run');
    const id = persistedWithoutReport(space);
    const path = store(space).resultPath(id);
    writeFileSync(path, readFileSync(path, 'utf-8').replace('"schemaVersion": 1', '"schemaVersion": 1 '));
    const outcome = cli(space, ['report', '--id', id]);
    expect(outcome.code).toBe(1);
    expect(outcome.err).toContain('Integrity check failed');
    expect(existsSync(store(space).reportPath(id))).toBe(false);
  });
});

describe('evals verify', () => {
  it('reports integrity and, separately, no drift for an unchanged state', () => {
    const space = gitWorkspace();
    const id = runId(cli(space, ['run', '--requirement', SOURCE_ID]));
    const outcome = cli(space, ['verify', '--id', id], T2);
    expect(outcome.code).toBe(0);
    expect(outcome.out).toContain('Integrity: OK');
    expect(outcome.out).toContain('Ruleset: matches the current ruleset');
    expect(outcome.out).toContain('Evidence drift: none');
    expect(outcome.out).toContain('Current state: matches the stored result.');
  });

  it('reports drift without failing when evidence changed', () => {
    const space = gitWorkspace();
    const id = runId(cli(space, ['run', '--requirement', SOURCE_ID]));
    space.write('sdlc/docs/changelog.md', '# Changed');
    const outcome = cli(space, ['verify', '--id', id], T2);
    expect(outcome.code).toBe(0);
    expect(outcome.out).toContain('Evidence drift: 1 item(s)');
    expect(outcome.out).toContain('drifted   orchestrator:docs/changelog.md');
    expect(outcome.out).toContain('Subject: changed (orchestrator)');
  });

  it('skips the drift comparison with --integrity-only and exits 1 on corruption', () => {
    const space = gitWorkspace();
    const id = runId(cli(space, ['run', '--requirement', SOURCE_ID]));
    expect(cli(space, ['verify', '--id', id, '--integrity-only']).out).not.toContain('Evidence drift');
    writeFileSync(store(space).resultPath(id), '{}');
    const outcome = cli(space, ['verify', '--id', id]);
    expect(outcome.code).toBe(1);
    expect(outcome.err).toContain('result file hash does not match the index');
  });
});

describe('evals list', () => {
  it('lists indexed evaluations, optionally filtered by requirement', () => {
    const space = gitWorkspace();
    const first = runId(cli(space, ['run', '--requirement', SOURCE_ID]));
    expect(cli(space, ['list']).out).toMatch(new RegExp(`^${first}  ${T1}  \\S+  pass [\\d.]+%  coverage [\\d.]+%$`));
    expect(cli(space, ['list', '--requirement', 'ABC-2']).out).toBe('No evaluations.');
  });

  it('exits 1 for an invalid index or a missing result file, and warns about orphans', () => {
    const space = gitWorkspace();
    const id = runId(cli(space, ['run', '--requirement', SOURCE_ID]));
    const index = readFileSync(store(space).indexPath, 'utf-8');
    rmSync(store(space).resultPath(id));
    const missing = cli(space, ['list']);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain(`index entry ${id} has no result file`);
    writeFileSync(store(space).indexPath, `${index}not json\n`);
    const invalid = cli(space, ['list']);
    expect(invalid.code).toBe(1);
    expect(invalid.err).toContain('Integrity check failed for index.jsonl');
    writeFileSync(store(space).indexPath, '');
    writeFileSync(store(space).resultPath('eval-orphan'), '{}');
    const orphan = cli(space, ['list']);
    expect(orphan).toMatchObject({ code: 0, out: 'No evaluations.' });
    expect(orphan.err).toContain('Warning: result eval-orphan has no index entry (orphan).');
  });
});

describe('evals rules', () => {
  it('lists the ruleset, all 30 rules, unsupported capabilities and limitations', () => {
    const outcome = cli(gitWorkspace(), ['rules']);
    expect(outcome.code).toBe(0);
    expect(outcome.out).toContain(`Ruleset ${RULESET_VERSION} (sha256 `);
    for (const rule of RULES) expect(outcome.out).toContain(`  ${rule.id} v${rule.version}`);
    expect(outcome.out).toContain('owner IMPLEMENT');
    expect(outcome.out).toContain('UC-IMPLEMENTATION-EVENT-CORRELATION');
    expect(outcome.out).toContain('Deterministic checks only; no LLM judge is used in Evals V1.');
    expect(cli(gitWorkspace(), ['rules', '--verbose']).code).toBe(1);
  });
});
