import { calculateCost, findPrice, parsePricingConfig, type PricingConfig } from '../../../src/tokenomics/pricing.js';
import type { SpanRecord } from '../../../src/tokenomics/model.js';
import { SYNTHETIC_PRICING, recordBySpan, syntheticRecords } from '../../fixtures/tokenomics/synthetic-spans.js';

describe('parsePricingConfig', () => {
  it('accepts a valid config', () => {
    expect(parsePricingConfig(SYNTHETIC_PRICING).entries).toHaveLength(2);
  });

  it.each([
    [{ ...SYNTHETIC_PRICING, pricingSource: '' }, /pricingSource/],
    [{ ...SYNTHETIC_PRICING, effectiveDate: 'not-a-date' }, /effectiveDate/],
    [{ ...SYNTHETIC_PRICING, currency: 'usd' }, /currency/],
    [{ ...SYNTHETIC_PRICING, entries: 'x' }, /entries/],
    [{ ...SYNTHETIC_PRICING, entries: [{ ...SYNTHETIC_PRICING.entries[1], inputPerMillionTokens: -1 }] }, /inputPerMillionTokens/],
    [{ ...SYNTHETIC_PRICING, entries: [{ ...SYNTHETIC_PRICING.entries[1], model: '' }] }, /model/],
    [
      { ...SYNTHETIC_PRICING, entries: [{ ...SYNTHETIC_PRICING.entries[1], cachedInputPerMillionTokens: 1 }] },
      /cachedInputIncludedInInput is required/,
    ],
  ])('rejects invalid config %#', (config, message) => {
    expect(() => parsePricingConfig(config)).toThrow(message);
  });
});

describe('findPrice', () => {
  const config: PricingConfig = {
    ...SYNTHETIC_PRICING,
    entries: [
      { provider: 'github', model: 'm', effectiveFrom: '2025-01-01', effectiveTo: '2025-07-01', inputPerMillionTokens: 1, outputPerMillionTokens: 1 },
      { provider: 'github', model: 'm', effectiveFrom: '2025-07-01', inputPerMillionTokens: 2, outputPerMillionTokens: 2 },
    ],
  };

  it('selects the entry effective at the execution time (from inclusive, to exclusive)', () => {
    expect(findPrice(config, 'github', 'm', new Date('2025-06-30T23:59:59Z'))?.inputPerMillionTokens).toBe(1);
    expect(findPrice(config, 'github', 'm', new Date('2025-07-01T00:00:00Z'))?.inputPerMillionTokens).toBe(2);
  });

  it('returns undefined before any price is effective or for another provider', () => {
    expect(findPrice(config, 'github', 'm', new Date('2024-12-31T00:00:00Z'))).toBeUndefined();
    expect(findPrice(config, 'openai', 'm', new Date('2025-08-01T00:00:00Z'))).toBeUndefined();
  });
});

describe('calculateCost', () => {
  const records = syntheticRecords();

  it('prices cache-read tokens at the cached rate when they are included in input', () => {
    const cost = calculateCost(recordBySpan(records, 2), SYNTHETIC_PRICING);
    // (500-200)*2.5 + 200*1.25 + 100*10 = 2000 per million
    expect(cost).toMatchObject({ status: 'calculated', currency: 'USD', pricingSource: 'synthetic-test-rates', notes: [] });
    expect(cost.status === 'calculated' && cost.amount).toBeCloseTo(0.002, 12);
  });

  it('adds cache-read tokens on top of input when they are reported separately', () => {
    const config: PricingConfig = {
      ...SYNTHETIC_PRICING,
      entries: [{ ...SYNTHETIC_PRICING.entries[0], cachedInputIncludedInInput: false }],
    };
    const cost = calculateCost(recordBySpan(records, 2), config);
    // 500*2.5 + 200*1.25 + 100*10 = 2500 per million
    expect(cost.status === 'calculated' && cost.amount).toBeCloseTo(0.0025, 12);
  });

  it('uses the request model when no response model was reported, and handles a measured zero output', () => {
    const cost = calculateCost(recordBySpan(records, 5), SYNTHETIC_PRICING);
    expect(cost.status === 'calculated' && cost.amount).toBeCloseTo(0.0008, 12);
  });

  it('flags that all input was billed at the full rate when cache-read tokens are unavailable', () => {
    const call = recordBySpan(records, 2);
    const withoutCache: SpanRecord = {
      ...call,
      usage: { ...call.usage, cacheReadInputTokens: { status: 'unavailable', value: null, reason: 'missing', attribute: 'x' } },
    };
    const cost = calculateCost(withoutCache, SYNTHETIC_PRICING);
    expect(cost.status === 'calculated' && cost.notes[0]).toMatch(/cache-read-tokens-unavailable/);
  });

  it.each([
    [7, 'missing-input-tokens'],
    [8, 'unknown-provider'],
  ])('reports cost as unavailable for synthetic span %i (%s)', (span, reason) => {
    expect(calculateCost(recordBySpan(records, span), SYNTHETIC_PRICING)).toEqual({ status: 'unavailable', reason });
  });

  it('reports unavailable when no price matches the model', () => {
    expect(calculateCost(recordBySpan(records, 2), { ...SYNTHETIC_PRICING, entries: [] })).toEqual({
      status: 'unavailable',
      reason: 'no-matching-price',
    });
  });

  it('refuses to price inconsistent cache measurements', () => {
    const call = recordBySpan(records, 2);
    const inconsistent: SpanRecord = {
      ...call,
      usage: { ...call.usage, cacheReadInputTokens: { status: 'measured', value: 9999, attribute: 'x' } },
    };
    expect(calculateCost(inconsistent, SYNTHETIC_PRICING)).toEqual({ status: 'unavailable', reason: 'inconsistent-cache-measurement' });
  });
});
