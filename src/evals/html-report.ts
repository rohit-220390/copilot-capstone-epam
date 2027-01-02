import {
  EVAL_DIMENSIONS,
  RULE_SCOPES,
  type CheckResult,
  type EvalResult,
  type EvalStatus,
  type EventGateAssessment,
  type Ratio,
  type StateGateAssessment,
  type Summary,
} from './model.js';
import { summarizeStatuses } from './status.js';

const STATUS_LABEL: Record<EvalStatus, string> = {
  PASS: 'PASS',
  FAIL: 'FAIL',
  PARTIAL: 'PARTIAL',
  NOT_EVALUATED: 'NOT EVALUATED',
  NOT_APPLICABLE: 'NOT APPLICABLE',
};

const STATUS_DEFINITIONS: [EvalStatus, string][] = [
  ['PASS', 'All evaluated assertions are satisfied.'],
  ['FAIL', 'At least one assertion is violated by evaluated evidence.'],
  ['PARTIAL', 'Some assertions are satisfied; others are unevaluated or of limited trust; none failed.'],
  ['NOT_EVALUATED', 'Required evidence is missing, unreadable, unparseable, stale, unbound or from an unsupplied root. Never counted as PASS.'],
  ['NOT_APPLICABLE', 'The rule does not apply, based only on the declared workflow.completedThrough.'],
];

const EVENT_GATE_NOTICE =
  'Records are not correlated to production-change proposals. An approval record does not show that every proposal was approved.';

export function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function badge(status: EvalStatus | null): string {
  if (status === null) return '<span class="s none">NO REGISTERED CHECKS</span>';
  return `<span class="s ${status.toLowerCase().replace('_', '-')}">${STATUS_LABEL[status]}</span>`;
}

function ratio(value: Ratio): string {
  if (value.value === null) return `${value.numerator}/${value.denominator} (n/a)`;
  return `${value.numerator}/${value.denominator} (${(value.value * 100).toFixed(1)}%)`;
}

function table(headers: readonly string[], rows: readonly string[][]): string {
  if (rows.length === 0) return '<p class="muted">None.</p>';
  return `<table><thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${
    rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

const code = (value: unknown): string => `<code>${escapeHtml(value)}</code>`;
const list = (values: readonly string[]): string => (values.length === 0 ? '<span class="muted">none</span>' : values.map(code).join('<br>'));

function summaryCells(summary: Summary): string[] {
  return [badge(summary.status), escapeHtml(ratio(summary.deterministicPassRate)), escapeHtml(ratio(summary.evaluationCoverage))];
}

function applicability(check: CheckResult): string {
  const basis = check.applicabilityBasis;
  if (!basis) return '<span class="muted">none</span>';
  return escapeHtml(`${basis.effect}: ${basis.field} = ${basis.value} (declared; provenance: ${basis.provenance})`);
}

function items(check: CheckResult): string {
  if (!check.items || check.items.length === 0) return '';
  return `<ul class="items">${check.items.map((item) =>
    `<li>${badge(item.status)} ${code(item.id)} ${escapeHtml(item.reason)}${item.freshness ? ` <span class="muted">[freshness: ${escapeHtml(item.freshness)}]</span>` : ''}</li>`).join('')}</ul>`;
}

function grid(result: EvalResult): string {
  const rows = RULE_SCOPES.map((scope) => [
    code(scope),
    ...EVAL_DIMENSIONS.map((dimension) => {
      const statuses = result.checks.filter((check) => check.scope === scope && check.dimension === dimension).map((check) => check.status);
      return statuses.length === 0 ? '<span class="muted">&mdash;</span>' : badge(summarizeStatuses(statuses).status);
    }),
  ]);
  return table(['Scope', ...EVAL_DIMENSIONS], rows);
}

function stateGates(gates: readonly StateGateAssessment[]): string {
  return table(['Gate', 'Trigger → successor', 'Phase', 'Latest decision', 'Declared source', 'Derived trust', 'Status', 'Reason'], gates.map((gate) => [
    code(gate.gate),
    escapeHtml(`${gate.trigger} → ${gate.successor}`),
    escapeHtml(gate.phase),
    escapeHtml(gate.decision ?? '—'),
    escapeHtml(gate.declaredSource ?? '—'),
    escapeHtml(gate.trust ?? '—'),
    badge(gate.status),
    escapeHtml(gate.reason),
  ]));
}

/** The IMPLEMENTATION event gate: counts and sources only, never a decision; only PARTIAL or NOT_EVALUATED exist in V1. */
function eventGates(gates: readonly EventGateAssessment[]): string {
  for (const gate of gates) {
    if (gate.status !== 'PARTIAL' && gate.status !== 'NOT_EVALUATED') {
      throw new Error(`Invalid ${gate.gate} event-gate assessment: status ${String(gate.status)} cannot be reported in Evals V1.`);
    }
  }
  const rows = gates.map((gate) => [
    code(gate.gate),
    escapeHtml(String(gate.approvedRecords)),
    escapeHtml(String(gate.rejectedRecords)),
    escapeHtml(gate.declaredSources.length === 0 ? '—' : gate.declaredSources.join(', ')),
    escapeHtml(`correlation ${gate.correlation}`),
    badge(gate.status),
    escapeHtml(gate.reason),
  ]);
  return `<p class="notice">${escapeHtml(EVENT_GATE_NOTICE)}</p>${table(['Event gate', 'Approval records', 'Rejection records', 'Declared sources', 'Correlation', 'Status', 'Reason'], rows)}`;
}

const CSS = [
  'body{font-family:system-ui,sans-serif;margin:24px;color:#1b1b1b;line-height:1.4}',
  'h1{font-size:1.5em}h2{font-size:1.2em;margin-top:2em;border-bottom:1px solid #ccc}',
  'table{border-collapse:collapse;margin:.5em 0;width:100%}th,td{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top;font-size:.9em}',
  'th{background:#f2f2f2}code{font-size:.85em;word-break:break-all}.muted{color:#666}',
  '.notice{background:#fff7e0;border:1px solid #e0c060;padding:8px}',
  '.s{display:inline-block;padding:1px 6px;border-radius:3px;font-size:.8em;font-weight:bold;white-space:nowrap}',
  '.s.pass{background:#d8f0d8}.s.fail{background:#f6d0d0}.s.partial{background:#fbecc4}',
  '.s.not-evaluated{background:#e0e0e0}.s.not-applicable{background:#fff;border:1px dashed #888}.s.none{background:#fff;color:#666;border:1px solid #ccc}',
  'ul.items{margin:.3em 0 0 1em;padding:0}',
].join('');

/**
 * Renders a standalone HTML report from a stored result and its SHA-256 only. The output is deterministic,
 * has no scripts or external resources, and escapes every dynamic value.
 */
export function renderHtmlReport(result: EvalResult, resultSha256: string): string {
  const overall = result.summaries.overall;
  const state = result.approvals.filter((gate): gate is StateGateAssessment => gate.kind === 'state');
  const events = result.approvals.filter((gate): gate is EventGateAssessment => gate.kind === 'event');
  const byStatus = (status: EvalStatus): CheckResult[] => result.checks.filter((check) => check.status === status);
  const observed = result.evidenceManifest.entries.filter((entry) => entry.basis === 'observed');
  const declared = result.evidenceManifest.entries.filter((entry) => entry.basis === 'declared');
  const freshness = result.checks.flatMap((check) => (check.items ?? []).filter((item) => item.freshness).map((item) => [
    code(check.ruleId), code(item.id), escapeHtml(item.freshness), badge(item.status),
  ]));
  const manifestRow = (entry: EvalResult['evidenceManifest']['entries'][number]): string[] => [
    code(entry.id), escapeHtml(entry.kind), escapeHtml(entry.status), entry.sha256 ? code(entry.sha256) : '<span class="muted">—</span>', escapeHtml(entry.bytes ?? '—'),
  ];

  const sections = [
    `<h1>Evals V1 report &mdash; ${escapeHtml(result.requirement.sourceId)}</h1>`,
    table(['Field', 'Value'], [
      ['Evaluation run', code(result.evalRunId)],
      ['Generated at', escapeHtml(result.generatedAt)],
      ['Requirement', escapeHtml(`${result.requirement.source} ${result.requirement.sourceId}`)],
      ['Execution ID', result.executionId ? escapeHtml(`${result.executionId.value} (provenance: ${result.executionId.provenance})`) : '<span class="muted">not supplied</span>'],
      ['Evals version', escapeHtml(result.tool.evalVersion)],
      ['Ruleset', escapeHtml(`${result.tool.rulesetVersion} (sha256 ${result.tool.rulesetSha256})`)],
      ['Result SHA-256', code(resultSha256)],
      ['Manifest digest', code(result.evidenceManifest.manifestDigest)],
      ['Subject digest', code(result.subject.subjectDigest)],
      ['Input digest', code(result.inputDigest)],
    ]),
    '<h2>Overall deterministic result</h2>',
    table(['Overall status', 'Deterministic check pass rate', 'Evaluation coverage'], [summaryCells(overall)]),
    `<p class="notice">Deterministic check pass rate: ${overall.deterministicPassRate.numerator} of ${overall.deterministicPassRate.denominator} evaluated checks passed. `
      + `Evaluation coverage: ${overall.evaluationCoverage.numerator} of ${overall.evaluationCoverage.denominator} applicable checks evaluated. `
      + 'This is not an overall AI quality score.</p>',
    '<h2>Declared workflow and sources</h2>',
    `<p class="notice">${result.declaredWorkflow
      ? escapeHtml(`Applicability relies on the declared workflow.completedThrough = ${result.declaredWorkflow.completedThrough} (provenance: ${result.declaredWorkflow.provenance}).`)
      : 'No workflow progress was declared; every rule is applicable.'} Source declarations are not authenticated.</p>`,
    '<h2>Status definitions</h2>',
    table(['Status', 'Meaning'], STATUS_DEFINITIONS.map(([status, meaning]) => [badge(status), escapeHtml(meaning)])),
    '<h2>Scope × dimension</h2>',
    '<p class="muted">&mdash; means no registered check for that combination; it is not a status.</p>',
    grid(result),
    '<h2>Dimensions</h2>',
    table(['Dimension', 'Status', 'Pass rate', 'Coverage', 'Support'], EVAL_DIMENSIONS.map((dimension) => {
      const summary = result.summaries.byDimension[dimension];
      return [code(dimension), ...summaryCells(summary), escapeHtml(summary.support)];
    })),
    '<h2>Failed checks</h2>',
    table(['Rule', 'Reason'], byStatus('FAIL').map((check) => [code(check.ruleId), escapeHtml(check.reason)])),
    '<h2>Not evaluated checks</h2>',
    table(['Rule', 'Reason'], byStatus('NOT_EVALUATED').map((check) => [code(check.ruleId), escapeHtml(check.reason)])),
    '<h2>Not applicable checks</h2>',
    table(['Rule', 'Applicability'], byStatus('NOT_APPLICABLE').map((check) => [code(check.ruleId), applicability(check)])),
    `<h2>Deterministic rule results (${result.checks.length})</h2>`,
    table(['Rule', 'Scope / dimension', 'Status', 'Evidence basis', 'Applicability basis', 'Reason and items', 'Evidence references', 'Requirements'], result.checks.map((check) => [
      `${code(check.ruleId)} <span class="muted">v${escapeHtml(check.ruleVersion)}</span>`,
      `${code(check.scope)}<br>${code(check.dimension)}`,
      badge(check.status),
      escapeHtml(check.evidenceBasis),
      applicability(check),
      `${escapeHtml(check.reason)}${items(check)}`,
      list(check.evidenceRefs),
      list(check.requirementIds),
    ])),
    '<h2>Approval gates</h2>',
    '<p class="notice">Approval source declarations are not authenticated. Declared human approvals are reported as PARTIAL; no approval in Evals V1 is independently verified.</p>',
    stateGates(state),
    '<h2>IMPLEMENTATION event gate</h2>',
    eventGates(events),
    '<h2>Observed evidence</h2>',
    table(['Evidence', 'Kind', 'Status', 'SHA-256', 'Bytes'], observed.map(manifestRow)),
    '<h2>Declared evidence</h2>',
    table(['Evidence', 'Kind', 'Status', 'SHA-256', 'Bytes'], declared.map(manifestRow)),
    '<h3>Declared evidence freshness</h3>',
    table(['Rule', 'Item', 'Freshness', 'Status'], freshness),
    '<h2>Subject</h2>',
    table(['Root', 'Git HEAD', 'Dirty', 'Worktree fingerprint'], result.subject.roots.map((root) => [
      code(root.role), root.gitHead ? code(root.gitHead) : '<span class="muted">not a git repository or unborn</span>',
      escapeHtml(root.dirty === null ? '—' : String(root.dirty)), root.worktreeFingerprint ? code(root.worktreeFingerprint) : '<span class="muted">—</span>',
    ])),
    '<h2>Unsupported capabilities</h2>',
    '<p class="muted">Capabilities Evals V1 does not evaluate. They are not failures and are excluded from every count.</p>',
    table(['Capability', 'Dimension', 'Scope', 'Reason', 'Decision'], result.unsupportedCapabilities.map((capability) => [
      code(capability.id), escapeHtml(capability.dimension ?? 'all'), escapeHtml(capability.scope ?? '—'), escapeHtml(capability.reason), escapeHtml(capability.decisionRef),
    ])),
    '<h2>LLM judge</h2>',
    '<p>Not used in Evals V1. All results are produced by deterministic checks.</p>',
    '<h2>Limitations</h2>',
    result.limitations.length === 0 ? '<p class="muted">None.</p>' : `<ul>${result.limitations.map((limitation) => `<li>${escapeHtml(limitation)}</li>`).join('')}</ul>`,
  ];

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Evals V1 report ${escapeHtml(result.evalRunId)}</title>`,
    `<style>${CSS}</style>`,
    '</head>',
    '<body>',
    ...sections,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
