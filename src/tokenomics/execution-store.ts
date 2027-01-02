import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SPAN_RECORD_SCHEMA_VERSION, type SpanRecord } from './model.js';

export interface TokenomicsPaths {
  dataDir: string;
  reportsDir: string;
}

export const DEFAULT_DATA_DIR = 'tokenomics/data';
export const DEFAULT_REPORTS_DIR = 'tokenomics/reports';
const EXECUTIONS_FILE = 'executions.jsonl';
const BASELINES_DIR = 'baselines';
const SNAPSHOT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** CLI flag > environment variable > default. */
export function resolvePaths(overrides: Partial<TokenomicsPaths> = {}, env: NodeJS.ProcessEnv = process.env): TokenomicsPaths {
  return {
    dataDir: overrides.dataDir ?? env.TOKENOMICS_DATA_DIR ?? DEFAULT_DATA_DIR,
    reportsDir: overrides.reportsDir ?? env.TOKENOMICS_REPORTS_DIR ?? DEFAULT_REPORTS_DIR,
  };
}

export interface ReadResult {
  records: SpanRecord[];
  corruptLines: number;
  duplicateLines: number;
  /** Records written by an older schema version; ignored so re-ingesting the source telemetry replaces them. */
  outdatedSchemaLines: number;
}

export interface AppendResult {
  appended: number;
  duplicates: number;
}

type LineCheck = 'current' | 'outdated' | 'corrupt';

function checkRecord(value: unknown): LineCheck {
  if (typeof value !== 'object' || value === null) return 'corrupt';
  const candidate = value as Partial<SpanRecord> & { schemaVersion?: unknown };
  if (typeof candidate.recordId !== 'string' || typeof candidate.traceId !== 'string') return 'corrupt';
  if (candidate.schemaVersion === SPAN_RECORD_SCHEMA_VERSION) return 'current';
  return typeof candidate.schemaVersion === 'number' && candidate.schemaVersion < SPAN_RECORD_SCHEMA_VERSION ? 'outdated' : 'corrupt';
}

/** Append-only JSONL store. Records are never rewritten; duplicates are skipped on write and collapsed on read. */
export class ExecutionStore {
  readonly executionsFile: string;

  constructor(private readonly dataDir: string) {
    this.executionsFile = join(dataDir, EXECUTIONS_FILE);
  }

  readAll(): ReadResult {
    if (!existsSync(this.executionsFile)) return { records: [], corruptLines: 0, duplicateLines: 0, outdatedSchemaLines: 0 };

    const records: SpanRecord[] = [];
    const seen = new Set<string>();
    let corruptLines = 0;
    let duplicateLines = 0;
    let outdatedSchemaLines = 0;

    for (const line of readFileSync(this.executionsFile, 'utf-8').split(/\r?\n/)) {
      if (line.trim() === '') continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        corruptLines++;
        continue;
      }
      const check = checkRecord(parsed);
      if (check === 'outdated') {
        outdatedSchemaLines++;
        continue;
      }
      if (check === 'corrupt') {
        corruptLines++;
        continue;
      }
      const record = parsed as SpanRecord;
      // First occurrence wins, so concurrent writers that both appended the same span cannot double-count it.
      if (seen.has(record.recordId)) {
        duplicateLines++;
        continue;
      }
      seen.add(record.recordId);
      records.push(record);
    }
    return { records, corruptLines, duplicateLines, outdatedSchemaLines };
  }

  append(records: readonly SpanRecord[]): AppendResult {
    const known = new Map(this.readAll().records.map((record) => [record.recordId, record]));
    const fresh: SpanRecord[] = [];
    for (const record of records) {
      const existing = known.get(record.recordId);
      if (existing) {
        if (existing.executionId !== record.executionId || existing.jiraKey !== record.jiraKey ||
            existing.attributionOnly !== record.attributionOnly) {
          throw new Error(`Span ${record.recordId} conflicts with its existing execution, Jira correlation, or selection role.`);
        }
        continue;
      }
      known.set(record.recordId, record);
      fresh.push(record);
    }

    if (fresh.length > 0) {
      mkdirSync(this.dataDir, { recursive: true });
      appendFileSync(this.executionsFile, fresh.map((r) => `${JSON.stringify(r)}\n`).join(''));
    }
    return { appended: fresh.length, duplicates: records.length - fresh.length };
  }
}

export function isSnapshotName(name: string): boolean {
  return SNAPSHOT_NAME.test(name) && !name.includes('..');
}
export function assertSnapshotName(name: string): void {
  if (!isSnapshotName(name)) {
    throw new Error(`Invalid name "${name}". Use 1-64 characters: letters, digits, ".", "_" or "-", starting with a letter or digit.`);
  }
}

/** Baselines are immutable: writing an existing name fails instead of overwriting. */
export function writeBaselineSnapshot(dataDir: string, name: string, snapshot: unknown): string {
  assertSnapshotName(name);
  const dir = join(dataDir, BASELINES_DIR);
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, `${name}.json`);
  try {
    writeFileSync(filePath, `${JSON.stringify(snapshot, null, 2)}\n`, { flag: 'wx' });
  } catch (error: unknown) {
    // Checked structurally: fs errors can come from another realm, where `instanceof Error` is false.
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') {
      throw new Error(`Baseline "${name}" already exists and is immutable. Choose a new name.`);
    }
    throw error;
  }
  return filePath;
}

export function writeReportFile(reportsDir: string, fileName: string, report: unknown): string {
  assertSnapshotName(fileName.replace(/\.json$/, ''));
  mkdirSync(reportsDir, { recursive: true });
  const filePath = join(reportsDir, fileName.endsWith('.json') ? fileName : `${fileName}.json`);
  try {
    writeFileSync(filePath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') {
      throw new Error(`Report "${fileName}" already exists and will not be overwritten.`);
    }
    throw error;
  }
  return filePath;
}
