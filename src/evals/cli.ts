import { join, relative, resolve } from 'node:path';
import { V1_LIMITATIONS } from './evaluate.js';
import { findRepositoryRoot } from './evidence/roots.js';
import { renderHtmlReport } from './html-report.js';
import { compareWithCurrent, serializeResult } from './integrity.js';
import type { EvalResult, Ratio } from './model.js';
import { RULES, RULESET_VERSION, UNSUPPORTED_CAPABILITIES, computeRulesetDigest } from './ruleset.js';
import { runEvaluation } from './run.js';
import { DEFAULT_EVALS_DIR, EvalStore } from './store.js';
import { sha256Hex } from './util/canonical.js';
import { redactText } from './util/sanitize.js';

export interface CliIo {
  cwd: string;
  stdout(line: string): void;
  stderr(line: string): void;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
}

export const USAGE = [
  'Usage: npm run evals -- <command> [options]',
  '',
  'Commands:',
  '  run     --requirement <KEY> [--source jira] [--product-root <path>] [--evidence <file>]',
  '          [--jira-snapshot <file>] [--execution-id <id>] [--evals-dir <dir>] [--force-new]',
  '  report  --id <evalRunId> [--format html|text|json] [--evals-dir <dir>]',
  '  verify  --id <evalRunId> [--integrity-only] [--product-root <path>] [--evidence <file>]',
  '          [--jira-snapshot <file>] [--execution-id <id>] [--evals-dir <dir>]',
  '  list    [--requirement <KEY>] [--evals-dir <dir>]',
  '  rules',
  '',
  'Exit code 0 means the command completed, whatever the evaluation status; 1 means an error.',
].join('\n');

class UsageError extends Error {}

interface Parsed {
  values: Map<string, string>;
  flags: Set<string>;
}

function parseArgs(argv: readonly string[], valueOptions: readonly string[], flagOptions: readonly string[] = []): Parsed {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new UsageError(`Unexpected argument "${arg}".`);
    const name = arg.slice(2);
    if (flagOptions.includes(name)) {
      if (flags.has(name)) throw new UsageError(`--${name} was given more than once.`);
      flags.add(name);
    } else if (valueOptions.includes(name)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`--${name} requires a value.`);
      if (values.has(name)) throw new UsageError(`--${name} was given more than once.`);
      values.set(name, value);
      i++;
    } else {
      throw new UsageError(`Unknown option --${name}.`);
    }
  }
  return { values, flags };
}

function required(parsed: Parsed, name: string): string {
  const value = parsed.values.get(name);
  if (value === undefined) throw new UsageError(`--${name} is required.`);
  return value;
}

function percent(ratio: Ratio): string {
  return `${ratio.numerator}/${ratio.denominator}${ratio.value === null ? ' (n/a)' : ` (${(ratio.value * 100).toFixed(1)}%)`}`;
}

function summaryLines(result: EvalResult): string[] {
  const overall = result.summaries.overall;
  return [
    `Status: ${overall.status ?? 'NO REGISTERED CHECKS'}`,
    `Deterministic pass rate: ${percent(overall.deterministicPassRate)}`,
    `Evaluation coverage: ${percent(overall.evaluationCoverage)}`,
    'The deterministic pass rate is not an overall AI quality score.',
  ];
}

const RUN_INPUT_OPTIONS = ['product-root', 'evidence', 'jira-snapshot', 'execution-id'];

function runInputs(parsed: Parsed, cwd: string): { productRoot: string | null; evidenceFile: string | null; jiraSnapshotFile: string | null; executionId: string | null } {
  const path = (name: string): string | null => {
    const value = parsed.values.get(name);
    return value === undefined ? null : resolve(cwd, value);
  };
  return {
    productRoot: path('product-root'),
    evidenceFile: path('evidence'),
    jiraSnapshotFile: path('jira-snapshot'),
    executionId: parsed.values.get('execution-id') ?? null,
  };
}

function openStore(parsed: Parsed, io: CliIo, orchestratorRoot: string | null): EvalStore {
  const configured = parsed.values.get('evals-dir');
  if (configured !== undefined) return new EvalStore(resolve(io.cwd, configured));
  return new EvalStore(join(orchestratorRoot ?? findRepositoryRoot(io.cwd), DEFAULT_EVALS_DIR));
}

function show(io: CliIo, path: string): string {
  return relative(io.cwd, path) || '.';
}

function commandRun(argv: readonly string[], io: CliIo): number {
  const parsed = parseArgs(argv, ['requirement', 'source', 'evals-dir', ...RUN_INPUT_OPTIONS], ['force-new']);
  const sourceId = required(parsed, 'requirement');
  const source = parsed.values.get('source') ?? 'jira';
  if (source !== 'jira') throw new UsageError('--source must be "jira".');
  const orchestratorRoot = findRepositoryRoot(io.cwd);
  const store = openStore(parsed, io, orchestratorRoot);
  const result = runEvaluation({ orchestratorRoot, sourceId, ...runInputs(parsed, io.cwd), now: io.now });
  const report = renderHtmlReport(result, sha256Hex(serializeResult(result)));
  const outcome = store.persist(result, { forceNew: parsed.flags.has('force-new'), report });
  const stored = outcome.status === 'created' ? result : store.verify(outcome.evalRunId).result;
  io.stdout(`${outcome.status === 'created' ? 'Created' : 'Reused'} ${outcome.evalRunId}`);
  for (const line of summaryLines(stored)) io.stdout(line);
  io.stdout(`Result: ${show(io, store.resultPath(outcome.evalRunId))}`);
  io.stdout(outcome.status === 'created'
    ? `Report: ${show(io, store.reportPath(outcome.evalRunId))}`
    : `Report: existing run; use "evals report --id ${outcome.evalRunId}" if no report exists.`);
  return 0;
}

function commandReport(argv: readonly string[], io: CliIo): number {
  const parsed = parseArgs(argv, ['id', 'format', 'evals-dir']);
  const id = required(parsed, 'id');
  const format = parsed.values.get('format') ?? 'html';
  if (!['html', 'text', 'json'].includes(format)) throw new UsageError('--format must be html, text or json.');
  const store = openStore(parsed, io, null);
  const verified = store.verify(id);
  if (format === 'json') {
    io.stdout(serializeResult(verified.result).trimEnd());
  } else if (format === 'text') {
    io.stdout(`Evaluation ${id} (${verified.result.requirement.sourceId}, generated ${verified.result.generatedAt})`);
    for (const line of summaryLines(verified.result)) io.stdout(line);
    for (const check of verified.result.checks) io.stdout(`  ${check.ruleId.padEnd(8)} ${check.status.padEnd(15)} ${check.reason}`);
  } else {
    const path = store.writeReport(id, renderHtmlReport(verified.result, verified.resultSha256));
    io.stdout(`Report written: ${show(io, path)}`);
  }
  return 0;
}

function commandVerify(argv: readonly string[], io: CliIo): number {
  const parsed = parseArgs(argv, ['id', 'evals-dir', ...RUN_INPUT_OPTIONS], ['integrity-only']);
  const id = required(parsed, 'id');
  const integrityOnly = parsed.flags.has('integrity-only');
  const orchestratorRoot = integrityOnly && parsed.values.has('evals-dir') ? null : findRepositoryRoot(io.cwd);
  const store = openStore(parsed, io, orchestratorRoot);
  const verified = store.verify(id);
  io.stdout(`Integrity: OK (result sha256 ${verified.resultSha256})`);
  io.stdout(`Ruleset: ${verified.rulesetMatchesCurrent ? 'matches the current ruleset' : `differs from the current ruleset (stored ${verified.result.tool.rulesetVersion})`}`);
  if (integrityOnly) return 0;
  const current = runEvaluation({
    orchestratorRoot: orchestratorRoot!,
    sourceId: verified.result.requirement.sourceId,
    ...runInputs(parsed, io.cwd),
    now: io.now,
  });
  const drift = compareWithCurrent(verified.result, current);
  const changed = drift.evidence.filter((item) => item.drift !== 'unchanged');
  io.stdout(changed.length === 0 ? 'Evidence drift: none' : `Evidence drift: ${changed.length} item(s)`);
  for (const item of changed) io.stdout(`  ${item.drift.padEnd(9)} ${item.id}`);
  const subject = drift.subject.filter((root) => root.changed).map((root) => root.role);
  io.stdout(subject.length === 0 ? 'Subject: unchanged' : `Subject: changed (${subject.join(', ')})`);
  io.stdout(drift.unchanged ? 'Current state: matches the stored result.' : 'Current state: differs from the stored result.');
  return 0;
}

function commandList(argv: readonly string[], io: CliIo): number {
  const parsed = parseArgs(argv, ['requirement', 'evals-dir']);
  const store = openStore(parsed, io, null);
  const inspection = store.inspect();
  const requirement = parsed.values.get('requirement');
  const entries = inspection.entries.filter((entry) => requirement === undefined || entry.sourceId === requirement);
  if (entries.length === 0) io.stdout('No evaluations.');
  for (const entry of entries) {
    const rate = (value: number | null): string => (value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`);
    io.stdout(`${entry.evalRunId}  ${entry.generatedAt}  ${entry.status ?? 'NO REGISTERED CHECKS'}  pass ${rate(entry.deterministicPassRate)}  coverage ${rate(entry.evaluationCoverage)}`);
  }
  for (const id of inspection.orphanResults) io.stderr(`Warning: result ${id} has no index entry (orphan).`);
  for (const id of inspection.missingResults) io.stderr(`Error: index entry ${id} has no result file (incomplete or removed).`);
  return inspection.missingResults.length > 0 ? 1 : 0;
}

function commandRules(argv: readonly string[], io: CliIo): number {
  parseArgs(argv, []);
  io.stdout(`Ruleset ${RULESET_VERSION} (sha256 ${computeRulesetDigest()}), ${RULES.length} rules`);
  for (const rule of RULES) {
    io.stdout(`  ${rule.id} v${rule.version}  ${rule.scope.padEnd(20)} ${rule.dimension.padEnd(26)} owner ${(rule.ownerState ?? '-').padEnd(13)} ${rule.evidenceBasis.padEnd(8)} ${rule.title}`);
  }
  io.stdout('Applicability: a rule whose owner state follows the declared workflow.completedThrough is NOT_APPLICABLE; without a declaration every rule applies.');
  io.stdout('Unsupported capabilities (never counted):');
  for (const capability of UNSUPPORTED_CAPABILITIES) io.stdout(`  ${capability.id}  [${capability.dimension ?? 'all'}] ${capability.reason}`);
  io.stdout('Limitations:');
  for (const limitation of V1_LIMITATIONS) io.stdout(`  ${limitation}`);
  return 0;
}

const COMMANDS: Record<string, (argv: readonly string[], io: CliIo) => number> = {
  run: commandRun,
  report: commandReport,
  verify: commandVerify,
  list: commandList,
  rules: commandRules,
};

/** Returns the process exit code: 0 when the command completed, 1 for any usage, validation, persistence or integrity error. */
export function runCli(argv: readonly string[], io: CliIo): number {
  const [command, ...rest] = argv;
  if (command === undefined || command === '--help' || command === 'help') {
    (command === undefined ? io.stderr : io.stdout)(USAGE);
    return command === undefined ? 1 : 0;
  }
  const handler = COMMANDS[command];
  if (!handler) {
    io.stderr(`Error: unknown command "${redactText(command)}".`);
    io.stderr(USAGE);
    return 1;
  }
  try {
    return handler(rest, io);
  } catch (error: unknown) {
    io.stderr(`Error: ${redactText(error instanceof Error ? error.message : String(error))}`);
    if (error instanceof UsageError) io.stderr(USAGE);
    return 1;
  }
}
