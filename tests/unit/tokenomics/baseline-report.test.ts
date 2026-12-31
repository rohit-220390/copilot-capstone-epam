import { buildBaselineReport, sumMeasurements } from '../../../src/tokenomics/baseline-report.js';
import type { TokenMeasurement } from '../../../src/tokenomics/model.js';
import { formatReport, formatTotal } from '../../../src/tokenomics/report-formatter.js';
import { SYNTHETIC_PRICING, syntheticRecords, traceIdOf } from '../../fixtures/tokenomics/synthetic-spans.js';

const measured = (value: number): TokenMeasurement => ({ status: 'measured', value, attribute: 'k' });
const missing: TokenMeasurement = { status: 'unavailable', value: null, reason: 'missing', attribute: 'k' };

describe('sumMeasurements', () => {
  it('returns null — not zero — when nothing was measured', () => {
    expect(sumMeasurements([missing, missing])).toEqual({ sum: null, measuredCount: 0, unavailableCount: 2, complete: false });
    expect(sumMeasurements([])).toEqual({ sum: null, measuredCount: 0, unavailableCount: 0, complete: false });
  });

  it('treats measured zeros as real values', () => {
    expect(sumMeasurements([measured(0), measured(0)])).toEqual({ sum: 0, measuredCount: 2, unavailableCount: 0, complete: true });
  });

  it('excludes unavailable values and marks the total incomplete', () => {
    expect(sumMeasurements([measured(5), missing])).toEqual({ sum: 5, measuredCount: 1, unavailableCount: 1, complete: false });
  });
});

describe('buildBaselineReport (synthetic workflow)', () => {
  const now = new Date('2026-12-13T12:00:00.000Z');
  const report = buildBaselineReport(syntheticRecords(), { now });

  it('counts executions, agent executions and model calls', () => {
    expect(report.executions).toEqual({ observed: 2, telemetryOnly: 0, withoutModelCalls: 0, withUnavailableTokenData: 1, withUnavailableAgentAttribution: 1 });
    expect(report.agentExecutions).toEqual({ observed: 2, named: 2, unnamed: 0, withDisplayName: 0 });
    expect(report.modelCalls).toEqual({ observed: 4, withInputAndOutputTokens: 3, withCacheReadTokens: 1, unattributed: 1 });
  });

  it('sums only model-call usage, excluding runtime-aggregated invoke_agent usage', () => {
    expect(report.tokens.inputTokens).toEqual({ sum: 950, measuredCount: 3, unavailableCount: 1, complete: false });
    expect(report.tokens.outputTokens).toEqual({ sum: 105, measuredCount: 3, unavailableCount: 1, complete: false });
    expect(report.tokens.totalTokens).toEqual({ sum: 1055, measuredCount: 3, unavailableCount: 1, complete: false });
    expect(report.agentInvocations).toHaveLength(2);
    expect(report.agentInvocations[0]).toMatchObject({ agentName: 'sdlc-orchestrator', runtimeAggregate: { inputTokens: { value: 900 } } });
  });

  it('reports never-observed attributes as unavailable rather than zero', () => {
    expect(report.tokens.cacheReadInputTokens).toEqual({ sum: 200, measuredCount: 1, unavailableCount: 3, complete: false });
    expect(report.tokens.cacheCreationInputTokens).toEqual({ sum: null, measuredCount: 0, unavailableCount: 4, complete: false });
    expect(report.coverage.attributesMissing).toEqual(['gen_ai.usage.cache_creation.input_tokens', 'gen_ai.usage.cache_write.input_tokens', 'gen_ai.usage.reasoning.output_tokens']);
  });

  it('calculates coverage percentages', () => {
    expect(report.coverage.tokenCoveragePct).toBe(75);
    expect(report.coverage.agentAttributionCoveragePct).toBe(75);
  });

  it('breaks usage down per agent using trace evidence', () => {
    expect(report.agents.map((a) => [a.agentName, a.invocations, a.modelCalls, a.inputTokens.sum])).toEqual([
      ['architecture', 1, 2, 400],
      ['sdlc-orchestrator', 1, 1, 500],
    ]);
    expect(report.unattributedReasons).toEqual({ 'broken-parent-chain': 1 });
  });

  it('groups model calls by provider and model, keeping unknowns as null', () => {
    const rows = report.modelDistribution.map((r) => [r.provider, r.model, r.modelCalls]);
    expect(rows).toEqual(
      expect.arrayContaining([
        ['github', 'gpt-4o-2024-11-20', 1],
        ['github', 'gpt-4o', 1],
        [null, 'gpt-4o', 1],
        [null, null, 1],
      ]),
    );
  });

  it('reports cost as not configured when no pricing is supplied', () => {
    expect(report.cost).toEqual({ status: 'not-configured' });
  });

  it('calculates partial cost and lists why the rest is unavailable', () => {
    const priced = buildBaselineReport(syntheticRecords(), { now, pricing: SYNTHETIC_PRICING });
    expect(priced.cost).toMatchObject({
      status: 'configured',
      currency: 'USD',
      calculatedCount: 2,
      unavailableCount: 2,
      complete: false,
      unavailableReasons: { 'missing-input-tokens': 1, 'unknown-provider': 1 },
    });
    expect(priced.cost.status === 'configured' && priced.cost.calculatedTotal).toBeCloseTo(0.0028, 12);
    expect(priced.cost.status === 'configured' && priced.cost.byAgent['architecture']).toBeCloseTo(0.0008, 12);
  });

  it('filters by execution while still resolving parents outside the filter', () => {
    const filtered = buildBaselineReport(syntheticRecords(), { now, filter: { executionId: traceIdOf(2) } });
    expect(filtered.records).toEqual({ total: 8, inScope: 1 });
    expect(filtered.tokens.inputTokens.sum).toBe(50);
  });

  it('filters by an explicitly correlated Jira key', () => {
    const records = [...syntheticRecords({ jiraKey: 'ABC-1' })];
    expect(buildBaselineReport(records, { now, filter: { jiraKey: 'ABC-1' } }).records.inScope).toBe(8);
    expect(buildBaselineReport(records, { now, filter: { jiraKey: 'ABC-2' } }).records.inScope).toBe(0);
  });

  it('reports usage as unavailable when there are no model-call spans', () => {
    const empty = buildBaselineReport([], { now });
    expect(empty.tokens.inputTokens.sum).toBeNull();
    expect(empty.coverage.tokenCoveragePct).toBeNull();
    expect(empty.notes.join(' ')).toMatch(/No model-call spans observed/);
  });
});

describe('report formatting', () => {
  it('prints "unavailable" instead of 0 for unmeasured totals', () => {
    expect(formatTotal({ sum: null, measuredCount: 0, unavailableCount: 3, complete: false })).toBe('unavailable');
    expect(formatTotal({ sum: 0, measuredCount: 1, unavailableCount: 0, complete: true })).toBe('0');
    expect(formatTotal({ sum: 5, measuredCount: 1, unavailableCount: 2, complete: false })).toBe('5 (partial: 2 value(s) unavailable)');
  });

  it('renders an empty report without claiming any usage', () => {
    const text = formatReport(buildBaselineReport([], { now: new Date('2026-12-13T00:00:00.000Z') }));
    expect(text).toContain('input:              unavailable');
    expect(text).toContain('no pricing config supplied');
  });
});
