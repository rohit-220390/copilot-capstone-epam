import { buildBaselineReport, matchesFilter, type ReportFilter } from './baseline-report.js';
import { ExecutionStore, resolvePaths, writeBaselineSnapshot, writeReportFile } from './execution-store.js';
import { ingestTelemetry, validateCorrelation } from './ingest.js';
import { loadPricingConfig, type PricingConfig } from './pricing.js';
import { formatIngestSummary, formatReport } from './report-formatter.js';
import { JsonlFileTelemetrySource } from './telemetry/telemetry-source.js';

const USAGE = `Usage:
  tokenomics ingest   --file <telemetry.jsonl> [--execution-id <id>] [--jira-key <KEY-1>]
  tokenomics report   [--execution-id <id>] [--jira-key <KEY-1>] [--pricing <pricing.json>] [--out <name>]
  tokenomics baseline --name <name> [--execution-id <id>] [--jira-key <KEY-1>] [--pricing <pricing.json>]

Common options:
  --data-dir <dir>     (env TOKENOMICS_DATA_DIR, default tokenomics/data)
  --reports-dir <dir>  (env TOKENOMICS_REPORTS_DIR, default tokenomics/reports)`;

type Flags = Record<string, string>;

function parseFlags(argv: string[]): Flags {
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument "${arg}".\n${USAGE}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${arg}.\n${USAGE}`);
    flags[arg.slice(2)] = value;
    i++;
  }
  return flags;
}

function filterFrom(flags: Flags): ReportFilter {
  const filter: ReportFilter = {};
  if (flags['execution-id']) filter.executionId = flags['execution-id'];
  if (flags['jira-key']) filter.jiraKey = flags['jira-key'];
  validateCorrelation(filter);
  return filter;
}

function pricingFrom(flags: Flags): PricingConfig | undefined {
  return flags.pricing ? loadPricingConfig(flags.pricing) : undefined;
}

function timestampName(prefix: string, now: Date): string {
  return `${prefix}-${now.toISOString().replace(/[:.]/g, '-')}`;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const paths = resolvePaths({ dataDir: flags['data-dir'], reportsDir: flags['reports-dir'] });
  const store = new ExecutionStore(paths.dataDir);

  switch (command) {
    case 'ingest': {
      if (!flags.file) throw new Error(`Missing --file.\n${USAGE}`);
      const summary = await ingestTelemetry(new JsonlFileTelemetrySource(flags.file), store, {
        executionId: flags['execution-id'],
        jiraKey: flags['jira-key'],
      });
      console.log(formatIngestSummary(summary));
      console.log(`\nStore: ${store.executionsFile}`);
      return;
    }
    case 'report': {
      const now = new Date();
      const { records, corruptLines } = store.readAll();
      const report = buildBaselineReport(records, { filter: filterFrom(flags), pricing: pricingFrom(flags), now });
      const file = writeReportFile(paths.reportsDir, flags.out ?? timestampName('report', now), report);
      console.log(formatReport(report));
      if (corruptLines > 0) console.log(`\nWarning: ${corruptLines} unreadable line(s) skipped in ${store.executionsFile}`);
      console.log(`\nReport written: ${file}`);
      return;
    }
    case 'baseline': {
      if (!flags.name) throw new Error(`Missing --name.\n${USAGE}`);
      const now = new Date();
      const { records } = store.readAll();
      const filter = filterFrom(flags);
      const report = buildBaselineReport(records, { filter, pricing: pricingFrom(flags), now });
      const inScope = records.filter((r) => matchesFilter(r, filter));
      const file = writeBaselineSnapshot(paths.dataDir, flags.name, {
        kind: 'tokenomics-baseline',
        name: flags.name,
        createdAt: now.toISOString(),
        recordIds: inScope.map((r) => r.recordId),
        report,
      });
      console.log(formatReport(report));
      console.log(`\nImmutable baseline written: ${file}`);
      return;
    }
    default:
      throw new Error(USAGE);
  }
}

try {
  await main();
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
