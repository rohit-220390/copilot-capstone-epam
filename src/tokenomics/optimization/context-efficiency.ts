import type { SpanRecord } from '../model.js';
import { type MetricValues } from './metrics.js';

export interface EfficiencyValues { inputPerMeasuredCall: number | null; inputPerInvocation: number | null; invocationRatioPartial: boolean }
export function contextEfficiency(input: MetricValues['input'], modelCalls: number, invocations: number): EfficiencyValues {
  return {
    inputPerMeasuredCall: input.measuredCount ? (input.sum as number) / input.measuredCount : null,
    inputPerInvocation: invocations > 0 && input.sum !== null ? input.sum / invocations : null,
    invocationRatioPartial: invocations > 0 && input.unavailableCount > 0,
  };
}
export function repeatedPatterns(invocations: readonly SpanRecord[], calls: readonly SpanRecord[]): { consecutiveFailedCalls: number; repeatedInvocationGroups: number; repeatedModelCallGroups: number } {
  const groupedCalls = new Map<string, SpanRecord[]>();
  for (const call of calls) { const key = JSON.stringify([call.executionId, call.traceId]); const group = groupedCalls.get(key) ?? []; group.push(call); groupedCalls.set(key, group); }
  let consecutiveFailedCalls = 0;
  for (const items of groupedCalls.values()) {
    const ordered = [...items].sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? ''));
    let previousFailed = false;
    for (const call of ordered) { const failed = call.statusCode === 'error'; if (failed && previousFailed) consecutiveFailedCalls++; previousFailed = failed; }
  }
  const groups = new Map<string, number>();
  for (const invocation of invocations) {
    const key = JSON.stringify([invocation.executionId, invocation.traceId, invocation.parentSpanId, invocation.agentName]);
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  // Shared span parent and model metadata establish repetition, not identical requests or redundant work.
  const callGroups = new Map<string, number>();
  for (const call of calls) {
    if (!call.parentSpanId || (call.requestModel === null && call.responseModel === null)) continue;
    const key = JSON.stringify([call.executionId, call.traceId, call.parentSpanId, call.provider, call.requestModel, call.responseModel]);
    callGroups.set(key, (callGroups.get(key) ?? 0) + 1);
  }
  return { consecutiveFailedCalls, repeatedInvocationGroups: [...groups.values()].filter((count) => count > 1).length,
    repeatedModelCallGroups: [...callGroups.values()].filter((count) => count > 1).length };
}
