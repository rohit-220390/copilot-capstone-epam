import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { prepareEvidence } from '../../../../src/evals/evidence/prepare.js';
import { ReferenceIndex } from '../../../../src/evals/evidence/references.js';
import { resolveEvidenceRoot } from '../../../../src/evals/evidence/roots.js';

let base: string;

function write(path: string, content: string): void {
  mkdirSync(dirname(join(base, path)), { recursive: true });
  writeFileSync(join(base, path), content);
}

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'evals-references-')));
  write('sdlc/docs/guide.md', [
    '# Guide',
    '[req](./requirements.md) [src](../src/tool.ts) [product](../../bookstore-app/src/a.ts)',
    '[elsewhere](../../other/x.md) [abs](C:/x.md) [dir](../../bookstore-app/) [env](../.env)',
  ].join('\n'));
  write('sdlc/docs/requirements.md', '# Requirements');
  write('sdlc/src/tool.ts', 'x');
  write('sdlc/docs/impl-plan.md', '# Plan\n### TASK-001: T\n- **Files**: `bookstore-app/src/a.ts`, `src/shared.ts`, `tests/web`, `C:\\abs\\x.ts`');
  write('bookstore-app/src/a.ts', 'x');
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

const guide = 'orchestrator:docs/guide.md';
const plan = 'orchestrator:docs/impl-plan.md';

describe('prepareEvidence reference planning', () => {
  it('resolves document links into the orchestrator or product root and reads each file once', () => {
    const { collection, references } = prepareEvidence({
      orchestrator: resolveEvidenceRoot('orchestrator', join(base, 'sdlc')),
      product: resolveEvidenceRoot('product', join(base, 'bookstore-app')),
    });
    expect(references.resolve(guide, './requirements.md')).toEqual({ kind: 'entries', entryIds: ['orchestrator:docs/requirements.md'] });
    expect(references.resolve(guide, '../src/tool.ts')).toEqual({ kind: 'entries', entryIds: ['orchestrator:src/tool.ts'] });
    expect(references.resolve(guide, '../../bookstore-app/src/a.ts')).toEqual({ kind: 'entries', entryIds: ['product:src/a.ts'] });
    expect(references.resolve(guide, '../../other/x.md')).toEqual({ kind: 'unresolved', reason: 'outside-supplied-roots' });
    expect(references.resolve(guide, 'C:/x.md')).toEqual({ kind: 'unresolved', reason: 'absolute-path' });
    expect(references.resolve(guide, '../../bookstore-app/')).toEqual({ kind: 'unresolved', reason: 'not-a-file-path' });
    expect(collection.entry('orchestrator:src/tool.ts')).toMatchObject({ kind: 'referenced-file', status: 'present', basis: 'observed' });
    expect(collection.entry('product:src/a.ts')).toMatchObject({ kind: 'product-file', status: 'present' });
    expect(collection.entry('orchestrator:.env')).toMatchObject({ status: 'forbidden', sha256: null });
    expect(collection.entry('orchestrator:docs/requirements.md')?.kind).toBe('requirements');
  });

  it('classifies plan Files tokens by product prefix, file shape and absoluteness', () => {
    const { references } = prepareEvidence({
      orchestrator: resolveEvidenceRoot('orchestrator', join(base, 'sdlc')),
      product: resolveEvidenceRoot('product', join(base, 'bookstore-app')),
    });
    expect(references.resolve(plan, 'bookstore-app/src/a.ts')).toEqual({ kind: 'entries', entryIds: ['product:src/a.ts'] });
    expect(references.resolve(plan, 'src/shared.ts')).toEqual({ kind: 'entries', entryIds: ['product:src/shared.ts', 'orchestrator:src/shared.ts'] });
    expect(references.resolve(plan, 'tests/web')).toEqual({ kind: 'unresolved', reason: 'not-a-file-path' });
    expect(references.resolve(plan, 'C:\\abs\\x.ts')).toEqual({ kind: 'unresolved', reason: 'absolute-path' });
  });

  it('marks product references unresolved when no product root is supplied and reads nothing outside the orchestrator', () => {
    const { collection, references } = prepareEvidence({ orchestrator: resolveEvidenceRoot('orchestrator', join(base, 'sdlc')) });
    expect(references.resolve(guide, '../../bookstore-app/src/a.ts')).toEqual({ kind: 'unresolved', reason: 'no-product-root' });
    expect(references.resolve(plan, 'src/shared.ts')).toEqual({ kind: 'unresolved', reason: 'no-product-root' });
    expect(collection.entries.every((entry) => entry.root === 'orchestrator')).toBe(true);
  });

  it('does not re-read files that were already collected when the manifest is extended', () => {
    const orchestrator = resolveEvidenceRoot('orchestrator', join(base, 'sdlc'));
    const { collection } = prepareEvidence({ orchestrator });
    const before = collection.entry('orchestrator:docs/requirements.md');
    write('sdlc/docs/requirements.md', '# Changed');
    collection.extend([orchestrator], [{ root: 'orchestrator', path: 'docs/requirements.md', kind: 'referenced-file' }]);
    expect(collection.entry('orchestrator:docs/requirements.md')).toEqual(before);
    expect(collection.text('orchestrator:docs/requirements.md')).toBe('# Requirements');
  });

  it('returns undefined for unplanned references', () => {
    expect(ReferenceIndex.empty().resolve(guide, './x.md')).toBeUndefined();
  });
});
