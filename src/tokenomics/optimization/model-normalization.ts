import { readFileSync } from 'node:fs';
import { object, parseJson, string } from './json-store.js';

export interface ModelRule { alias: string; canonical: string; source: string }
export interface ModelNormalization { rules: ModelRule[] }
export interface NormalizedModel { original: string | null; normalized: string | null; recognized: boolean }

export function validateModelNormalization(value: unknown): ModelNormalization {
  const root = object(value, 'model normalization', ['rules']);
  if (!Array.isArray(root.rules)) throw new Error('rules must be an array.');
  const aliases = new Set<string>();
  const rules = root.rules.map((item) => {
    const rule = object(item, 'model rule', ['alias', 'canonical', 'source']);
    const alias = string(rule.alias, 'alias'); const canonical = string(rule.canonical, 'canonical'); const source = string(rule.source, 'source');
    if (aliases.has(alias)) throw new Error(`Duplicate model alias "${alias}".`);
    aliases.add(alias);
    return { alias, canonical, source };
  });
  return { rules };
}
export function loadModelNormalization(path: string): ModelNormalization { return validateModelNormalization(parseJson(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''), path)); }
export function normalizeModel(original: string | null, config?: ModelNormalization): NormalizedModel {
  if (original === null) return { original: null, normalized: null, recognized: false };
  const rule = config?.rules.find((entry) => entry.alias === original);
  return rule ? { original, normalized: rule.canonical, recognized: true } : { original, normalized: original, recognized: false };
}
