import { linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertSnapshotName } from '../execution-store.js';

export function recordPath(dataDir: string, directory: string, id: string): string {
  assertSnapshotName(id);
  return join(dataDir, directory, `${id}.json`);
}

/** JSON.parse accepts duplicate properties, so detect them before using its result. */
export function parseJson(text: string, label: string): unknown {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error(`Invalid JSON in ${label}.`); }
  let position = 0;
  const skip = (): void => { while (/\s/.test(text[position] ?? '') && position < text.length) position++; };
  const readString = (): string => {
    const start = position++;
    while (position < text.length) {
      const character = text[position++];
      if (character === '\\') position++;
      else if (character === '"') return JSON.parse(text.slice(start, position)) as string;
    }
    throw new Error(`Invalid JSON in ${label}.`);
  };
  const readValue = (): void => {
    skip();
    const character = text[position];
    if (character === '"') { readString(); return; }
    if (character === '{') {
      position++; skip();
      const keys = new Set<string>();
      while (text[position] !== '}') {
        skip();
        const key = readString();
        if (keys.has(key)) throw new Error(`Duplicate JSON key "${key}" in ${label}.`);
        keys.add(key); skip(); position++; readValue(); skip();
        if (text[position] === ',') position++;
      }
      position++; return;
    }
    if (character === '[') {
      position++; skip();
      while (text[position] !== ']') {
        readValue(); skip();
        if (text[position] === ',') position++;
      }
      position++; return;
    }
    while (position < text.length && !/[\s,}\]]/.test(text[position])) position++;
  };
  readValue();
  return parsed;
}

export function readJson(path: string): unknown {
  return parseJson(readFileSync(path, 'utf8'), path);
}

function cleanup(path: string): void {
  try { unlinkSync(path); } catch (error: unknown) {
    if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')) throw error;
  }
}

/** Hard-linking a complete temporary file provides atomic create-only publication. */
export function createJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
    linkSync(temporary, path);
  } finally { cleanup(temporary); }
}

/** Cooperative lock prevents concurrent updates from dropping earlier results. */
export function updateJson<T>(path: string, validate: (value: unknown) => T, change: (value: T) => T): T {
  const lock = `${path}.lock`;
  writeFileSync(lock, '', { flag: 'wx' });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const updated = validate(change(validate(readJson(path))));
    writeFileSync(temporary, `${JSON.stringify(updated, null, 2)}\n`, { flag: 'wx' });
    renameSync(temporary, path);
    return updated;
  } finally { cleanup(temporary); cleanup(lock); }
}

export function object(value: unknown, label: string, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  const result = value as Record<string, unknown>;
  for (const key of Object.keys(result)) if (!keys.includes(key) && !optional.includes(key)) throw new Error(`Unexpected ${label}.${key}.`);
  for (const key of keys) if (!Object.hasOwn(result, key)) throw new Error(`Missing ${label}.${key}.`);
  return result;
}
export function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} must be a non-empty string.`);
  return value;
}
export function nullableString(value: unknown, label: string): void { if (value !== null) string(value, label); }
export function stringArray(value: unknown, label: string): void {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  for (const item of value) string(item, label);
}
export function bool(value: unknown, label: string): void {
  if (typeof value !== 'boolean') throw new Error(`${label} must be a boolean.`);
}
export function modelConfiguration(value: unknown): void {
  if (!Array.isArray(value)) throw new Error('modelConfiguration must be an array.');
  for (const item of value) {
    const model = object(item, 'modelConfiguration item', ['model', 'provider']);
    string(model.model, 'model'); nullableString(model.provider, 'provider');
  }
}
