import { readFileSync } from 'node:fs';
import type { SpanRecord } from './model.js';

/**
 * Pricing is supplied by a human-owned JSON file — no prices are hardcoded.
 * Rates are per one million tokens in the config's single currency.
 */
export interface PricingEntry {
  provider: string;
  model: string;
  /** Inclusive, ISO date or date-time. */
  effectiveFrom: string;
  /** Exclusive; omit or null for open-ended. */
  effectiveTo?: string | null;
  inputPerMillionTokens: number;
  outputPerMillionTokens: number;
  /** Optional discounted rate for cache-read input tokens. */
  cachedInputPerMillionTokens?: number | null;
  /**
   * Whether the telemetry's input token count already includes cache-read tokens.
   * Required when a cached rate is set, because the correct formula depends on it.
   */
  cachedInputIncludedInInput?: boolean;
}

export interface PricingConfig {
  pricingSource: string;
  effectiveDate: string;
  currency: string;
  owner?: string;
  entries: PricingEntry[];
}

export type CostUnavailableReason =
  | 'missing-input-tokens'
  | 'missing-output-tokens'
  | 'unknown-provider'
  | 'unknown-model'
  | 'missing-timestamp'
  | 'no-matching-price'
  | 'inconsistent-cache-measurement';

export type CostResult =
  | { status: 'calculated'; amount: number; currency: string; pricingSource: string; priceEffectiveFrom: string; notes: string[] }
  | { status: 'unavailable'; reason: CostUnavailableReason };

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isValidDate(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function validateEntry(entry: unknown, index: number): PricingEntry {
  const where = `entries[${index}]`;
  if (typeof entry !== 'object' || entry === null) throw new Error(`Pricing ${where} must be an object.`);
  const e = entry as Record<string, unknown>;
  if (typeof e.provider !== 'string' || e.provider.trim() === '') throw new Error(`Pricing ${where}.provider is required.`);
  if (typeof e.model !== 'string' || e.model.trim() === '') throw new Error(`Pricing ${where}.model is required.`);
  if (!isValidDate(e.effectiveFrom)) throw new Error(`Pricing ${where}.effectiveFrom must be a valid date.`);
  if (e.effectiveTo !== undefined && e.effectiveTo !== null && !isValidDate(e.effectiveTo)) {
    throw new Error(`Pricing ${where}.effectiveTo must be a valid date or null.`);
  }
  if (!isNonNegativeNumber(e.inputPerMillionTokens)) throw new Error(`Pricing ${where}.inputPerMillionTokens must be a non-negative number.`);
  if (!isNonNegativeNumber(e.outputPerMillionTokens)) throw new Error(`Pricing ${where}.outputPerMillionTokens must be a non-negative number.`);
  const cachedRate = e.cachedInputPerMillionTokens;
  if (cachedRate !== undefined && cachedRate !== null) {
    if (!isNonNegativeNumber(cachedRate)) throw new Error(`Pricing ${where}.cachedInputPerMillionTokens must be a non-negative number.`);
    if (typeof e.cachedInputIncludedInInput !== 'boolean') {
      throw new Error(`Pricing ${where}.cachedInputIncludedInInput is required when cachedInputPerMillionTokens is set.`);
    }
  }
  return e as unknown as PricingEntry;
}

export function parsePricingConfig(raw: unknown): PricingConfig {
  if (typeof raw !== 'object' || raw === null) throw new Error('Pricing config must be a JSON object.');
  const c = raw as Record<string, unknown>;
  if (typeof c.pricingSource !== 'string' || c.pricingSource.trim() === '') {
    throw new Error('Pricing config requires "pricingSource" identifying where the rates came from.');
  }
  if (!isValidDate(c.effectiveDate)) throw new Error('Pricing config requires a valid "effectiveDate".');
  if (typeof c.currency !== 'string' || !/^[A-Z]{3}$/.test(c.currency)) {
    throw new Error('Pricing config requires a 3-letter ISO "currency" code.');
  }
  if (!Array.isArray(c.entries)) throw new Error('Pricing config requires an "entries" array.');
  return { ...(c as unknown as PricingConfig), entries: c.entries.map(validateEntry) };
}

export function loadPricingConfig(filePath: string): PricingConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(filePath, 'utf-8'));
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot read pricing config "${filePath}": ${detail}`);
  }
  return parsePricingConfig(raw);
}

export function findPrice(config: PricingConfig, provider: string, model: string, at: Date): PricingEntry | undefined {
  const time = at.getTime();
  return config.entries.find(
    (entry) =>
      entry.provider === provider &&
      entry.model === model &&
      Date.parse(entry.effectiveFrom) <= time &&
      (entry.effectiveTo === undefined || entry.effectiveTo === null || time < Date.parse(entry.effectiveTo)),
  );
}

const PER_MILLION = 1_000_000;

/** Cost is calculated only from measured tokens and an explicitly configured, date-effective price. */
export function calculateCost(record: SpanRecord, config: PricingConfig): CostResult {
  const { inputTokens, outputTokens, cacheReadInputTokens } = record.usage;
  if (inputTokens.status !== 'measured') return { status: 'unavailable', reason: 'missing-input-tokens' };
  if (outputTokens.status !== 'measured') return { status: 'unavailable', reason: 'missing-output-tokens' };
  if (!record.provider) return { status: 'unavailable', reason: 'unknown-provider' };
  const model = record.responseModel ?? record.requestModel;
  if (!model) return { status: 'unavailable', reason: 'unknown-model' };
  if (!record.startTime) return { status: 'unavailable', reason: 'missing-timestamp' };

  const price = findPrice(config, record.provider, model, new Date(record.startTime));
  if (!price) return { status: 'unavailable', reason: 'no-matching-price' };

  const notes: string[] = [];
  let inputCost = (inputTokens.value * price.inputPerMillionTokens) / PER_MILLION;
  const cachedRate = price.cachedInputPerMillionTokens;

  if (cachedRate !== undefined && cachedRate !== null) {
    if (cacheReadInputTokens.status === 'measured') {
      const cached = cacheReadInputTokens.value;
      if (price.cachedInputIncludedInInput) {
        if (cached > inputTokens.value) return { status: 'unavailable', reason: 'inconsistent-cache-measurement' };
        inputCost = ((inputTokens.value - cached) * price.inputPerMillionTokens + cached * cachedRate) / PER_MILLION;
      } else {
        inputCost += (cached * cachedRate) / PER_MILLION;
      }
    } else {
      notes.push('cache-read-tokens-unavailable: all input billed at the full input rate');
    }
  } else if (cacheReadInputTokens.status === 'measured' && cacheReadInputTokens.value > 0) {
    notes.push('no-cached-rate-configured: cache-read tokens billed as part of input at the full input rate');
  }
  const { cacheWriteInputTokens, cacheCreationInputTokens } = record.usage;
  if (
    (cacheWriteInputTokens.status === 'measured' && cacheWriteInputTokens.value > 0) ||
    (cacheCreationInputTokens.status === 'measured' && cacheCreationInputTokens.value > 0)
  ) {
    notes.push('cache-write tokens billed as part of input at the full input rate (no cache-write rate supported)');
  }

  const outputCost = (outputTokens.value * price.outputPerMillionTokens) / PER_MILLION;
  return {
    status: 'calculated',
    amount: inputCost + outputCost,
    currency: config.currency,
    pricingSource: config.pricingSource,
    priceEffectiveFrom: price.effectiveFrom,
    notes,
  };
}
