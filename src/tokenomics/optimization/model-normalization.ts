import { readFileSync } from 'node:fs';
import { object, parseJson, string } from './json-store.js';

export interface ModelRule { alias: string; canonical: string; source: string }
export interface ModelNormalization { rules: ModelRule[] }
export type ModelStatus = 'normalized' | 'canonical' | 'unmapped' | 'unconfigured' | 'missing';
export interface NormalizedModel { original: string | null; normalized: string | null; recognized: boolean | null; status: ModelStatus }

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
  if (original === null) return { original: null, normalized: null, recognized: null, status: 'missing' };
  if (!config) return { original, normalized: original, recognized: null, status: 'unconfigured' };
  const rule = config.rules.find((entry) => entry.alias === original);
  if (rule) return { original, normalized: rule.canonical, recognized: true, status: rule.canonical === original ? 'canonical' : 'normalized' };
  if (config.rules.some((entry) => entry.canonical === original)) return { original, normalized: original, recognized: true, status: 'canonical' };
  return { original, normalized: original, recognized: false, status: 'unmapped' };
}
