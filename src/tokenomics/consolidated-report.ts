import { lstatSync } from 'node:fs';
import { ExecutionStore, isSnapshotName, writeReportFile } from './execution-store.js';
import { evidenceString, evaluateEvidence, type EvidenceEvaluation } from './evaluation.js';
import { parseTimestamp, TimestampError } from './timestamp.js';
import { analyze, type AnalysisOptions, type AnalysisResult } from './optimization/analysis.js';
import { object, recordPath } from './optimization/json-store.js';
import { formatModelBreakdowns } from './optimization/report-formatter.js';
import { loadRunManifest } from './optimization/run-manifest.js';

interface Pause { startedAt: string; endedAt: string; provenance: string }
interface Duration {
  startedAt: string;
  endedAt: string;
  elapsedMs: number;
  pauses: Pause[] | null;
  suppliedPauseMs: number | null;
  pauseAdjustedMs: number | null;
  source?: 'explicit' | 'manifest';
  pauseUnavailableReason?: string | null;
}
export interface ConsolidatedReport {
  kind: 'tokenomics-v1';
  generatedAt: string;
  executionId: string;
  analysis: AnalysisResult;
  duration: Duration | null;
  durationUnavailableReason?: string | null;
  evaluation: EvidenceEvaluation;
  comparison: null;
  limitations: string[];
}
export interface ConsolidatedOptions {
  dataDir: string;
  reportsDir: string;
  reportName: string;
  executionId: string;
  evidence?: unknown;
  startedAt?: string;
  endedAt?: string;
  pauses?: unknown;
  now?: Date;
  mapping?: AnalysisOptions['mapping'];
  normalization?: AnalysisOptions['normalization'];
}

type DurationResult = { duration: Duration | null; durationUnavailableReason: string | null };
interface Instant { milliseconds: number; fractionalMillisecond: number }
function instant(value: unknown, label: string): Instant {
  const milliseconds = parseTimestamp(value, label);
  const fraction = typeof value === 'string' ? /\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1] : undefined;
  return { milliseconds, fractionalMillisecond: fraction && fraction.length > 3 ? Number(`0.${fraction.slice(3)}`) : 0 };
}
function compareInstants(left: Instant, right: Instant): number {
  return left.milliseconds - right.milliseconds || left.fractionalMillisecond - right.fractionalMillisecond;
}
function elapsedMilliseconds(start: Instant, end: Instant): number {
  return end.milliseconds - start.milliseconds + end.fractionalMillisecond - start.fractionalMillisecond;
}
function duration(options: ConsolidatedOptions): DurationResult {
  let { startedAt, endedAt } = options;
  let source: 'explicit' | 'manifest' = 'explicit';
  if (startedAt === undefined && endedAt === undefined) {
    if (!isSnapshotName(options.executionId)) return { duration: null, durationUnavailableReason: 'No explicit timestamps were supplied and the execution ID cannot identify a run manifest.' };
    const path = recordPath(options.dataDir, 'manifests', options.executionId);
    try { lstatSync(path); } catch (error: unknown) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return { duration: null, durationUnavailableReason: 'No execution timestamps or matching run manifest were supplied.' };
      throw error;
    }
    try {
      const manifest = loadRunManifest(options.dataDir, options.executionId);
      if (!manifest.reproducibility) return { duration: null, durationUnavailableReason: 'The matching run manifest has no execution timestamps.' };
      ({ startedAt, endedAt } = manifest.reproducibility);
      source = 'manifest';
    } catch (error: unknown) {
      if (error instanceof TimestampError) return { duration: null, durationUnavailableReason: `Run manifest timestamps are invalid: ${error.message}` };
      throw error;
    }
  }
  if (startedAt === undefined || endedAt === undefined) return { duration: null, durationUnavailableReason: 'Both execution start and end timestamps are required; timestamp sources are not mixed.' };
  let start: Instant; let end: Instant;
  try {
    start = instant(startedAt, 'startedAt');
    end = instant(endedAt, 'endedAt');
  } catch (error: unknown) {
    if (error instanceof TimestampError) return { duration: null, durationUnavailableReason: error.message };
    throw error;
  }
  if (compareInstants(end, start) < 0) return { duration: null, durationUnavailableReason: 'Execution end precedes start.' };
  const result: Duration = { startedAt, endedAt, elapsedMs: elapsedMilliseconds(start, end), pauses: null, suppliedPauseMs: null, pauseAdjustedMs: null, source, pauseUnavailableReason: null };
  if (options.pauses === undefined) return { duration: { ...result, pauseUnavailableReason: 'No pause intervals were supplied.' }, durationUnavailableReason: null };
  if (!Array.isArray(options.pauses)) return { duration: { ...result, pauseUnavailableReason: 'Pause intervals must be an array.' }, durationUnavailableReason: null };
  const intervals: { pause: Pause; from: Instant; to: Instant }[] = [];
  for (const value of options.pauses) {
    const item = object(value, 'pause', ['provenance'], ['startedAt', 'endedAt']);
    const provenance = evidenceString(item.provenance, 'pause.provenance');
    let from: Instant; let to: Instant;
    try {
      from = instant(item.startedAt, 'pause.startedAt');
      to = instant(item.endedAt, 'pause.endedAt');
    } catch (error: unknown) {
      if (error instanceof TimestampError) return { duration: { ...result, pauseUnavailableReason: error.message }, durationUnavailableReason: null };
      throw error;
    }
    if (compareInstants(from, start) < 0 || compareInstants(to, end) > 0 || compareInstants(to, from) <= 0) return { duration: { ...result, pauseUnavailableReason: 'Pause intervals must be positive and within the execution window.' }, durationUnavailableReason: null };
    const pauseStart = evidenceString(item.startedAt, 'pause.startedAt');
    const pauseEnd = evidenceString(item.endedAt, 'pause.endedAt');
    intervals.push({ pause: { startedAt: pauseStart, endedAt: pauseEnd, provenance }, from, to });
  }
  intervals.sort((a, b) => compareInstants(a.from, b.from));
  let pauseMs = 0;
  let adjustedMs = 0;
  let lastEnd = start;
  for (const interval of intervals) {
    if (compareInstants(interval.from, lastEnd) < 0) return { duration: { ...result, pauseUnavailableReason: 'Pause intervals must not overlap.' }, durationUnavailableReason: null };
    adjustedMs += elapsedMilliseconds(lastEnd, interval.from);
    pauseMs += elapsedMilliseconds(interval.from, interval.to);
    lastEnd = interval.to;
  }
  adjustedMs += elapsedMilliseconds(lastEnd, end);
  return { duration: { ...result, pauses: intervals.map((item) => item.pause), suppliedPauseMs: pauseMs, pauseAdjustedMs: adjustedMs }, durationUnavailableReason: null };
}

export function createConsolidatedReport(options: ConsolidatedOptions): { path: string; report: ConsolidatedReport } {
  const stored = new ExecutionStore(options.dataDir).readAll();
  if (stored.corruptLines || stored.outdatedSchemaLines) throw new Error('Cannot report from a store containing corrupt or outdated records.');
  const analysis = analyze({ dataDir: options.dataDir, executionIds: [options.executionId], mapping: options.mapping, normalization: options.normalization });
  if (!analysis.recordCount || analysis.executionIds.length !== 1 || analysis.executionIds[0] !== options.executionId) {
    throw new Error('No telemetry records were found for the requested execution.');
  }
  const evaluation = evaluateEvidence(options.evidence === undefined ? { executionId: options.executionId } : options.evidence);
  if (evaluation.executionId !== options.executionId) throw new Error('Evidence execution ID does not match the selected execution.');
  const report: ConsolidatedReport = {
    kind: 'tokenomics-v1',
    generatedAt: (options.now ?? new Date()).toISOString(),
    executionId: options.executionId,
    analysis,
    ...duration(options),
    evaluation,
    comparison: null,
    limitations: [
      'No comparison was performed; no optimization savings can be claimed.',
      'Execution labels alone do not prove telemetry isolation; verify the original trace and time selection separately.',
      'Evidence outcomes are supplied assertions, not independently verified; absent evidence is unavailable.',
      'Evidence item counts do not establish completeness of the requirements or acceptance-criteria universe.',
      'Pause-adjusted time subtracts only supplied intervals and is not active-work time.',
      'Telemetry status unset does not independently prove a successful call.',
    ],
  };
  const path = writeReportFile(options.reportsDir, options.reportName, report);
  return { path, report };
}

export function formatConsolidatedReport(report: ConsolidatedReport): string {
  const analysis = report.analysis;
  const metric = (item: AnalysisResult['total']['input']): string =>
    `${item.sum === null ? 'unavailable' : item.sum} (${item.measuredCount} measured, ${item.unavailableCount} unavailable)`;
  const lines = [
    'Tokenomics v1 consolidated report (stored, unverified)',
    `Execution: ${report.executionId}`,
    `Model calls: ${analysis.total.modelCalls}; tool calls: ${analysis.total.toolCalls ?? 'unavailable'}; unattributed calls: ${analysis.unattributedCalls}`,
    `Input: ${metric(analysis.total.input)}; output: ${metric(analysis.total.output)}; total: ${metric(analysis.total.total)}`,
    `Cache read: ${metric(analysis.total.cacheRead)}; cache write: ${metric(analysis.total.cacheWrite)}; reasoning: ${metric(analysis.total.reasoning)}`,
    '', 'Agent breakdown:',
    ...analysis.agents.map((row) => `- ${row.key}; source ${row.nameSource}; calls ${row.modelCalls}; tool calls ${row.toolCalls ?? 'unavailable'}; input ${metric(row.input)}; output ${metric(row.output)}`),
    ...formatModelBreakdowns(analysis),
    '', `Elapsed duration (ms): ${report.duration?.elapsedMs ?? 'unavailable'}`,
    `Supplied pauses (ms): ${report.duration?.suppliedPauseMs ?? 'unavailable'}; pause-adjusted duration (ms): ${report.duration?.pauseAdjustedMs ?? 'unavailable'}`,
    ...(report.duration ? [
      `Duration source: ${report.duration.source ?? 'unavailable (legacy report)'}`,
      ...(report.duration.pauseUnavailableReason ? [`Pause duration unavailable: ${report.duration.pauseUnavailableReason}`] : []),
    ] : [`Duration unavailable: ${report.durationUnavailableReason ?? 'No duration information was recorded.'}`]),
    'Pause-adjusted elapsed duration is not active working time.',
    '', 'Evaluation (explicit evidence):',
  ];
  const summary = report.evaluation.summary;
  lines.push(summary
    ? `Overall: ${summary.outcome}; unavailable evidence: ${summary.hasUnavailableEvidence}; expected evidence coverage: ${summary.coverage}; ${summary.reason}`
    : 'Overall: unavailable (legacy report has no evaluation summary).');
  for (const [category, group] of Object.entries(report.evaluation.categories)) {
    const count = (outcome: string): number => group.items.filter((item) => item.outcome === outcome).length;
    lines.push(`- ${category}: ${group.outcome ?? group.status}; evidence: ${group.evidenceStatus ?? group.status}; reported outcomes: pass ${count('pass')}, fail ${count('fail')}, unavailable ${count('unavailable')}${group.reason ? `; ${group.reason}` : ''}`);
    for (const item of group.items) lines.push(`  ${JSON.stringify(item)}`);
  }
  lines.push('', 'Limitations:', ...report.limitations.map((item) => `- ${item}`));
  return lines.join('\n');
}
