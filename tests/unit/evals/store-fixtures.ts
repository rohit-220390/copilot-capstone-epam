import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runEvaluation, type RunOptions } from '../../../src/evals/run.js';

export const SOURCE_ID = 'ABC-1';
export const T1 = '2027-01-02T10:00:00.000Z';
export const T2 = '2027-01-02T11:30:00.000Z';

export interface Workspace {
  base: string;
  root: string;
  evalsDir: string;
  write(path: string, content: string): string;
  run(at?: string, options?: Partial<RunOptions>): ReturnType<typeof runEvaluation>;
}

const created: string[] = [];

export function cleanupWorkspaces(): void {
  while (created.length > 0) rmSync(created.pop()!, { recursive: true, force: true });
}

/** A non-git orchestrator root with minimal artifacts and a separate Evals output directory. */
export function workspace(): Workspace {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'evals-store-')));
  created.push(base);
  const root = join(base, 'sdlc');
  const write = (path: string, content: string): string => {
    const full = join(base, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
    return full;
  };
  write('sdlc/docs/requirements.md', '# Requirements\n');
  write('sdlc/docs/changelog.md', `# Changelog\n\n## [1] - ${SOURCE_ID} - entry\n`);
  return {
    base,
    root,
    evalsDir: join(base, 'evals'),
    write,
    run: (at = T1, options = {}) => runEvaluation({ orchestratorRoot: root, sourceId: SOURCE_ID, now: () => new Date(at), ...options }),
  };
}
