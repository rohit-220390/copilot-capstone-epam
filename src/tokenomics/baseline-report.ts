import { SpanTree } from './attribution.js';
import type { AgentAttribution, AgentDisplayNameSource, SpanRecord, TokenMeasurement } from './model.js';
import { calculateCost, type CostUnavailableReason, type PricingConfig } from './pricing.js';
import { REPORTED_ATTRIBUTES } from './telemetry/attribute-keys.js';

/** Sum of measured values only. `sum` is null when nothing was measured — never 0 by default. */
export interface TokenTotal {
  sum: number | null;
  measuredCount: number;
  unavailableCount: number;
  /** True only when every contributing value was measured. */
  complete: boolean;
}

/**
 * Model-call usage. Cache counts are subsets of input and reasoning is a subset of output, so they are
 * reported alongside — never added to — the input/output totals.
 */
export interface UsageTotals {
  inputTokens: TokenTotal;
  outputTokens: TokenTotal;
  cacheReadInputTokens: TokenTotal;
  cacheCreationInputTokens: TokenTotal;
  cacheWriteInputTokens: TokenTotal;
  reasoningOutputTokens: TokenTotal;
}

export interface ModelUsageRow extends UsageTotals {
  provider: string | null;
  model: string | null;
  modelCalls: number;
}

/** Whether an invoke_agent span's own usage equals the sum of the model calls attributed to it. */
export type Reconciliation = 'match' | 'mismatch' | 'not-comparable';

/** One invoke_agent span: the runtime's aggregate kept separate from the underlying model calls. */
export interface AgentInvocation {
  agentName: string | null;
  displayName: string | null;
  displayNameSource: AgentDisplayNameSource | null;
  agentType: string | null;
  traceId: string;
  spanId: string;
  runtimeAggregate: { inputTokens: TokenMeasurement; outputTokens: TokenMeasurement };
  modelCallRecordIds: string[];
  modelCallTotals: { inputTokens: TokenTotal; outputTokens: TokenTotal };
  reconciliation: Reconciliation;
}

export interface AgentUsageRow extends UsageTotals {
  /** Runtime identifier (`gen_ai.agent.name`), possibly opaque. */
  agentName: string;
  /** Null when no explicit display-name source was observed or sources disagree. */
  displayName: string | null;
  displayNameSource: AgentDisplayNameSource | null;
  agentType: string | null;
  invocations: number;
  modelCalls: number;
  /** The chat records the usage totals were summed from. */
  modelCallRecordIds: string[];
  /** Sum of the runtime's per-invocation aggregates — exposed for comparison, never added to the totals above. */
  runtimeAggregate: { inputTokens: TokenTotal; outputTokens: TokenTotal };
  reconciliation: Record<Reconciliation, number>;
}

export type CostSummary =
  | { status: 'not-configured' }
  | {
      status: 'configured';
      pricingSource: string;
      effectiveDate: string;
      currency: string;
      calculatedTotal: number | null;
      calculatedCount: number;
      unavailableCount: number;
      unavailableReasons: Partial<Record<CostUnavailableReason, number>>;
      complete: boolean;
      byAgent: Record<string, number>;
    };

export interface ReportFilter {
  executionId?: string;
  jiraKey?: string;
}

export interface BaselineReport {
  schemaVersion: 2;
  generatedAt: string;
  filter: ReportFilter;
  records: { total: number; inScope: number };
  executions: {
    /** Executions containing at least one GenAI span (invoke_agent, chat, execute_tool). */
    observed: number;
    /** Executions with no invoke_agent/chat/execute_tool span (session timing, embeddings, ...); excluded from `observed`. */
    telemetryOnly: number;
    withoutModelCalls: number;
    withUnavailableTokenData: number;
    withUnavailableAgentAttribution: number;
  };
  agentExecutions: { observed: number; named: number; unnamed: number; withDisplayName: number };
  modelCalls: { observed: number; withInputAndOutputTokens: number; withCacheReadTokens: number; unattributed: number };
  tokens: UsageTotals & { totalTokens: TokenTotal };
  modelDistribution: ModelUsageRow[];
  agents: AgentUsageRow[];
  agentInvocations: AgentInvocation[];
  unattributedReasons: Record<string, number>;
  coverage: {
    tokenCoveragePct: number | null;
    agentAttributionCoveragePct: number | null;
    attributesObserved: string[];
    attributesMissing: string[];
  };
  cost: CostSummary;
  notes: string[];
}

export function sumMeasurements(measurements: readonly TokenMeasurement[]): TokenTotal {
  let sum = 0;
  let measuredCount = 0;
  for (const m of measurements) {
    if (m.status === 'measured') {
      sum += m.value;
      measuredCount++;
    }
  }
  const unavailableCount = measurements.length - measuredCount;
  return { sum: measuredCount > 0 ? sum : null, measuredCount, unavailableCount, complete: measurements.length > 0 && unavailableCount === 0 };
}

function usageTotals(calls: readonly SpanRecord[]): UsageTotals {
  return {
    inputTokens: sumMeasurements(calls.map((c) => c.usage.inputTokens)),
    outputTokens: sumMeasurements(calls.map((c) => c.usage.outputTokens)),
    cacheReadInputTokens: sumMeasurements(calls.map((c) => c.usage.cacheReadInputTokens)),
    cacheCreationInputTokens: sumMeasurements(calls.map((c) => c.usage.cacheCreationInputTokens)),
    cacheWriteInputTokens: sumMeasurements(calls.map((c) => c.usage.cacheWriteInputTokens)),
    reasoningOutputTokens: sumMeasurements(calls.map((c) => c.usage.reasoningOutputTokens)),
  };
}

function totalTokens(calls: readonly SpanRecord[]): TokenTotal {
  let sum = 0;
  let measuredCount = 0;
  for (const call of calls) {
    if (call.usage.totalTokens.status === 'derived') {
      sum += call.usage.totalTokens.value;
      measuredCount++;
    }
  }
  const unavailableCount = calls.length - measuredCount;
  return { sum: measuredCount > 0 ? sum : null, measuredCount, unavailableCount, complete: calls.length > 0 && unavailableCount === 0 };
}

function hasTokens(call: SpanRecord): boolean {
  return call.usage.inputTokens.status === 'measured' && call.usage.outputTokens.status === 'measured';
}

function percentage(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 10000) / 100;
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const bucket = groups.get(k);
    if (bucket) bucket.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

function modelOf(call: SpanRecord): string | null {
  return call.responseModel ?? call.requestModel;
}

function buildModelDistribution(calls: readonly SpanRecord[]): ModelUsageRow[] {
  const groups = groupBy(calls, (c) => JSON.stringify([c.provider, modelOf(c)]));
  return [...groups.values()].map((group) => ({
    provider: group[0].provider,
    model: modelOf(group[0]),
    modelCalls: group.length,
    ...usageTotals(group),
  }));
}

function reconcile(aggregate: AgentInvocation['runtimeAggregate'], totals: AgentInvocation['modelCallTotals'], calls: number): Reconciliation {
  if (calls === 0 || aggregate.inputTokens.status !== 'measured' || aggregate.outputTokens.status !== 'measured') return 'not-comparable';
  if (!totals.inputTokens.complete || !totals.outputTokens.complete) return 'not-comparable';
  return aggregate.inputTokens.value === totals.inputTokens.sum && aggregate.outputTokens.value === totals.outputTokens.sum ? 'match' : 'mismatch';
}

function buildInvocations(agentSpans: readonly SpanRecord[], callsByAgentSpan: Map<string, SpanRecord[]>): AgentInvocation[] {
  return agentSpans.map((span) => {
    const calls = callsByAgentSpan.get(span.recordId) ?? [];
    const runtimeAggregate = { inputTokens: span.usage.inputTokens, outputTokens: span.usage.outputTokens };
    const modelCallTotals = {
      inputTokens: sumMeasurements(calls.map((c) => c.usage.inputTokens)),
      outputTokens: sumMeasurements(calls.map((c) => c.usage.outputTokens)),
    };
    return {
      agentName: span.agentName,
      displayName: span.agentDisplayName,
      displayNameSource: span.agentDisplayNameSource,
      agentType: span.agentType,
      traceId: span.traceId,
      spanId: span.spanId,
      runtimeAggregate,
      modelCallRecordIds: calls.map((c) => c.recordId),
      modelCallTotals,
      reconciliation: reconcile(runtimeAggregate, modelCallTotals, calls.length),
    };
  });
}

function singleValue<T>(values: ReadonlyArray<T | null>): T | null {
  const distinct = [...new Set(values.filter((v): v is T => v !== null))];
  return distinct.length === 1 ? distinct[0] : null;
}

function buildAgentRows(
  calls: readonly SpanRecord[],
  attributions: Map<string, AgentAttribution>,
  invocations: readonly AgentInvocation[],
): AgentUsageRow[] {
  const attributedCalls = new Map<string, { call: SpanRecord; attribution: Extract<AgentAttribution, { status: 'attributed' }> }[]>();
  for (const call of calls) {
    const attribution = attributions.get(call.recordId);
    if (attribution?.status !== 'attributed') continue;
    const bucket = attributedCalls.get(attribution.agentName) ?? [];
    bucket.push({ call, attribution });
    attributedCalls.set(attribution.agentName, bucket);
  }
  for (const invocation of invocations) {
    if (invocation.agentName && !attributedCalls.has(invocation.agentName)) attributedCalls.set(invocation.agentName, []);
  }

  return [...attributedCalls.entries()]
    .map(([agentName, entries]) => {
      const agentInvocations = invocations.filter((i) => i.agentName === agentName);
      const group = entries.map((e) => e.call);
      const displayName = singleValue([...agentInvocations.map((i) => i.displayName), ...entries.map((e) => e.attribution.displayName)]);
      const reconciliation: Record<Reconciliation, number> = { match: 0, mismatch: 0, 'not-comparable': 0 };
      for (const invocation of agentInvocations) reconciliation[invocation.reconciliation]++;
      return {
        agentName,
        displayName,
        displayNameSource: displayName === null ? null : ('description-prefix' as const),
        agentType: singleValue([...agentInvocations.map((i) => i.agentType), ...entries.map((e) => e.attribution.agentType)]),
        invocations: agentInvocations.length,
        modelCalls: group.length,
        modelCallRecordIds: group.map((c) => c.recordId),
        ...usageTotals(group),
        runtimeAggregate: {
          inputTokens: sumMeasurements(agentInvocations.map((i) => i.runtimeAggregate.inputTokens)),
          outputTokens: sumMeasurements(agentInvocations.map((i) => i.runtimeAggregate.outputTokens)),
        },
        reconciliation,
      };
    })
    .sort((a, b) => a.agentName.localeCompare(b.agentName));
}

function buildCostSummary(
  calls: readonly SpanRecord[],
  attributions: Map<string, AgentAttribution>,
  pricing: PricingConfig | undefined,
): CostSummary {
  if (!pricing) return { status: 'not-configured' };

  let total = 0;
  let calculatedCount = 0;
  const unavailableReasons: Partial<Record<CostUnavailableReason, number>> = {};
  const byAgent: Record<string, number> = {};

  for (const call of calls) {
    const cost = calculateCost(call, pricing);
    if (cost.status === 'unavailable') {
      unavailableReasons[cost.reason] = (unavailableReasons[cost.reason] ?? 0) + 1;
      continue;
    }
    total += cost.amount;
    calculatedCount++;
    const attribution = attributions.get(call.recordId);
    const agentKey = attribution?.status === 'attributed' ? attribution.agentName : '(unattributed)';
    byAgent[agentKey] = (byAgent[agentKey] ?? 0) + cost.amount;
  }

  const unavailableCount = calls.length - calculatedCount;
  return {
    status: 'configured',
    pricingSource: pricing.pricingSource,
    effectiveDate: pricing.effectiveDate,
    currency: pricing.currency,
    calculatedTotal: calculatedCount > 0 ? total : null,
    calculatedCount,
    unavailableCount,
    unavailableReasons,
    complete: calls.length > 0 && unavailableCount === 0,
    byAgent,
  };
}

export function matchesFilter(record: SpanRecord, filter: ReportFilter): boolean {
  if (record.attributionOnly) return false;
  if (filter.executionId && record.executionId !== filter.executionId) return false;
  if (filter.jiraKey && record.jiraKey !== filter.jiraKey) return false;
  return true;
}

export interface BuildReportOptions {
  filter?: ReportFilter;
  pricing?: PricingConfig;
  now?: Date;
}

export function buildBaselineReport(allRecords: readonly SpanRecord[], options: BuildReportOptions = {}): BaselineReport {
  const filter = options.filter ?? {};
  // The tree spans all records so parent chains resolve even when a filter narrows the scope.
  const tree = new SpanTree(allRecords);
  const records = allRecords.filter((r) => matchesFilter(r, filter));
  const calls = records.filter((r) => r.operation === 'chat');
  const agentSpans = records.filter((r) => r.operation === 'invoke_agent');

  const attributions = new Map<string, AgentAttribution>();
  const callsByAgentSpan = new Map<string, SpanRecord[]>();
  const unattributedReasons: Record<string, number> = {};
  for (const call of calls) {
    const attribution = tree.attribute(call);
    attributions.set(call.recordId, attribution);
    if (attribution.status === 'unattributed') {
      unattributedReasons[attribution.reason] = (unattributedReasons[attribution.reason] ?? 0) + 1;
      continue;
    }
    const key = `${call.traceId}:${attribution.agentSpanId}`;
    callsByAgentSpan.set(key, [...(callsByAgentSpan.get(key) ?? []), call]);
  }
  const unattributedCount = calls.length - [...attributions.values()].filter((a) => a.status === 'attributed').length;
  const invocations = buildInvocations(agentSpans, callsByAgentSpan);

  const genAiExecutionIds = new Set(records.filter((r) => r.operation !== 'other').map((r) => r.executionId));
  const allExecutionIds = new Set(records.map((r) => r.executionId));
  const callsByExecution = groupBy(calls, (c) => c.executionId);
  let withoutModelCalls = 0;
  let withUnavailableTokenData = 0;
  let withUnavailableAgentAttribution = 0;
  for (const id of genAiExecutionIds) {
    const execCalls = callsByExecution.get(id) ?? [];
    if (execCalls.length === 0) {
      withoutModelCalls++;
      withUnavailableTokenData++;
      withUnavailableAgentAttribution++;
      continue;
    }
    if (execCalls.some((c) => !hasTokens(c))) withUnavailableTokenData++;
    if (execCalls.some((c) => attributions.get(c.recordId)?.status !== 'attributed')) withUnavailableAgentAttribution++;
  }

  const observed = new Set(records.flatMap((r) => r.observedAttributeKeys));
  const attributesObserved = REPORTED_ATTRIBUTES.filter((k) => observed.has(k));
  const attributesMissing = REPORTED_ATTRIBUTES.filter((k) => !observed.has(k));

  const notes = [
    'Token totals sum measured values only; unavailable values are excluded and never treated as zero.',
    'Totals come from model-call (chat) spans only. invoke_agent usage is a runtime aggregate over the agent turns and is reported separately (agentInvocations, agents[].runtimeAggregate), never added.',
    'Cache-read/cache-write tokens are subsets of input; reasoning tokens are a subset of output. They are never added to input/output totals.',
  ];
  if (calls.length === 0) notes.push('No model-call spans observed: actual token usage is unavailable for this scope.');
  if (attributesMissing.includes('gen_ai.usage.input_tokens') || attributesMissing.includes('gen_ai.usage.output_tokens')) {
    notes.push('Input and/or output token attributes were not observed in any in-scope span.');
  }
  if (invocations.some((i) => i.reconciliation === 'mismatch')) {
    notes.push('At least one invoke_agent aggregate differs from the sum of its attributed model calls (see agentInvocations).');
  }

  return {
    schemaVersion: 2,
    generatedAt: (options.now ?? new Date()).toISOString(),
    filter,
    records: { total: allRecords.length, inScope: records.length },
    executions: {
      observed: genAiExecutionIds.size,
      telemetryOnly: allExecutionIds.size - genAiExecutionIds.size,
      withoutModelCalls,
      withUnavailableTokenData,
      withUnavailableAgentAttribution,
    },
    agentExecutions: {
      observed: agentSpans.length,
      named: agentSpans.filter((s) => s.agentName).length,
      unnamed: agentSpans.filter((s) => !s.agentName).length,
      withDisplayName: agentSpans.filter((s) => s.agentDisplayName).length,
    },
    modelCalls: {
      observed: calls.length,
      withInputAndOutputTokens: calls.filter(hasTokens).length,
      withCacheReadTokens: calls.filter((c) => c.usage.cacheReadInputTokens.status === 'measured').length,
      unattributed: unattributedCount,
    },
    tokens: { ...usageTotals(calls), totalTokens: totalTokens(calls) },
    modelDistribution: buildModelDistribution(calls),
    agents: buildAgentRows(calls, attributions, invocations),
    agentInvocations: invocations,
    unattributedReasons,
    coverage: {
      tokenCoveragePct: percentage(calls.filter(hasTokens).length, calls.length),
      agentAttributionCoveragePct: percentage(calls.length - unattributedCount, calls.length),
      attributesObserved,
      attributesMissing,
    },
    cost: buildCostSummary(calls, attributions, options.pricing),
    notes,
  };
}
