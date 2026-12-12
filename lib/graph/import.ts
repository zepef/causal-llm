// DEMOCRITUS - Applying an imported graph to the stores
// The parsers (components/manifold/GraphImport.tsx) only read the file; this
// validates what they read, loads or merges it, and reports what was done.

import { hasRefinedVectors, useEmbeddingStore, type EmbeddingData } from '@/stores/embeddingStore';
import { useGraphStore } from '@/stores/graphStore';
import { sanitizeGraphData } from '@/lib/graph/sanitize';
import type { CausalEdge, CausalNode } from '@/types/graph';

export type ImportMode = 'replace' | 'merge';

export interface ImportedGraph {
  nodes: CausalNode[];
  edges: CausalEdge[];
  /** Model of the node embeddings, when the file says so. */
  embeddingModel?: string;
}

export interface ImportSummary {
  /** Nodes and edges added to the graph. */
  nodes: number;
  edges: number;
  /** Already in the graph a merge went into: left as they were. */
  duplicateNodes: number;
  duplicateEdges: number;
  skippedNodes: number;
  skippedEdges: number;
  /** Vectors left out: other dimension or model than those in use. */
  skippedVectors: number;
  /** Refined vectors were put back to their input, to share a space with the new ones. */
  refinementReverted: boolean;
  /** Vectors were added that the current 3D projection does not cover. */
  needsProjection: boolean;
}

/**
 * Add the file's vectors and positions to the embedding store.
 * UMAP compares every vector with every other, so they must all come from one
 * model: another dimension gives NaN distances, another model meaningless ones.
 * Vectors already in the store are kept, and set the reference.
 */
function addEmbeddings(nodes: CausalNode[], fileModel: string | undefined) {
  const store = useEmbeddingStore.getState();
  const current = [...store.embeddings.values()];
  const candidates: EmbeddingData[] = nodes.flatMap((n) =>
    n.embedding && !store.embeddings.has(n.id)
      ? [{ conceptId: n.id, label: n.label, domain: n.domain, vector: n.embedding }]
      : []
  );

  const reference = current[0] ? current[0].sourceVector ?? current[0].vector : candidates[0]?.vector;
  // An unknown model (older export) is accepted on its dimension alone
  const sameModel =
    current.length === 0 || !store.embeddingModel || !fileModel || store.embeddingModel === fileModel;
  const added = sameModel ? candidates.filter((e) => e.vector.length === reference?.length) : [];

  const refinementReverted = added.length > 0 && hasRefinedVectors(store);
  if (added.length > 0) {
    // A refinement has a space of its own, which the new vectors are not in
    const inputs = current.map((e) => ({ ...e, vector: e.sourceVector ?? e.vector, sourceVector: undefined }));
    store.setEmbeddings([...inputs, ...added], current.length > 0 ? store.embeddingModel : fileModel ?? null);
  }

  // Coordinates of two UMAP runs are unrelated: take the file's only when
  // there is nothing to mix them with
  if (current.length === 0 && store.umap3dProjections.size === 0) {
    const positions = new Map(nodes.flatMap((n) => (n.umap3d ? [[n.id, n.umap3d] as const] : [])));
    if (positions.size > 0) store.setUMAP3D(positions);
  }

  return {
    skippedVectors: candidates.length - added.length,
    refinementReverted,
    needsProjection: added.length > 0 && current.length > 0,
  };
}

/** Returns null when the user declines to replace the current graph. */
export function applyImport(
  file: ImportedGraph,
  mode: ImportMode,
  confirmReplace: (currentNodes: number) => boolean
): ImportSummary | null {
  // Validate before touching the stores: the parsers pass through duplicate
  // ids, dangling edges and non-string fields, which made loadGraph throw
  // halfway through and left a wiped, half-loaded graph.
  // A merge may also link imported nodes to nodes already in the graph.
  const { graph, loadGraph, mergeGraph } = useGraphStore.getState();
  const existing = mode === 'merge' ? graph : null;
  const { nodes, edges, skippedNodes, skippedEdges, duplicateEdges } = sanitizeGraphData(
    file.nodes,
    file.edges,
    new Set(existing?.getAllNodes().map((n) => n.id)),
    new Map(existing?.getAllEdges().map((e) => [e.id, e]))
  );
  if (nodes.length === 0 && (mode === 'replace' || edges.length + duplicateEdges === 0)) {
    throw new Error('No valid nodes found in the imported file');
  }
  const duplicateNodes = existing ? nodes.filter((n) => existing.hasNode(n.id)).length : 0;

  if (mode === 'replace') {
    const current = graph.getNodeCount();
    if (current > 0 && !confirmReplace(current)) return null;
    loadGraph({ nodes, edges });
    useEmbeddingStore.getState().clearEmbeddings();
  } else {
    mergeGraph({ nodes, edges });
  }

  return {
    nodes: nodes.length - duplicateNodes,
    edges: edges.length,
    duplicateNodes,
    duplicateEdges,
    skippedNodes,
    skippedEdges,
    ...addEmbeddings(nodes, file.embeddingModel),
  };
}

/** What the user should know beyond the number of nodes and edges imported. */
export function importNotes(s: ImportSummary): string[] {
  const notes: string[] = [];
  if (s.duplicateNodes + s.duplicateEdges > 0) {
    notes.push(`Already in the graph: ${s.duplicateNodes} nodes, ${s.duplicateEdges} edges`);
  }
  if (s.skippedNodes + s.skippedEdges > 0) {
    notes.push(`Skipped as invalid: ${s.skippedNodes} nodes, ${s.skippedEdges} edges`);
  }
  if (s.skippedVectors > 0) {
    notes.push(`${s.skippedVectors} embeddings left out: other model or dimension than those in use`);
  }
  if (s.refinementReverted) {
    notes.push('Back to the semantic embeddings: the refinement did not cover the new nodes');
  }
  return notes;
}
