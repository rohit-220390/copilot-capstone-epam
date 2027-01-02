import { collectEvidence, orchestratorRequests, type EvidenceCollection, type InputFileRequest } from './manifest.js';
import { collectArtifactReferences, planReferences, type ReferenceIndex } from './references.js';
import type { EvidenceRoot } from './roots.js';

export interface PreparedEvidence {
  collection: EvidenceCollection;
  references: ReferenceIndex;
}

/**
 * Reads the allow-listed orchestrator artifacts and supplied inputs, then the files those artifacts reference.
 * Every file is read exactly once; rules consume only this collection and the reference index.
 */
export function prepareEvidence(options: {
  orchestrator: EvidenceRoot;
  product?: EvidenceRoot | null;
  inputs?: readonly InputFileRequest[];
}): PreparedEvidence {
  const roots = options.product ? [options.orchestrator, options.product] : [options.orchestrator];
  const collection = collectEvidence({ roots, requests: orchestratorRequests(options.orchestrator), inputs: options.inputs ?? [] });
  const { index, requests } = planReferences(collectArtifactReferences(collection), roots);
  collection.extend(roots, requests);
  return { collection, references: index };
}
