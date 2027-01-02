import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SpanTree } from '../attribution.js';
import type { SpanRecord, TokenMeasurement } from '../model.js';
import { assertSnapshotName, ExecutionStore } from '../execution-store.js';
import { resolveAgent, type AgentMapping } from './agent-mapping.js';
import { contextEfficiency, repeatedPatterns } from './context-efficiency.js';
import { summarizeMeasurements } from './metrics.js';
import { normalizeModel, type ModelNormalization, type ModelStatus } from './model-normalization.js';
import type { MetricValues } from './metrics.js';

export interface AnalysisOptions { dataDir: string; baselineId?: string; executionIds?: string[]; mapping?: AgentMapping; normalization?: ModelNormalization }
export interface DimensionMetrics extends Omit<MetricValues, 'toolCalls'> {
  toolCalls: number | null;
  key: string; identityKey?: string; runtimeIds?: string[]; nameSource?: 'mapping' | 'telemetry'; model?: string | null; originalModels?: string[];
  requestResponseDisagreement?: number; unrecognizedModelCalls?: number | null; modelStatusCounts?: Record<ModelStatus, number>; inputSharePct?: number | null;
}
export type TokenMetricName = 'input' | 'output' | 'total' | 'cacheRead' | 'cacheWrite' | 'reasoning';
export interface CallMeasurements { executionId: string; successfulCalls: number; failedCalls: number; successful: Record<TokenMetricName, import('../baseline-report.js').TokenTotal>; failed: Record<TokenMetricName, import('../baseline-report.js').TokenTotal> }
export interface AnalysisResult {
  side: 'baseline' | 'executions'; baselineId: string | null; executionIds: string[];
  duplicateExecutionLines: number; duplicateBaselineRecordIds: number; recordCount: number;
  callMeasurements?: CallMeasurements[];
  workflows: DimensionMetrics[]; agents: DimensionMetrics[]; models: DimensionMetrics[]; agentModels: DimensionMetrics[]; workflowModels?: DimensionMetrics[];
  unattributedCalls: number; ancestryIssues: Record<string, number>; total: DimensionMetrics;
  patterns: { consecutiveFailedCalls: number; repeatedInvocationGroups: number; repeatedModelCallGroups?: number };
  mappingSource: string | null; modelNormalization: ModelNormalization | null;
}

function measured(records: readonly SpanRecord[], field: Exclude<keyof SpanRecord['usage'], 'totalTokens'>): TokenMeasurement[] {
  return records.map((record) => record.usage[field]);
}
function metric(records: readonly SpanRecord[], invocations: readonly SpanRecord[], tools: readonly SpanRecord[], unattributed: number, delegations: number): MetricValues {
  const input = summarizeMeasurements(measured(records, 'inputTokens'));
  const output = summarizeMeasurements(measured(records, 'outputTokens'));
  const totalValues = records.map((record) => record.usage.totalTokens.status === 'derived'
    ? { status: 'measured', value: record.usage.totalTokens.value, attribute: 'derived-total' } as const
    : { status: 'unavailable', value: null, reason: 'missing', attribute: 'derived-total' } as const);
  const total = summarizeMeasurements(totalValues);
  const efficiency = contextEfficiency(input, records.length, invocations.length);
  return {
    input, output, total,
    cacheRead: summarizeMeasurements(measured(records, 'cacheReadInputTokens')),
    cacheWrite: summarizeMeasurements(measured(records, 'cacheWriteInputTokens')),
    cacheCreation: summarizeMeasurements(measured(records, 'cacheCreationInputTokens')),
    reasoning: summarizeMeasurements(measured(records, 'reasoningOutputTokens')),
    modelCalls: records.length, failedCalls: records.filter((r) => r.statusCode === 'error').length,
    toolCalls: tools.length, invocations: invocations.length, unattributedCalls: unattributed, delegations,
    inputPerMeasuredCall: efficiency.inputPerMeasuredCall,
    inputPerInvocation: efficiency.inputPerInvocation,
    invocationRatioPartial: efficiency.invocationRatioPartial,
  };
}
type AncestryInspection = { delegation: boolean; issue: 'broken-parent-chain' | 'cyclic-parent-chain' | null };
function inspectAncestry(record: SpanRecord, tree: SpanTree): AncestryInspection {
  const visited = new Set<string>([record.recordId]);
  let current = record;
  let hasAgentAncestor = false;
  while (current.parentSpanId) {
    const parent = tree.parentOf(current);
    if (!parent || parent.executionId !== record.executionId) return { delegation: record.operation === 'invoke_agent' && hasAgentAncestor, issue: 'broken-parent-chain' };
    if (visited.has(parent.recordId)) return { delegation: false, issue: 'cyclic-parent-chain' };
    visited.add(parent.recordId);
    if (parent.operation === 'invoke_agent') hasAgentAncestor = true;
    current = parent;
  }
  return { delegation: record.operation === 'invoke_agent' && hasAgentAncestor, issue: null };
}

interface CallModel { key: string; originals: string[]; disagreement: boolean; status: ModelStatus }
function normalizedModel(call: SpanRecord, config?: ModelNormalization): CallModel {
  const request = normalizeModel(call.requestModel, config); const response = normalizeModel(call.responseModel, config);
  const chosen = response.normalized ?? request.normalized ?? '(unavailable)';
  const statuses = [request.status, response.status];
  const status: ModelStatus = statuses.includes('unmapped') ? 'unmapped' : statuses.includes('unconfigured') ? 'unconfigured' : statuses.includes('normalized') ? 'normalized' : statuses.includes('canonical') ? 'canonical' : 'missing';
  return { key: JSON.stringify([call.provider, chosen]), originals: [...new Set([call.requestModel, call.responseModel].filter((v): v is string => v !== null))], disagreement: call.requestModel !== null && call.responseModel !== null && call.requestModel !== call.responseModel, status };
}
function addModel(row: RowBucket, model: CallModel): void {
  for (const original of model.originals) row.originals.add(original);
  if (model.disagreement) row.disagreements++;
  row.statuses[model.status]++;
}
function addRow(map: Map<string, RowBucket>, key: string, record: SpanRecord, kind: 'call'|'tool'|'invocation', runtime: string | null, source: 'mapping'|'telemetry', model: CallModel | null, modelKey: string | null, delegation: boolean, displayKey = key, unattributed = false): void {
  let row = map.get(key);
  if (!row) { row = { ...rowPlaceholder(displayKey), source, model: modelKey }; map.set(key, row); }
  if (kind === 'call') row.calls.push(record); else if (kind === 'tool') row.tools.push(record); else row.invocations.push(record);
  if (runtime) row.runtime.add(runtime); if (model && kind === 'call') addModel(row, model);
  if (kind === 'call' && unattributed) row.unattrib++;
  if (delegation) row.delegations++;
}
type RowBucket = { displayKey: string; calls: SpanRecord[]; tools: SpanRecord[]; invocations: SpanRecord[]; unattrib: number; delegations: number; runtime: Set<string>; source: 'mapping'|'telemetry'; originals: Set<string>; disagreements: number; statuses: Record<ModelStatus, number>; model: string | null };
function rowPlaceholder(displayKey = ''): RowBucket { return { displayKey, calls: [], tools: [], invocations: [], unattrib: 0, delegations: 0, runtime: new Set(), source: 'telemetry', originals: new Set(), disagreements: 0, statuses: { normalized: 0, canonical: 0, unmapped: 0, unconfigured: 0, missing: 0 }, model: null }; }
function finalize(map: Map<string, RowBucket>, configured: boolean): DimensionMetrics[] {
  return [...map.entries()].map(([key, row]) => ({
    key: row.displayKey || key, identityKey: key, ...metric(row.calls, row.invocations, row.tools, row.unattrib, row.delegations),
    runtimeIds: [...row.runtime].sort(), nameSource: row.source,
    ...(row.model !== null ? { model: row.model, toolCalls: null } : {}), originalModels: [...row.originals].sort(), requestResponseDisagreement: row.disagreements, unrecognizedModelCalls: configured ? row.statuses.unmapped : null, modelStatusCounts: row.statuses,
  })).sort((a, b) => a.key.localeCompare(b.key));
}
function loadBaseline(dataDir: string, id: string, records: readonly SpanRecord[]): { records: SpanRecord[]; duplicates: number } {
  const path = join(dataDir, 'baselines', `${id}.json`);
  let snapshot: unknown;
  try { snapshot = JSON.parse(readFileSync(path, 'utf8')) as unknown; } catch { throw new Error(`Cannot read baseline snapshot "${id}".`); }
  if (typeof snapshot !== 'object' || snapshot === null || !('recordIds' in snapshot) || !Array.isArray(snapshot.recordIds) || !snapshot.recordIds.every((value) => typeof value === 'string')) throw new Error(`Baseline "${id}" has invalid recordIds.`);
  const ids = snapshot.recordIds as string[]; const uniqueIds = [...new Set(ids)]; const duplicates = ids.length - uniqueIds.length;
  const byId = new Map(records.map((record) => [record.recordId, record]));
  const missing = uniqueIds.filter((recordId) => !byId.has(recordId));
  if (missing.length) throw new Error(`Baseline "${id}" references ${missing.length} missing record ID(s).`);
  return { records: uniqueIds.map((recordId) => byId.get(recordId)!), duplicates };
}
export function analyze(options: AnalysisOptions): AnalysisResult {
  if (options.baselineId !== undefined) assertSnapshotName(options.baselineId);
  const store = new ExecutionStore(options.dataDir); const read = store.readAll();
  const baseline = options.baselineId !== undefined ? loadBaseline(options.dataDir, options.baselineId, read.records) : null;
  const selected = (baseline?.records ?? read.records.filter((record) => options.executionIds?.includes(record.executionId)))
    .filter((record) => !record.attributionOnly);
  const executions = [...new Set(selected.map((record) => record.executionId))].sort();
  const tree = new SpanTree(read.records);
  const calls = selected.filter((record) => record.operation === 'chat');
  const toolRecords = selected.filter((record) => record.operation === 'execute_tool');
  const invocations = selected.filter((record) => record.operation === 'invoke_agent');
  const attribution = new Map<string, ReturnType<SpanTree['attribute']>>();
  const issues: Record<string, number> = {};
  const delegationIds = new Set<string>();
  for (const call of [...calls, ...toolRecords, ...invocations]) {
    const result = tree.attribute(call); attribution.set(call.recordId, result);
    const ancestry = inspectAncestry(call, tree);
    if (ancestry.delegation) delegationIds.add(call.recordId);
    const reasons = new Set<string>();
    if (result.status === 'unattributed') reasons.add(result.reason);
    if (ancestry.issue) reasons.add(ancestry.issue);
    for (const reason of reasons) issues[reason] = (issues[reason] ?? 0) + 1;
  }
  const agentMap = new Map<string, RowBucket>(); const modelMap = new Map<string, RowBucket>(); const crossMap = new Map<string, RowBucket>(); const workflowMap = new Map<string, RowBucket>(); const workflowModelMap = new Map<string, RowBucket>();
  for (const record of selected) {
    const bucket = workflowMap.get(record.executionId) ?? rowPlaceholder(); workflowMap.set(record.executionId, bucket);
    const kind = record.operation === 'chat' ? 'call' : record.operation === 'execute_tool' ? 'tool' : record.operation === 'invoke_agent' ? 'invocation' : null;
    if (!kind) continue;
    const resolved = attribution.get(record.recordId); const agent = resolved?.status === 'attributed' ? resolveAgent(resolved.agentName, options.mapping) : null;
    const model = record.operation === 'chat' ? normalizedModel(record, options.normalization) : null;
    if (kind === 'call' && !agent) bucket.unattrib++;
    if (kind === 'invocation' && delegationIds.has(record.recordId)) bucket.delegations++;
    if (kind === 'call') bucket.calls.push(record); if (kind === 'tool') bucket.tools.push(record); if (kind === 'invocation') bucket.invocations.push(record);
    if (kind === 'call') {
      addModel(bucket, model!);
      const modelKey = model!.key; addRow(modelMap, modelKey, record, kind, null, 'telemetry', model, modelKey, false, modelKey, !agent);
      const workflowModelKey = JSON.stringify([record.executionId, modelKey]);
      addRow(workflowModelMap, workflowModelKey, record, kind, null, 'telemetry', model, modelKey, false, workflowModelKey, !agent);
      if (agent) {
        const agentKey = `${agent.nameSource}:${agent.logicalAgent}`;
        addRow(agentMap, agentKey, record, kind, agent.runtimeId, agent.nameSource, model, null, false, agent.logicalAgent);
        const crossKey = JSON.stringify([agentKey, modelKey]);
        const crossLabel = JSON.stringify([agent.logicalAgent, modelKey]);
        addRow(crossMap, crossKey, record, kind, agent.runtimeId, agent.nameSource, model, modelKey, false, crossLabel);
      }
    } else if (agent) {
      addRow(agentMap, `${agent.nameSource}:${agent.logicalAgent}`, record, kind, agent.runtimeId, agent.nameSource, null, null, kind === 'invocation' && delegationIds.has(record.recordId), agent.logicalAgent);
    }
    
  }
  const total = metric(calls, invocations, toolRecords, calls.filter((c) => attribution.get(c.recordId)?.status !== 'attributed').length, delegationIds.size);
  const configured = options.normalization !== undefined;
  const workflowRows = finalize(workflowMap, configured);
  const callMeasurements: CallMeasurements[] = [...workflowMap.entries()].map(([executionId, row]) => {
    const successful = row.calls.filter((call) => call.statusCode !== 'error');
    const failed = row.calls.filter((call) => call.statusCode === 'error');
    const values = (records: SpanRecord[]): Record<TokenMetricName, import('../baseline-report.js').TokenTotal> => {
      const m = metric(records, [], [], 0, 0);
      return { input: m.input, output: m.output, total: m.total, cacheRead: m.cacheRead, cacheWrite: m.cacheWrite, reasoning: m.reasoning };
    };
    return { executionId, successfulCalls: successful.length, failedCalls: failed.length, successful: values(successful), failed: values(failed) };
  });
  const agentRows = finalize(agentMap, configured).map((row) => ({ ...row, inputSharePct: total.input.sum === null || total.input.sum === 0 || row.input.sum === null ? null : row.input.sum / total.input.sum * 100 }));
  const modelRows = finalize(modelMap, configured); const crossRows = finalize(crossMap, configured);
  const statuses = rowPlaceholder().statuses;
  for (const row of workflowMap.values()) for (const status of Object.keys(statuses) as ModelStatus[]) statuses[status] += row.statuses[status];
  const patterns = repeatedPatterns(invocations, calls);
  return { side: baseline ? 'baseline' : 'executions', baselineId: options.baselineId ?? null, executionIds: executions, duplicateExecutionLines: read.duplicateLines, duplicateBaselineRecordIds: baseline?.duplicates ?? 0, recordCount: selected.length, callMeasurements, workflows: workflowRows, agents: agentRows, models: modelRows, agentModels: crossRows, workflowModels: finalize(workflowModelMap, configured), unattributedCalls: total.unattributedCalls, ancestryIssues: issues, total: { key: 'all workflows', ...total, unrecognizedModelCalls: configured ? statuses.unmapped : null, modelStatusCounts: statuses }, patterns, mappingSource: options.mapping?.source ?? null, modelNormalization: options.normalization ?? null };
}



