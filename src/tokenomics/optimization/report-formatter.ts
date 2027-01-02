import type { AnalysisResult } from './analysis.js';
import { CAVEATED_LABEL, SUCCESSFUL_CALL_LABEL, type ComparisonResult, type MetricComparison } from './comparison.js';
import type { OptimizationReport } from './recommendations.js';
function value(number: number | null | undefined): string { return number == null ? 'unavailable' : number.toLocaleString('en-US'); }
function pct(number: number | null | undefined): string { return number == null ? 'unavailable' : `${number.toFixed(2)}%`; }
function coverage(metric: MetricComparison): string {
  const side = (item: MetricComparison['baselineCoverage']): string => item ? `${item.measuredCount}/${item.measuredCount + item.unavailableCount}` : 'unavailable';
  return `coverage baseline ${side(metric.baselineCoverage)}, optimized ${side(metric.optimizedCoverage)}`;
}
function metricText(metric: MetricComparison): string {
  if (metric.label === SUCCESSFUL_CALL_LABEL) return `${SUCCESSFUL_CALL_LABEL}: ${value(metric.successfulCallSavings ?? null)} (${pct(metric.successfulCallSavingsPct ?? null)})`;
  if (metric.label === 'savings') return `savings ${value(metric.savings)} (${pct(metric.savingsPct)})`;
  if (metric.label === CAVEATED_LABEL) return `${CAVEATED_LABEL}: ${value(metric.difference)} (${pct(metric.differencePct)})`;
  return 'unavailable';
}
function details(comparison: ComparisonResult): string[] {
  const lines = ['', 'Metric eligibility:'];
  let missingFailed = false;
  for (const [name, metric] of Object.entries(comparison.workflowMetrics)) {
    if (!metric.eligibility || !metric.callCoverage) continue;
    const describe = (side: typeof metric.callCoverage.before): string => `successful ${side.measuredSuccessful}/${side.successfulCalls} (missing ${side.missingSuccessful}), failed ${side.measuredFailed}/${side.failedCalls} (missing ${side.missingFailed}), coverage ${pct(side.coveragePct)}`;
    missingFailed ||= metric.callCoverage.before.missingFailed > 0 || metric.callCoverage.after.missingFailed > 0;
    lines.push(`${name}: ${metric.eligibility.eligible ? 'eligible' : 'ineligible'}; label ${metric.label}${metric.eligibility.reasons.length ? ` - ${metric.eligibility.reasons.join('; ')}` : ''}; before ${describe(metric.callCoverage.before)}; after ${describe(metric.callCoverage.after)}`);
  }
  if (missingFailed) lines.push('Successful-call figures are not total workflow token savings: failed calls have unavailable token measurements.');
  lines.push('', 'Per-run table:');
  for (const run of comparison.runs ?? []) {
    const fields = (['input', 'output', 'total', 'cacheRead', 'cacheWrite', 'reasoning'] as const).map((name) => `${name} ${value(run[name].sum)} (${run[name].measuredCount} measured, ${run[name].unavailableCount} unavailable)`);
    lines.push(`${run.side} ${run.executionId}: ${fields.join('; ')}; modelCalls ${value(run.modelCalls)}; failedCalls ${value(run.failedCalls)}; toolCalls ${value(run.toolCalls)}`);
  }
  lines.push('', 'Statistics:');
  if (comparison.statistics) for (const side of ['before', 'after'] as const) for (const [name, stat] of Object.entries(comparison.statistics[side])) lines.push(`${side} ${name}: n ${stat.n}; mean ${value(stat.mean)}; min ${value(stat.min)}; max ${value(stat.max)}; sampleStdDev ${value(stat.sampleStdDev)}; partial ${stat.partial}`);
  lines.push('', `Configuration differences: ${JSON.stringify(comparison.integrity.configurationDifferences ?? [])}`, `Configuration drift: ${JSON.stringify(comparison.integrity.configurationDrift ?? [])}`);
  return lines;
}
function evidenceLines(comparison: ComparisonResult): string[] {
  return comparison.runEvidence ? ['', 'Per-run structured evidence:', ...comparison.runEvidence.map((item) => `${item.side} ${item.executionId}: ${JSON.stringify(item.evidence)}`)] : [];
}
export function formatModelBreakdowns(analysis: AnalysisResult): string[] {
  const rows = (items: AnalysisResult['models']): string[] => items.map((row) =>
    `- ${row.key}; calls ${row.modelCalls}; tool calls unavailable; input ${value(row.input.sum)}; output ${value(row.output.sum)}; total ${value(row.total.sum)}; unattributed ${row.unattributedCalls}; originals ${JSON.stringify(row.originalModels ?? [])}; model status ${row.modelStatusCounts ? JSON.stringify(row.modelStatusCounts) : 'unavailable'}; unrecognized ${value(row.unrecognizedModelCalls)}`);
  return [
    '', `Model status counts: ${analysis.total.modelStatusCounts ? JSON.stringify(analysis.total.modelStatusCounts) : 'unavailable'}`,
    '', 'Model breakdown:', ...rows(analysis.models),
    '', 'Workflow/model breakdown:', ...rows(analysis.workflowModels ?? []),
    '', 'Agent/model breakdown (attributed calls only):', ...rows(analysis.agentModels),
  ];
}
export function formatAnalysis(analysis: AnalysisResult, report?: OptimizationReport): string {
  const comparison = report?.comparison ?? null;
  const annotation = report?.baselineAnnotation;
  const annotationText = annotation ? ['Baseline provisional: ' + String(annotation.provisional), ...annotation.limitations.map((limitation) => 'Baseline limitation: ' + limitation)].join('\n') : 'Baseline annotation: unavailable';
  if (comparison?.integrity.state === 'not-comparable') {
    const lines = [annotationText, formatComparison(comparison), '', 'Recommendations (telemetry-derived investigation targets; no automatic changes):'];
    for (const recommendation of report?.recommendations ?? []) {
      const statement = recommendation.statement.replace(/\s*\([^)]*%[^)]*\)/g, '');
      const evidence = recommendation.evidence.filter((item) => !/sharePct|percentage|percent/i.test(item));
      lines.push(`- #${recommendation.rank} ${recommendation.target}: ${statement} Evidence: ${evidence.join('; ')} Caveat: ${recommendation.caveat}`);
    }
    if (!report?.recommendations.length) lines.push('- No evidence-backed recommendations available.');
    lines.push(...formatModelBreakdowns(analysis));
    return [lines.join('\n').replace(/-?\d[\d,]*(?:\.\d+)?\s*%/g, '[percentage omitted]'), ...evidenceLines(comparison)].join('\n');
  }
  const lines = [
    'Tokenomics optimization analysis',
    annotationText,
    `Baseline ID: ${comparison?.baselineId ?? analysis.baselineId ?? 'unavailable'}`,
    `Experiment ID: ${comparison?.experimentId ?? 'unavailable'}`,
    `Validity: ${comparison?.integrity.state ?? 'analysis only'}`,
    ...(!comparison && analysis.side === 'executions'
      ? [`Selected execution tokens: ${value(analysis.total.total.sum)}`, `Selected input/output: ${value(analysis.total.input.sum)}/${value(analysis.total.output.sum)}`]
      : [`Baseline tokens: ${value(comparison ? comparison.baseline.totalTokens : analysis.total.total.sum)}`, `Baseline input/output: ${value(comparison ? comparison.baseline.totalInput : analysis.total.input.sum)}/${value(comparison ? comparison.baseline.totalOutput : analysis.total.output.sum)}`,
        `Optimized tokens: ${value(comparison?.optimized.totalTokens ?? null)}`, `Optimized input/output: ${value(comparison?.optimized.totalInput ?? null)}/${value(comparison?.optimized.totalOutput ?? null)}`]),
    ...(comparison ? [`Total result: ${metricText(comparison.total)}`, `Total ${coverage(comparison.total)}`] : ['Savings: unavailable', 'Savings percentage: unavailable']),
    `Model differences: ${comparison?.modelDifferences.changed ? 'yes' : comparison ? 'no' : 'unavailable'}`,
    `Request/response spelling disagreements: ${analysis.models.reduce((sum, row) => sum + (row.requestResponseDisagreement ?? 0), 0)}`,
    `Telemetry coverage: ${comparison ? `input ${coverage(comparison.input)}; output ${coverage(comparison.output)}` : `input ${analysis.total.input.measuredCount}/${analysis.total.modelCalls}; output ${analysis.total.output.measuredCount}/${analysis.total.modelCalls}`}`,
  ];
  if (comparison?.noOptimizedRuns) lines.push('Optimized runs: none; no comparison is available.');
  lines.push('', 'Agent breakdown (token totals; unavailable is not zero):');
  const agents = comparison
    ? comparison.agentBreakdown.map((agent) => ({ ...agent, baselineCacheWrite: agent.metrics.cacheWrite.baseline, optimizedCacheWrite: agent.metrics.cacheWrite.optimized }))
    : analysis.agents.map((row) => ({ agent: row.key, nameSource: row.nameSource ?? 'telemetry', runtimeIds: row.runtimeIds ?? [], baselineTokens: row.total.sum, optimizedTokens: null, savings: null, baselineCalls: row.modelCalls, optimizedCalls: null, baselineCache: row.cacheRead.sum, optimizedCache: null, baselineCacheWrite: row.cacheWrite.sum, optimizedCacheWrite: null }));
  for (const agent of agents) {
    if (!comparison && analysis.side === 'executions') {
      lines.push(`- ${agent.agent}; name source: ${agent.nameSource}; runtime IDs: ${agent.runtimeIds.join(', ') || 'unavailable'}; selected tokens: ${value(agent.baselineTokens)}; calls: ${value(agent.baselineCalls)}; cache-read: ${value(agent.baselineCache)}; cache-write: ${value(agent.baselineCacheWrite)}; no savings claim`);
    } else {
      lines.push(`- ${agent.agent}; name source: ${agent.nameSource}; runtime IDs: ${agent.runtimeIds.join(', ') || 'unavailable'}; baseline: ${value(agent.baselineTokens)}; optimized: ${value(agent.optimizedTokens)}; ${comparison?.integrity.state === 'comparable' && !comparison.evidencePins ? `savings: ${value(agent.savings)}` : 'no savings claim'}; calls: ${value(agent.baselineCalls)}/${value(agent.optimizedCalls)}; cache-read: ${value(agent.baselineCache)}/${value(agent.optimizedCache)}; cache-write: ${value(agent.baselineCacheWrite)}/${value(agent.optimizedCacheWrite)}`);
    }
  }
  lines.push('', 'Context efficiency (measured metadata only):', `Mapping source: ${analysis.mappingSource ?? 'unavailable'}`);
  for (const row of analysis.agents) lines.push(`- ${row.key}; input per measured call: ${value(row.inputPerMeasuredCall)}; input per invocation: ${value(row.inputPerInvocation)}${row.invocationRatioPartial ? ' (partial)' : ''}; input share: ${pct(row.inputSharePct ?? null)}; calls: ${row.modelCalls}`);
  lines.push(`Repeated model-call groups: ${analysis.patterns.repeatedModelCallGroups ?? 'unavailable'}; repeated invocation groups: ${analysis.patterns.repeatedInvocationGroups}`);
  lines.push('', 'Workflow breakdown:');
  for (const row of analysis.workflows) lines.push(`- ${row.key}; input ${value(row.input.sum)}; output ${value(row.output.sum)}; total ${value(row.total.sum)}; model calls ${row.modelCalls}; tool calls ${value(row.toolCalls)}; invocations ${row.invocations}; failed ${row.failedCalls}; unattributed ${row.unattributedCalls}; delegations ${row.delegations}`);
  lines.push(...formatModelBreakdowns(analysis));
  if (comparison) {
    lines.push(...details(comparison), ...evidenceLines(comparison));
    lines.push('', 'Integrity checks:');
    for (const item of comparison.integrity.checks) lines.push(`- ${item.name}: ${item.status} - ${item.reason}`);
    lines.push('', 'Quality fields (display only; token reduction is not evidence of quality):');
    for (const item of comparison.quality) lines.push(`- ${item.side} ${item.executionId}: ${JSON.stringify(item.quality)}`);
  }
  lines.push('', 'Recommendations (telemetry-derived investigation targets; no automatic changes):');
  for (const recommendation of report?.recommendations ?? []) lines.push(`- #${recommendation.rank} ${recommendation.target}: ${recommendation.statement} Evidence: ${recommendation.evidence.join('; ')} Caveat: ${recommendation.caveat}`);
  return lines.join('\n');
}
export function formatComparison(comparison: ComparisonResult): string {
  const header = [`Experiment: ${comparison.experimentId}`, `Comparison mode: ${comparison.mode === 'v2' ? 'v2' : 'LEGACY / UNVERIFIED'}`, `Integrity: ${comparison.integrity.state}`];
  if (comparison.integrity.state === 'not-comparable') {
    const lines = ['Executive summary', `Baseline ID: ${comparison.baselineId}`, ...header,
      `Baseline tokens: ${value(comparison.baseline.totalTokens)}`, `Optimized tokens: ${value(comparison.optimized.totalTokens)}`,
      'Reasons:', ...comparison.integrity.reasons.map((reason) => `Reason: ${reason}`), '',
      'Workflow breakdown (measured values):'];
    const measured = (scope: string, values: ComparisonResult['workflowMetrics']): void => {
      for (const [name, metric] of Object.entries(values)) lines.push(`${scope} ${name}: baseline ${value(metric.baseline)}, optimized ${value(metric.optimized)}`);
    };
    measured('workflow', comparison.workflowMetrics);
    lines.push(`Workflow unattributed calls: ${comparison.baseline.unattributedCalls}/${comparison.optimized.unattributedCalls}; delegations: ${comparison.baseline.delegations}/${comparison.optimized.delegations} (baseline/optimized)`);
    lines.push('', 'Agent breakdown (measured values):');
    for (const row of comparison.agentBreakdown) {
      lines.push(`Agent ${row.agent}; name source: ${row.nameSource}; runtime IDs: ${row.runtimeIds.join(', ') || 'unavailable'}`);
      measured(`agent ${row.agent}`, row.metrics);
    }
    if (comparison.agentBreakdown.length === 0) lines.push('No attributed agent measurements available.');
    lines.push(...details(comparison));
    return [lines.join('\n').replace(/-?\d[\d,]*(?:\.\d+)?\s*%/g, '[percentage omitted]'), ...evidenceLines(comparison)].join('\n');
  }
  const lines = [...header, `Baseline total: ${value(comparison.baseline.totalTokens)}`, `Optimized total: ${value(comparison.optimized.totalTokens)}`,
    `Model distribution changed: ${comparison.modelDifferences.changed ? 'yes' : 'no'}`];
  const append = (scope: string, values: ComparisonResult['workflowMetrics']): void => {
    for (const [name, metric] of Object.entries(values)) lines.push(`${scope} ${name}: baseline ${value(metric.baseline)}, optimized ${value(metric.optimized)}; ${metricText(metric)}; ${coverage(metric)}`);
  };
  append('workflow', comparison.workflowMetrics);
  lines.push(`Workflow unattributed calls: ${comparison.baseline.unattributedCalls}/${comparison.optimized.unattributedCalls}; delegations: ${comparison.baseline.delegations}/${comparison.optimized.delegations} (baseline/optimized)`);
  for (const row of comparison.agentBreakdown) {
    lines.push(`Agent ${row.agent}; name source: ${row.nameSource}; runtime IDs: ${row.runtimeIds.join(', ') || 'unavailable'}`);
    append(`agent ${row.agent}`, row.metrics);
  }
  for (const row of comparison.modelBreakdown) {
    lines.push(`Model ${row.model}; originals: ${row.originalModels.join(', ') || 'unavailable'}`);
    append(`model ${row.model}`, row.metrics);
  }
  for (const share of comparison.modelDifferences.shares) lines.push(`Model share ${share.key}: calls ${pct(share.baselineCallPct)}/${pct(share.optimizedCallPct)}; tokens ${pct(share.baselineTokenPct)}/${pct(share.optimizedTokenPct)} (baseline/optimized)`);
  lines.push('Quality fields (display only; token reduction is not evidence of quality):');
  for (const item of comparison.quality) lines.push(`${item.side} ${item.executionId}: ${JSON.stringify(item.quality)}`);
  for (const reason of comparison.integrity.reasons) lines.push(`Caveat: ${reason}`);
  lines.push(...details(comparison), ...evidenceLines(comparison));
  return lines.join('\n');
}
