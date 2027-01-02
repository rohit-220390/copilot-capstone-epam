import type { BaselineReport, TokenTotal } from './baseline-report.js';
import type { IngestSummary } from './ingest.js';

const UNAVAILABLE = 'unavailable';

export function formatTotal(total: TokenTotal): string {
  if (total.sum === null) return UNAVAILABLE;
  return total.complete ? `${total.sum}` : `${total.sum} (partial: ${total.unavailableCount} value(s) unavailable)`;
}

function formatPct(value: number | null): string {
  return value === null ? UNAVAILABLE : `${value}%`;
}

function formatMoney(amount: number | null, currency: string): string {
  return amount === null ? UNAVAILABLE : `${amount.toFixed(6)} ${currency}`;
}

export function formatIngestSummary(summary: IngestSummary): string {
  const lines = [
    `Ingested ${summary.sourceName}`,
    `  records read:              ${summary.linesRead}`,
    `  span records accepted:     ${summary.spansParsed}`,
    `  metric records skipped:    ${summary.skippedSignalLines.metric}`,
    `  log records skipped:       ${summary.skippedSignalLines.log}`,
    `  invalid records:           ${summary.invalidLines.length}`,
    ...(summary.selection.scoped ? [
      `  excluded by trace:         ${summary.selection.excludedTrace}`,
      `  excluded by window:        ${summary.selection.excludedWindow}`,
      `  missing start timestamp:   ${summary.selection.missingStart}`,
      `  duplicate input spans:     ${summary.selection.duplicateSpans}`,
      `  attribution-only spans:    ${summary.selection.contextOnly}`,
      `  missing ancestors:         ${summary.selection.missingAncestors}`,
    ] : ['  Warning: unscoped ingestion labels all spans; execution isolation is not established.']),
    `  new records appended:      ${summary.appended}`,
    `  duplicates skipped:        ${summary.duplicates}`,
    `  invoke_agent spans:        ${summary.agentSpans}`,
    `  model-call (chat) spans:   ${summary.modelCallSpans}`,
    `  with input+output tokens:  ${summary.modelCallsWithInputAndOutputTokens}`,
    `  attributes dropped (not allow-listed): ${summary.droppedAttributeCount}`,
    `  attributes observed: ${summary.attributesObserved.join(', ') || 'none'}`,
    `  attributes missing:  ${summary.attributesMissing.join(', ') || 'none'}`,
  ];
  for (const invalid of summary.invalidLines.slice(0, 10)) {
    lines.push(`  line ${invalid.lineNumber}: ${invalid.error}`);
  }
  return lines.join('\n');
}

export function formatReport(report: BaselineReport): string {
  const lines: string[] = [
    'Tokenomics baseline report',
    `  generated: ${report.generatedAt}`,
    `  filter:    ${JSON.stringify(report.filter)}`,
    '',
    'Observations',
    `  executions (with GenAI spans): ${report.executions.observed} (+${report.executions.telemetryOnly} without agent/model/tool spans)`,
    `  agent executions:         ${report.agentExecutions.observed} (named ${report.agentExecutions.named}, unnamed ${report.agentExecutions.unnamed}, with display name ${report.agentExecutions.withDisplayName})`,
    `  model calls:              ${report.modelCalls.observed}`,
    `  executions w/o token data:        ${report.executions.withUnavailableTokenData}`,
    `  executions w/o agent attribution: ${report.executions.withUnavailableAgentAttribution}`,
    '',
    'Actual token usage (model-call spans, measured values only)',
    `  input:              ${formatTotal(report.tokens.inputTokens)}`,
    `  output:             ${formatTotal(report.tokens.outputTokens)}`,
    `  total (in+out):     ${formatTotal(report.tokens.totalTokens)}`,
    '  subsets (already included above, never added):',
    `    cache read:       ${formatTotal(report.tokens.cacheReadInputTokens)}`,
    `    cache write:      ${formatTotal(report.tokens.cacheWriteInputTokens)}`,
    `    cache creation:   ${formatTotal(report.tokens.cacheCreationInputTokens)}`,
    `    reasoning output: ${formatTotal(report.tokens.reasoningOutputTokens)}`,
    '',
    'Coverage',
    `  token coverage:             ${formatPct(report.coverage.tokenCoveragePct)}`,
    `  agent attribution coverage: ${formatPct(report.coverage.agentAttributionCoveragePct)}`,
    `  attributes observed: ${report.coverage.attributesObserved.join(', ') || 'none'}`,
    `  attributes missing:  ${report.coverage.attributesMissing.join(', ') || 'none'}`,
  ];

  if (report.modelDistribution.length > 0) {
    lines.push('', 'Models');
    for (const row of report.modelDistribution) {
      lines.push(
        `  ${row.provider ?? '(unknown provider)'} / ${row.model ?? '(unknown model)'}: ${row.modelCalls} call(s), input ${formatTotal(row.inputTokens)}, output ${formatTotal(row.outputTokens)}`,
      );
    }
  }

  if (report.agents.length > 0) {
    lines.push('', 'Agents (attributed via trace evidence)');
    for (const row of report.agents) {
      const name = row.displayName ? `${row.displayName} (${row.agentName}; name from ${row.displayNameSource})` : `${row.agentName} (display name unavailable)`;
      lines.push(
        `  ${name}${row.agentType ? ` [${row.agentType}]` : ''}: ${row.invocations} invocation(s), ${row.modelCalls} model call(s)`,
        `    model calls  — input ${formatTotal(row.inputTokens)}, output ${formatTotal(row.outputTokens)}, reasoning ${formatTotal(row.reasoningOutputTokens)}`,
        `    runtime aggregate (not added) — input ${formatTotal(row.runtimeAggregate.inputTokens)}, output ${formatTotal(row.runtimeAggregate.outputTokens)}`,
        `    reconciliation: ${row.reconciliation.match} match, ${row.reconciliation.mismatch} mismatch, ${row.reconciliation['not-comparable']} not comparable`,
      );
    }
  }
  if (report.modelCalls.unattributed > 0) {
    lines.push(`  unattributed model calls: ${report.modelCalls.unattributed} ${JSON.stringify(report.unattributedReasons)}`);
  }

  lines.push('', 'Cost');
  if (report.cost.status === 'not-configured') {
    lines.push(`  ${UNAVAILABLE}: no pricing config supplied (--pricing <file>)`);
  } else {
    lines.push(
      `  source: ${report.cost.pricingSource} (effective ${report.cost.effectiveDate})`,
      `  calculated: ${formatMoney(report.cost.calculatedTotal, report.cost.currency)} over ${report.cost.calculatedCount} call(s)${report.cost.complete ? '' : ` — partial, ${report.cost.unavailableCount} call(s) unavailable ${JSON.stringify(report.cost.unavailableReasons)}`}`,
    );
  }

  lines.push('', 'Notes', ...report.notes.map((n) => `  - ${n}`));
  return lines.join('\n');
}
