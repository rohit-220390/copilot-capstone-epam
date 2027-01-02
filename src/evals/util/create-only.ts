import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class CreateOnlyCollisionError extends Error {
  constructor(label: string) {
    super(`${label} already exists; existing files are never overwritten.`);
    this.name = 'CreateOnlyCollisionError';
  }
}

function removeIfPresent(path: string): void {
  try {
    unlinkSync(path);
  } catch (error: unknown) {
    if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')) throw error;
  }
}

/**
 * Publishes a complete file atomically and only if the target does not exist: the content is written to a
 * unique temporary file and hard-linked into place, so readers never observe a partial file.
 * Independent of Tokenomics by design (Evals V1 decision C2).
 */
export function createOnlyWrite(path: string, content: string, label: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, content, { flag: 'wx' });
    try {
      linkSync(temporary, path);
    } catch (error: unknown) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') throw new CreateOnlyCollisionError(label);
      throw error;
    }
  } finally {
    removeIfPresent(temporary);
  }
}
