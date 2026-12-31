import { readFileSync } from 'node:fs';
import { object, parseJson, string } from './json-store.js';

export interface AgentMappingEntry { runtimeId: string; logicalAgent: string }
export interface AgentMapping { source: string; mappings: AgentMappingEntry[] }
export interface ResolvedAgent { runtimeId: string; logicalAgent: string; nameSource: 'mapping' | 'telemetry' }

export function validateAgentMapping(value: unknown): AgentMapping {
  const root = object(value, 'agent mapping', ['source', 'mappings']);
  string(root.source, 'source');
  if (!Array.isArray(root.mappings)) throw new Error('mappings must be an array.');
  const seen = new Map<string, string>();
  const mappings = root.mappings.map((item) => {
    const entry = object(item, 'mapping', ['runtimeId', 'logicalAgent']);
    const runtimeId = string(entry.runtimeId, 'runtimeId');
    const logicalAgent = string(entry.logicalAgent, 'logicalAgent');
    const existing = seen.get(runtimeId);
    if (existing !== undefined && existing !== logicalAgent) throw new Error(`Conflicting mapping for runtime ID "${runtimeId}".`);
    if (existing !== undefined) throw new Error(`Duplicate mapping for runtime ID "${runtimeId}".`);
    seen.set(runtimeId, logicalAgent);
    return { runtimeId, logicalAgent };
  });
  return { source: root.source as string, mappings };
}

export function loadAgentMapping(path: string): AgentMapping {
  return validateAgentMapping(parseJson(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''), path));
}
export function resolveAgent(runtimeId: string | null, mapping?: AgentMapping): ResolvedAgent | null {
  if (runtimeId === null) return null;
  const match = mapping?.mappings.find((entry) => entry.runtimeId === runtimeId);
  return match ? { runtimeId, logicalAgent: match.logicalAgent, nameSource: 'mapping' } : { runtimeId, logicalAgent: runtimeId, nameSource: 'telemetry' };
}
export function mappedRuntimeIds(mapping: AgentMapping | undefined, logicalAgent: string): string[] {
  return mapping?.mappings.filter((entry) => entry.logicalAgent === logicalAgent).map((entry) => entry.runtimeId) ?? [];
}
