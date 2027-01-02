import { escapeHtml, renderHtmlReport } from '../../../src/evals/html-report.js';
import { parseStoredResult, serializeResult } from '../../../src/evals/integrity.js';
import type { EvalResult, EvalStatus, EventGateAssessment } from '../../../src/evals/model.js';
import { RULES, UNSUPPORTED_CAPABILITIES } from '../../../src/evals/ruleset.js';
import { sha256Hex } from '../../../src/evals/util/canonical.js';
import { SOURCE_ID, cleanupWorkspaces, workspace } from './store-fixtures.js';

afterEach(cleanupWorkspaces);

const SHA = 'a'.repeat(64);
const NOTICE = 'Records are not correlated to production-change proposals. An approval record does not show that every proposal was approved.';

function approval(id: string, gate: string, decision: string, source = 'human-recorded'): Record<string, unknown> {
  return { id, gate, decision, source, recordedAt: '2027-01-01T09:00:00Z', provenance: 'synthetic record' };
}

/** A real result with declared workflow, verification, approvals and IMPLEMENTATION records. */
function richResult(): { result: EvalResult; base: string } {
  const space = workspace();
  const evidence = space.write('inputs/evidence.json', JSON.stringify({
    schemaVersion: 1,
    requirement: { source: 'jira', sourceId: SOURCE_ID },
    workflow: { completedThrough: 'VERIFY', provenance: 'synthetic declaration' },
    verification: [{
      id: 'unit', kind: 'unit-tests', root: 'orchestrator', command: 'npm test', outcome: 'pass', exitCode: 0, passed: 1, failed: 0,
      recordedAt: '2027-01-01T10:00:00Z', provenance: 'synthetic VERIFY summary',
    }],
    approvals: [
      approval('p', 'PR', 'approved'),
      approval('i1', 'IMPLEMENTATION', 'approved'),
      approval('i2', 'IMPLEMENTATION', 'rejected', 'self-declared'),
    ],
  }));
  return { result: space.run(undefined, { evidenceFile: evidence }), base: space.base };
}

const clone = (result: EvalResult): EvalResult => JSON.parse(JSON.stringify(result)) as EvalResult;

function section(html: string, heading: string): string {
  const start = html.indexOf(`<h2>${heading}</h2>`);
  const end = html.indexOf('<h2>', start + 1);
  return html.slice(start, end === -1 ? undefined : end);
}

describe('standalone and safe output', () => {
  it('is one self-contained document with inline CSS, a restrictive CSP and no scripts or external resources', () => {
    const html = renderHtmlReport(richResult().result, SHA);
    expect(html.startsWith('<!DOCTYPE html>\n<html lang="en">')).toBe(true);
    expect(html.match(/<html/g)).toHaveLength(1);
    expect(html).toContain('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">');
    for (const forbidden of [/<script/i, /<link/i, /<img/i, /<iframe/i, /<a\s/i, /\s(src|href)\s*=/i, /@import/i, /url\(/i, /file:/i]) {
      expect(html).not.toMatch(forbidden);
    }
  });

  it('never renders absolute paths', () => {
    const { result, base } = richResult();
    const html = renderHtmlReport(result, SHA);
    expect(html).not.toContain(base);
    expect(html).not.toContain(base.replaceAll('\\', '/'));
  });

  it('escapes every dynamic value, preventing HTML injection', () => {
    const result = clone(richResult().result);
    result.requirement.sourceId = '<b>ID</b>';
    result.checks[0].reason = '<script>alert("x")</script>';
    result.checks[0].items = [{ id: '"><img src=x onerror=alert(1)>', status: 'FAIL', reason: "it's </td><td>" }];
    result.checks[0].evidenceRefs = ['orchestrator:<svg onload=alert(1)>.md'];
    result.limitations.push('</li><script>bad()</script>');
    result.evidenceManifest.entries[0].id = 'orchestrator:<iframe>';
    const html = renderHtmlReport(result, SHA);
    expect(html).not.toMatch(/<script|<img|<svg|<iframe|<b>ID/i);
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(html).toContain('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('it&#39;s &lt;/td&gt;&lt;td&gt;');
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });
});

describe('deterministic output', () => {
  it('is byte-identical for identical results, including a result read back from storage', () => {
    const { result } = richResult();
    const text = serializeResult(result);
    const sha = sha256Hex(text);
    expect(renderHtmlReport(result, sha)).toBe(renderHtmlReport(result, sha));
    expect(renderHtmlReport(parseStoredResult(text, 'r'), sha)).toBe(renderHtmlReport(result, sha));
  });
});

describe('content', () => {
  it('shows identity, overall metrics and the not-a-quality-score notice', () => {
    const { result } = richResult();
    const html = renderHtmlReport(result, SHA);
    for (const value of [result.evalRunId, result.generatedAt, SOURCE_ID, result.tool.rulesetVersion, result.tool.rulesetSha256, SHA]) {
      expect(html).toContain(value);
    }
    expect(html).toContain('Deterministic check pass rate');
    expect(html).toContain('Evaluation coverage');
    expect(html).toContain('This is not an overall AI quality score.');
    expect(html).toContain('Applicability relies on the declared workflow.completedThrough = VERIFY (provenance: synthetic declaration).');
  });

  it('renders all 30 rule results and every dimension with its support level', () => {
    const html = renderHtmlReport(richResult().result, SHA);
    const rules = section(html, 'Deterministic rule results (30)');
    for (const rule of RULES) expect(rules).toContain(`<code>${rule.id}</code>`);
    expect(section(html, 'Dimensions')).toContain('unsupported');
    expect(section(html, 'Dimensions')).toContain('NO REGISTERED CHECKS');
  });

  it('renders all five statuses distinctly and keeps NOT_EVALUATED separate from NOT_APPLICABLE', () => {
    const result = clone(richResult().result);
    const statuses: EvalStatus[] = ['PASS', 'FAIL', 'PARTIAL', 'NOT_EVALUATED', 'NOT_APPLICABLE'];
    statuses.forEach((status, index) => { result.checks[index].status = status; delete result.checks[index].items; });
    const html = renderHtmlReport(result, SHA);
    for (const [status, css] of [['PASS', 'pass'], ['FAIL', 'fail'], ['PARTIAL', 'partial'], ['NOT EVALUATED', 'not-evaluated'], ['NOT APPLICABLE', 'not-applicable']]) {
      expect(html).toContain(`<span class="s ${css}">${status}</span>`);
    }
    expect(section(html, 'Status definitions')).toContain('Never counted as PASS.');
    expect(section(html, 'Status definitions')).toContain('based only on the declared workflow.completedThrough');
    expect(section(html, 'Not applicable checks')).toContain(result.checks[4].ruleId);
    expect(section(html, 'Not evaluated checks')).toContain(result.checks[3].ruleId);
  });

  it('presents state gates with declared source, derived trust and the non-authentication notice', () => {
    const html = renderHtmlReport(richResult().result, SHA);
    const gates = section(html, 'Approval gates');
    expect(gates).toContain('Approval source declarations are not authenticated.');
    expect(gates).toContain('<code>PR</code>');
    expect(gates).toContain('declared-human');
    expect(gates).toContain('decision-due');
    expect(gates).not.toContain('independently-verified-human');
  });

  it('presents the IMPLEMENTATION event gate as counts and sources only, with the non-correlation notice', () => {
    const html = renderHtmlReport(richResult().result, SHA);
    const event = section(html, 'IMPLEMENTATION event gate');
    expect(event).toContain(NOTICE);
    expect(event).toContain('<td>1</td><td>1</td><td>human-recorded, self-declared</td><td>correlation unavailable</td><td><span class="s partial">PARTIAL</span>');
    expect(event).not.toMatch(/Latest decision|>PASS<|>FAIL<|NOT APPLICABLE|compliant/);
  });

  it('refuses to render an IMPLEMENTATION status other than PARTIAL or NOT_EVALUATED', () => {
    for (const status of ['PASS', 'FAIL', 'NOT_APPLICABLE']) {
      const result = clone(richResult().result);
      const event = result.approvals.find((gate) => gate.kind === 'event') as EventGateAssessment;
      (event as { status: string }).status = status;
      expect(() => renderHtmlReport(result, SHA)).toThrow(`status ${status} cannot be reported in Evals V1`);
    }
  });

  it('renders declared evidence freshness, unsupported capabilities, limitations and the LLM statement', () => {
    const html = renderHtmlReport(richResult().result, SHA);
    expect(section(html, 'Declared evidence')).toContain('unbound');
    const capabilities = section(html, 'Unsupported capabilities');
    for (const capability of UNSUPPORTED_CAPABILITIES) expect(capabilities).toContain(capability.id);
    expect(capabilities).toContain('They are not failures and are excluded from every count.');
    expect(section(html, 'Limitations')).toContain('Deterministic checks only; no LLM judge is used in Evals V1.');
    expect(section(html, 'LLM judge')).toContain('Not used in Evals V1.');
  });
});
