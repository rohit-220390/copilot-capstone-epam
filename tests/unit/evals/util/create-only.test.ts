import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CreateOnlyCollisionError, createOnlyWrite } from '../../../../src/evals/util/create-only.js';

let base: string;
beforeEach(() => { base = realpathSync.native(mkdtempSync(join(tmpdir(), 'evals-create-only-'))); });
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('createOnlyWrite', () => {
  it('creates missing parent directories and publishes the complete content', () => {
    const path = join(base, 'a', 'b', 'file.json');
    createOnlyWrite(path, '{"x":1}\n', 'File');
    expect(readFileSync(path, 'utf-8')).toBe('{"x":1}\n');
    expect(readdirSync(join(base, 'a', 'b'))).toEqual(['file.json']);
  });

  it('never overwrites an existing file and leaves no temporary files behind', () => {
    const path = join(base, 'file.json');
    createOnlyWrite(path, 'first', 'Result x');
    expect(() => createOnlyWrite(path, 'second', 'Result x')).toThrow(CreateOnlyCollisionError);
    expect(() => createOnlyWrite(path, 'second', 'Result x')).toThrow('Result x already exists; existing files are never overwritten.');
    expect(readFileSync(path, 'utf-8')).toBe('first');
    expect(readdirSync(base)).toEqual(['file.json']);
  });

  it('lets exactly one of several competing writers win', () => {
    const path = join(base, 'race.json');
    const outcomes = ['a', 'b', 'c'].map((content) => {
      try {
        createOnlyWrite(path, content, 'Race');
        return 'written';
      } catch (error: unknown) {
        return error instanceof CreateOnlyCollisionError ? 'collision' : 'other';
      }
    });
    expect(outcomes).toEqual(['written', 'collision', 'collision']);
    expect(readFileSync(path, 'utf-8')).toBe('a');
  });
});
