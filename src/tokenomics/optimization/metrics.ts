import type { TokenMeasurement } from '../model.js';
import { sumMeasurements, type TokenTotal } from '../baseline-report.js';

export interface MetricValues {
  input: TokenTotal; output: TokenTotal; total: TokenTotal;
  cacheRead: TokenTotal; cacheWrite: TokenTotal; cacheCreation: TokenTotal; reasoning: TokenTotal;
  modelCalls: number; failedCalls: number; toolCalls: number; invocations: number; unattributedCalls: number; delegations: number;
  inputPerMeasuredCall: number | null; inputPerInvocation: number | null; invocationRatioPartial: boolean;
}
export function summarizeMeasurements(values: readonly TokenMeasurement[]): TokenTotal { return sumMeasurements(values); }
export function ratio(numerator: number | null, denominator: number): number | null {
  return numerator === null || denominator === 0 ? null : numerator / denominator;
}
export function complete(total: TokenTotal): boolean { return total.unavailableCount === 0 && total.measuredCount > 0; }
