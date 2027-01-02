import { rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  IntegrityError,
  compareWithCurrent,
  matchesCurrentRuleset,
  parseStoredResult,
  resultIntegrityProblems,
  serializeResult,
} from '../../../src/evals/integrity.js';
import type { EvalResult } from '../../../src/evals/model.js';
import { T1, T2, cleanupWorkspaces, workspace } from './store-fixtures.js';

afterEach(cleanupWorkspaces);

const clone = (result: EvalResult): EvalResult => JSON.parse(JSON.stringify(result)) as EvalResult;

describe('serialization and strict parsing', () => {
  it('serializes canonically and round-trips', () => {
    const result = workspace().run();
    const text = serializeResult(result);
    expect(text.endsWith('}\n')).toBe(true);
    expect(text.indexOf('"approvals"')).toBeLessThan(text.indexOf('"checks"'));
    expect(serializeResult(parseStoredResult(text, 'r'))).toBe(text);
  });

  it.each<[string, (text: string) => string, string]>([
    ['invalid JSON', (text) => text.slice(0, 20), 'Invalid JSON'],
    ['a duplicate key', (text) => text.replace('"schemaVersion": 1', '"schemaVersion": 1,\n  "schemaVersion": 1'), 'Duplicate JSON key'],
    ['an unknown field', (text) => text.replace('"schemaVersion": 1', '"schemaVersion": 1,\n  "score": 1'), 'unexpected field score'],
    ['a missing field', (text) => text.replace(/\s*"limitations": \[[^\]]*\],?/, ''), 'missing field limitations'],
    ['an unsupported schema version', (text) => text.replace('"schemaVersion": 1', '"schemaVersion": 2'), 'unsupported schemaVersion'],
    ['an invalid check status', (text) => text.replace(/("ruleId": "ARC-001",\s*"ruleVersion": 1,\s*"scope": "architecture",\s*"status": )"[A-Z_]+"/, '$1"GOOD"'), 'invalid checks'],
    ['an invalid approval status', (text) => text.replace(/"status": "NOT_EVALUATED"(,\s*"successor": "ARCHITECTURE")/, '"status": "APPROVED"$1'), 'invalid approvals'],
  ])('rejects %s as an integrity error', (_name, corrupt, message) => {
    const text = serializeResult(workspace().run());
    expect(corrupt(text)).not.toBe(text);
    expect(() => parseStoredResult(corrupt(text), 'r')).toThrow(IntegrityError);
    expect(() => parseStoredResult(corrupt(text), 'r')).toThrow(message);
  });
});

describe('resultIntegrityProblems', () => {
  it('reports nothing for an untouched result and its exact stored text', () => {
    const result = workspace().run();
    expect(resultIntegrityProblems(result, serializeResult(result))).toEqual([]);
    expect(matchesCurrentRuleset(result)).toBe(true);
  });

  it.each<[string, (result: EvalResult) => void, string]>([
    ['an altered manifest entry', (r) => { r.evidenceManifest.entries[0].sha256 = 'f'.repeat(64); }, 'manifestDigest mismatch'],
    ['an altered subject', (r) => { r.subject.roots[0].dirty = true; }, 'subjectDigest mismatch'],
    ['an altered check status', (r) => { r.checks.find((c) => c.status === 'NOT_EVALUATED')!.status = 'PASS'; }, 'summaries do not match checks'],
    ['duplicate rule results', (r) => { r.checks.push(r.checks[0]); }, 'duplicate rule results'],
    ['an evidence reference outside the manifest', (r) => { r.checks[0].evidenceRefs = ['orchestrator:none.md']; }, 'evidence reference outside the manifest'],
    ['a ruleset digest that differs for the same version', (r) => { r.tool.rulesetSha256 = 'a'.repeat(64); }, 'rulesetSha256 does not match'],
  ])('detects %s', (_name, tamper, problem) => {
    const result = clone(workspace().run());
    tamper(result);
    expect(resultIntegrityProblems(result).join('; ')).toContain(problem);
  });

  it('detects stored text that is not the canonical serialization', () => {
    const result = workspace().run();
    expect(resultIntegrityProblems(result, JSON.stringify(result))).toContain('not in canonical serialized form');
  });

  it('accepts a result from another ruleset version but marks it as not current', () => {
    const result = clone(workspace().run());
    result.tool.rulesetVersion = '0.9.0';
    expect(resultIntegrityProblems(result)).toEqual([]);
    expect(matchesCurrentRuleset(result)).toBe(false);
  });
});

describe('compareWithCurrent', () => {
  it('reports unchanged, drifted, missing and new evidence', () => {
    const space = workspace();
    space.write('sdlc/docs/notes.md', '# Notes');
    const stored = space.run(T1);
    expect(compareWithCurrent(stored, space.run(T2)).unchanged).toBe(true);
    space.write('sdlc/docs/changelog.md', '# Changed');
    rmSync(join(space.root, 'docs', 'notes.md'));
    space.write('sdlc/docs/extra.md', '# Extra');
    const drift = compareWithCurrent(stored, space.run(T2));
    const byId = Object.fromEntries(drift.evidence.map((item) => [item.id, item.drift]));
    expect(byId).toMatchObject({
      'orchestrator:docs/changelog.md': 'drifted',
      'orchestrator:docs/notes.md': 'missing',
      'orchestrator:docs/extra.md': 'new',
      'orchestrator:docs/requirements.md': 'unchanged',
    });
    expect(drift.unchanged).toBe(false);
  });
});
