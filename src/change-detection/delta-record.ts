import type { ImpactType, NormalizedRequirement, RequirementDelta, RequirementSource } from '../requirement/model.js';
import { calculateDelta } from './differ.js';

/** A validated delta persisted next to its requirement so downstream agents reuse it instead of recalculating. */
export interface RequirementDeltaRecord {
  source: RequirementSource;
  sourceId: string;
  /** Content hash of the version the delta was calculated against; null for a first ingest. */
  fromHash: string | null;
  /** Content hash of the requirement version the delta describes. */
  toHash: string;
  delta: RequirementDelta;
}

export interface ResolvedDelta {
  record: RequirementDeltaRecord;
  reused: boolean;
}

const IMPACT_TYPES: ReadonlySet<string> = new Set<ImpactType>([
  'documentation-only',
  'architecture-impacting',
  'code-impacting',
  'test-impacting',
  'unclear',
]);

export function deltaMarkerPrefix(source: string, sourceId: string): string {
  return `<!-- requirement-delta:${source}:${sourceId} `;
}

/** Serializes the record as an HTML comment; `>` is escaped so criteria text cannot terminate the comment early. */
export function formatDeltaRecord(record: RequirementDeltaRecord): string {
  const json = JSON.stringify(record).replaceAll('>', '\\u003e');
  return `${deltaMarkerPrefix(record.source, record.sourceId)}${json} -->`;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isDelta(value: unknown): value is RequirementDelta {
  if (typeof value !== 'object' || value === null) return false;
  const delta = value as Record<string, unknown>;
  return (
    isStringArray(delta.added) &&
    isStringArray(delta.removed) &&
    isStringArray(delta.modified) &&
    typeof delta.impactType === 'string' &&
    IMPACT_TYPES.has(delta.impactType)
  );
}

function isDeltaRecord(value: unknown, source: string, sourceId: string): value is RequirementDeltaRecord {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.source === source &&
    record.sourceId === sourceId &&
    (record.fromHash === null || typeof record.fromHash === 'string') &&
    typeof record.toHash === 'string' &&
    record.toHash.length > 0 &&
    isDelta(record.delta)
  );
}

/** Returns the persisted delta record for a requirement, or undefined when absent or malformed. */
export function parseDeltaRecord(
  content: string,
  source: string,
  sourceId: string,
): RequirementDeltaRecord | undefined {
  const marker = deltaMarkerPrefix(source, sourceId);
  const start = content.indexOf(marker);
  if (start === -1) return undefined;
  const end = content.indexOf('-->', start);
  if (end === -1) return undefined;
  try {
    const parsed: unknown = JSON.parse(content.slice(start + marker.length, end).trim());
    return isDeltaRecord(parsed, source, sourceId) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reuses the recorded delta when the requirement content is unchanged since that delta was validated;
 * otherwise recalculates. Re-ingesting unchanged content therefore keeps the pending delta instead of
 * replacing it with an empty one.
 */
export function resolveRequirementDelta(
  previous: NormalizedRequirement | undefined,
  current: NormalizedRequirement,
  recorded: RequirementDeltaRecord | undefined,
): ResolvedDelta {
  const unchanged = previous !== undefined && previous.contentHash === current.contentHash;
  if (unchanged && recorded?.toHash === current.contentHash) {
    return { record: recorded, reused: true };
  }

  return {
    record: {
      source: current.source,
      sourceId: current.sourceId,
      fromHash: previous?.contentHash ?? null,
      toHash: current.contentHash,
      delta: calculateDelta(previous, current),
    },
    reused: false,
  };
}
