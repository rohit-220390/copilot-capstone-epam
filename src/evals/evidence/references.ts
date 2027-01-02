import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { EvidenceKind } from '../model.js';
import { requestId, type EvidenceCollection, type EvidenceRequest } from './manifest.js';
import {
  backtickTokens,
  fieldText,
  linkFilePath,
  parseDocumentationMapRows,
  parseIdBlocks,
  parseMarkdownLinks,
  plainArtifactPath,
} from './parsers.js';
import type { EvidenceRoot } from './roots.js';

export const IMPL_PLAN_ID = 'orchestrator:docs/impl-plan.md';
export const DOCUMENTATION_MAP_ID = 'orchestrator:docs/documentation-map.md';

/** How a reference written in an artifact was interpreted. */
export type ReferenceBase = 'document' | 'root' | 'plan-file';

export interface ArtifactReference {
  sourceId: string;
  sourcePath: string;
  target: string;
  base: ReferenceBase;
}

export type UnresolvedReason = 'no-product-root' | 'outside-supplied-roots' | 'absolute-path' | 'not-a-file-path';

export type ReferenceResolution =
  | { kind: 'entries'; entryIds: string[] }
  | { kind: 'unresolved'; reason: UnresolvedReason };

const key = (sourceId: string, target: string): string => `${sourceId}\u0000${target}`;

export class ReferenceIndex {
  private constructor(private readonly resolutions: ReadonlyMap<string, ReferenceResolution>) {}

  static empty(): ReferenceIndex {
    return new ReferenceIndex(new Map());
  }

  static from(entries: Iterable<[ArtifactReference, ReferenceResolution]>): ReferenceIndex {
    const map = new Map<string, ReferenceResolution>();
    for (const [reference, resolution] of entries) map.set(key(reference.sourceId, reference.target), resolution);
    return new ReferenceIndex(map);
  }

  /** Undefined when the reference was not planned, which rules treat as not evaluated. */
  resolve(sourceId: string, target: string): ReferenceResolution | undefined {
    return this.resolutions.get(key(sourceId, target));
  }
}

const DOCS_MARKDOWN = /^docs\/[^/]+\.md$/i;

/** Every file reference written in the collected orchestrator artifacts, parsed from the bytes already read. */
export function collectArtifactReferences(collection: EvidenceCollection): ArtifactReference[] {
  const references: ArtifactReference[] = [];
  for (const entry of collection.entries) {
    if (entry.root !== 'orchestrator' || entry.status !== 'present' || !DOCS_MARKDOWN.test(entry.path)) continue;
    const text = collection.text(entry.id) ?? '';
    for (const link of parseMarkdownLinks(text)) {
      if (linkFilePath(link.target) !== null) references.push({ sourceId: entry.id, sourcePath: entry.path, target: link.target, base: 'document' });
    }
    if (entry.id === DOCUMENTATION_MAP_ID) {
      for (const row of parseDocumentationMapRows(text)) {
        const path = parseMarkdownLinks(row.artifactCell).length === 0 ? plainArtifactPath(row.artifactCell) : null;
        if (path !== null) references.push({ sourceId: entry.id, sourcePath: entry.path, target: path, base: 'root' });
      }
    }
    if (entry.id === IMPL_PLAN_ID) {
      for (const block of parseIdBlocks(text, 'TASK')) {
        for (const token of backtickTokens(fieldText(block.fields.get('Files')))) {
          references.push({ sourceId: entry.id, sourcePath: entry.path, target: token, base: 'plan-file' });
        }
      }
    }
  }
  return references;
}

function rootRelative(root: EvidenceRoot, absolute: string): string | null {
  const rel = relative(root.realPath, absolute);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

const isAbsoluteToken = (value: string): boolean => /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\');

interface Planned {
  resolution: ReferenceResolution;
  requests: EvidenceRequest[];
}

const unresolved = (reason: UnresolvedReason): Planned => ({ resolution: { kind: 'unresolved', reason }, requests: [] });

function entries(requests: EvidenceRequest[]): Planned {
  return { resolution: { kind: 'entries', entryIds: requests.map(requestId) }, requests };
}

function request(root: EvidenceRequest['root'], path: string): EvidenceRequest {
  const kind: EvidenceKind = root === 'product' ? 'product-file' : 'referenced-file';
  return { root, path, kind };
}

function planDocumentLink(reference: ArtifactReference, orchestrator: EvidenceRoot, product: EvidenceRoot | null): Planned {
  const path = linkFilePath(reference.target) ?? '';
  if (isAbsoluteToken(path)) return unresolved('absolute-path');
  const absolute = resolve(orchestrator.realPath, dirname(reference.sourcePath), path);
  const inOrchestrator = rootRelative(orchestrator, absolute);
  if (inOrchestrator !== null) return entries([request('orchestrator', inOrchestrator)]);
  if (absolute === orchestrator.realPath || (product && absolute === product.realPath)) return unresolved('not-a-file-path');
  if (!product) return unresolved('no-product-root');
  const inProduct = rootRelative(product, absolute);
  return inProduct === null ? unresolved('outside-supplied-roots') : entries([request('product', inProduct)]);
}

function planRootPath(reference: ArtifactReference, orchestrator: EvidenceRoot): Planned {
  if (isAbsoluteToken(reference.target)) return unresolved('absolute-path');
  const inOrchestrator = rootRelative(orchestrator, resolve(orchestrator.realPath, reference.target));
  return inOrchestrator === null ? unresolved('outside-supplied-roots') : entries([request('orchestrator', inOrchestrator)]);
}

/**
 * Plan `Files` tokens: a file path contains "/" and ends with an extension. A token prefixed with the product
 * root's directory name is product-only; other tokens may live in either repository.
 */
function planPlanFile(reference: ArtifactReference, product: EvidenceRoot | null): Planned {
  const token = reference.target;
  if (isAbsoluteToken(token)) return unresolved('absolute-path');
  if (!token.includes('/') || token.endsWith('/') || !/\.[A-Za-z0-9]+$/.test(token) || /\s/.test(token)) return unresolved('not-a-file-path');
  if (!product) return unresolved('no-product-root');
  const segments = token.split('/');
  if (segments[0].toLowerCase() === basename(product.realPath).toLowerCase()) {
    return entries([request('product', segments.slice(1).join('/'))]);
  }
  return entries([request('product', token), request('orchestrator', token)]);
}

export function planReferences(
  references: readonly ArtifactReference[],
  roots: readonly EvidenceRoot[],
): { index: ReferenceIndex; requests: EvidenceRequest[] } {
  const orchestrator = roots.find((root) => root.role === 'orchestrator');
  if (!orchestrator) throw new Error('An orchestrator root is required to resolve references.');
  const product = roots.find((root) => root.role === 'product') ?? null;
  const resolved: [ArtifactReference, ReferenceResolution][] = [];
  const requests: EvidenceRequest[] = [];
  for (const reference of references) {
    const planned = reference.base === 'document'
      ? planDocumentLink(reference, orchestrator, product)
      : reference.base === 'root'
        ? planRootPath(reference, orchestrator)
        : planPlanFile(reference, product);
    resolved.push([reference, planned.resolution]);
    requests.push(...planned.requests);
  }
  return { index: ReferenceIndex.from(resolved), requests };
}
