import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ExecutionStore,
  assertSnapshotName,
  resolvePaths,
  writeBaselineSnapshot,
  writeReportFile,
} from '../../../src/tokenomics/execution-store.js';
import { syntheticRecords } from '../../fixtures/tokenomics/synthetic-spans.js';

describe('ExecutionStore', () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'tokenomics-store-'));
  });

  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('returns an empty result when no data file exists yet', () => {
    expect(new ExecutionStore(join(dataDir, 'missing')).readAll()).toEqual({ records: [], corruptLines: 0, duplicateLines: 0, outdatedSchemaLines: 0 });
  });

  it('appends one JSON record per line and reads them back unchanged', () => {
    const store = new ExecutionStore(dataDir);
    const records = syntheticRecords();
    expect(store.append(records)).toEqual({ appended: records.length, duplicates: 0 });

    const lines = readFileSync(store.executionsFile, 'utf-8').trim().split('\n');
    expect(lines).toHaveLength(records.length);
    expect(store.readAll().records).toEqual(records);
  });

  it('skips duplicates already stored and duplicates within the same batch', () => {
    const store = new ExecutionStore(dataDir);
    const records = syntheticRecords();
    store.append(records.slice(0, 3));
    expect(store.append([...records, records[5]])).toEqual({ appended: records.length - 3, duplicates: 4 });
    expect(store.readAll().records).toHaveLength(records.length);
  });

  it('collapses duplicate lines written by concurrent writers and counts corrupt lines', () => {
    const store = new ExecutionStore(dataDir);
    const [first] = syntheticRecords();
    store.append([first]);
    appendFileSync(store.executionsFile, `${JSON.stringify(first)}\n{truncated\n${JSON.stringify({ schemaVersion: 99, recordId: 'x', traceId: 'y' })}\n`);

    const result = store.readAll();
    expect(result.records).toEqual([first]);
    expect(result.duplicateLines).toBe(1);
    expect(result.corruptLines).toBe(2);
  });

  it('rejects conflicting execution or attribution roles before appending any records', () => {
    const store = new ExecutionStore(dataDir);
    const records = syntheticRecords({ executionId: 'run-1' });
    store.append([records[0]]);
    expect(() => store.append([records[1], { ...records[0], executionId: 'run-2' }])).toThrow(/conflicts/);
    expect(() => store.append([{ ...records[0], attributionOnly: true }])).toThrow(/selection role/);
    expect(store.readAll().records).toEqual([records[0]]);
  });
});

describe('baseline snapshots', () => {
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), 'tokenomics-baseline-'));
  });

  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('writes a snapshot under baselines/ and refuses to overwrite it', () => {
    const file = writeBaselineSnapshot(dataDir, 'initial', { value: 1 });
    expect(file).toBe(join(dataDir, 'baselines', 'initial.json'));
    expect(() => writeBaselineSnapshot(dataDir, 'initial', { value: 2 })).toThrow(/already exists and is immutable/);
    expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual({ value: 1 });
  });

  it.each(['../escape', 'a/b', '', '.hidden', 'x'.repeat(65), 'bad name'])('rejects unsafe name %p', (name) => {
    expect(() => assertSnapshotName(name)).toThrow(/Invalid name/);
  });

  it('writes reports to the configured reports directory', () => {
    const reportsDir = join(dataDir, 'reports');
    const file = writeReportFile(reportsDir, 'report-1', { ok: true });
    expect(existsSync(file)).toBe(true);
    expect(file).toBe(join(reportsDir, 'report-1.json'));
    expect(() => writeReportFile(reportsDir, 'report-1', { ok: false })).toThrow(/will not be overwritten/);
    expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual({ ok: true });
  });
});

describe('resolvePaths', () => {
  it('prefers explicit overrides, then environment variables, then defaults', () => {
    expect(resolvePaths({}, {})).toEqual({ dataDir: 'tokenomics/data', reportsDir: 'tokenomics/reports' });
    expect(resolvePaths({}, { TOKENOMICS_DATA_DIR: '/env/data' })).toMatchObject({ dataDir: '/env/data' });
    expect(resolvePaths({ dataDir: '/flag' }, { TOKENOMICS_DATA_DIR: '/env/data' })).toMatchObject({ dataDir: '/flag' });
  });
});
