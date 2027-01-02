import {
  formatDeltaRecord,
  parseDeltaRecord,
  resolveRequirementDelta,
  type RequirementDeltaRecord,
} from '../../../src/change-detection/delta-record.js';
import { computeContentHash } from '../../../src/change-detection/hasher.js';
import type { NormalizedRequirement } from '../../../src/requirement/model.js';

function makeRequirement(overrides: Partial<NormalizedRequirement> = {}): NormalizedRequirement {
  const base = {
    source: 'jira' as const,
    sourceId: 'PAY-123',
    title: 'Payment timeout',
    description: 'Timeout is 30 seconds',
    acceptanceCriteria: ['Timeout must be configurable'],
    version: '1',
    updatedAt: '2026-01-01T00:00:00Z',
    links: [],
    ...overrides,
  };
  return { ...base, contentHash: computeContentHash(base) };
}

describe('resolveRequirementDelta', () => {
  it('calculates a delta when the requirement content changed', () => {
    const previous = makeRequirement({ acceptanceCriteria: ['A'] });
    const current = makeRequirement({ acceptanceCriteria: ['A', 'B'] });

    const { record, reused } = resolveRequirementDelta(previous, current, undefined);

    expect(reused).toBe(false);
    expect(record).toMatchObject({ fromHash: previous.contentHash, toHash: current.contentHash });
    expect(record.delta).toMatchObject({ added: ['B'], impactType: 'test-impacting' });
  });

  it('reuses the recorded delta when unchanged content is re-ingested', () => {
    const previous = makeRequirement({ acceptanceCriteria: ['A'] });
    const current = makeRequirement({ acceptanceCriteria: ['A', 'B'] });
    const first = resolveRequirementDelta(previous, current, undefined).record;

    const rerun = resolveRequirementDelta(current, makeRequirement({ acceptanceCriteria: ['A', 'B'], version: '2' }), first);

    expect(rerun.reused).toBe(true);
    expect(rerun.record).toEqual(first);
  });

  it('recalculates instead of reusing a record that describes a different version', () => {
    const previous = makeRequirement();
    const current = makeRequirement();
    const stale: RequirementDeltaRecord = {
      source: 'jira',
      sourceId: 'PAY-123',
      fromHash: null,
      toHash: 'other-hash',
      delta: { added: ['x'], removed: [], modified: [], impactType: 'unclear' },
    };

    const { record, reused } = resolveRequirementDelta(previous, current, stale);

    expect(reused).toBe(false);
    expect(record.delta.impactType).toBe('documentation-only');
  });

  it('records a null fromHash for a first ingest and keeps it unclear', () => {
    const { record, reused } = resolveRequirementDelta(undefined, makeRequirement(), undefined);

    expect(reused).toBe(false);
    expect(record.fromHash).toBeNull();
    expect(record.delta.impactType).toBe('unclear');
  });
});

describe('formatDeltaRecord / parseDeltaRecord', () => {
  const record: RequirementDeltaRecord = {
    source: 'jira',
    sourceId: 'PAY-123',
    fromHash: 'a',
    toHash: 'b',
    delta: { added: ['Value --> must stay escaped'], removed: [], modified: ['acceptanceCriteria'], impactType: 'test-impacting' },
  };

  it('round-trips a record embedded in markdown, including criteria containing -->', () => {
    const markdown = `# Requirements\n\n${formatDeltaRecord(record)}\n<!-- requirement:jira:PAY-123 {} -->\n`;

    expect(parseDeltaRecord(markdown, 'jira', 'PAY-123')).toEqual(record);
  });

  it('returns undefined for a missing, other-requirement or malformed record', () => {
    const malformed = '<!-- requirement-delta:jira:PAY-123 {"source":"jira","sourceId":"PAY-123","toHash":"b","delta":{}} -->';

    expect(parseDeltaRecord('# Requirements', 'jira', 'PAY-123')).toBeUndefined();
    expect(parseDeltaRecord(formatDeltaRecord(record), 'jira', 'PAY-999')).toBeUndefined();
    expect(parseDeltaRecord(malformed, 'jira', 'PAY-123')).toBeUndefined();
    expect(parseDeltaRecord('<!-- requirement-delta:jira:PAY-123 {not json -->', 'jira', 'PAY-123')).toBeUndefined();
  });
});
