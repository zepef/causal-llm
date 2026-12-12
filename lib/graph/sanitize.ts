// DEMOCRITUS - Validation of imported graph data
// Imported files are untrusted: normalize them into nodes and edges that
// CausalGraph accepts (unique ids, edges between known nodes) and the UI can
// render (string labels, finite coordinates) before any store is touched.

import type { CausalNode, CausalEdge, NodeType, RelationType } from '@/types/graph';
import { ALL_RELATIONS } from '@/lib/graph/relations';

const NODE_TYPES: readonly NodeType[] = ['concept', 'topic', 'question', 'statement'];

export interface SanitizedGraph {
  nodes: CausalNode[];
  edges: CausalEdge[];
  skippedNodes: number;
  skippedEdges: number;
  /** Edges the graph a merge goes into already has (same id, ends and relation). */
  duplicateEdges: number;
}

function optionalString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function finiteVector(value: unknown, length?: number): number[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  if (length !== undefined && value.length !== length) return undefined;
  return value.every((v) => typeof v === 'number' && Number.isFinite(v))
    ? (value as number[])
    : undefined;
}

function plainObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Keep the first node for each id, drop nodes without an id, and drop edges
 * whose endpoints are unknown. Edge ids that are missing or repeated are
 * replaced with a unique generated id.
 *
 * existingNodeIds and existingEdges describe the graph a merge goes into:
 * edges may point at its nodes too, and an id it already uses for another edge
 * is replaced (files without edge ids all number theirs edge_0, edge_1...).
 */
export function sanitizeGraphData(
  rawNodes: unknown[],
  rawEdges: unknown[],
  existingNodeIds: ReadonlySet<string> = new Set(),
  existingEdges: ReadonlyMap<string, Pick<CausalEdge, 'source' | 'target' | 'relationType'>> = new Map()
): SanitizedGraph {
  const nodes: CausalNode[] = [];
  const nodeIds = new Set<string>();
  let skippedNodes = 0;

  for (const raw of rawNodes) {
    const n = plainObject(raw);
    const id = optionalString(n?.id)?.trim();
    if (!n || !id || nodeIds.has(id)) {
      skippedNodes++;
      continue;
    }
    nodeIds.add(id);
    nodes.push({
      id,
      label: optionalString(n.label)?.trim() || id,
      type: NODE_TYPES.includes(n.type as NodeType) ? (n.type as NodeType) : 'concept',
      domain: optionalString(n.domain),
      description: optionalString(n.description),
      embedding: finiteVector(n.embedding),
      umap2d: finiteVector(n.umap2d, 2) as [number, number] | undefined,
      umap3d: finiteVector(n.umap3d, 3) as [number, number, number] | undefined,
      inDegree: optionalNumber(n.inDegree),
      outDegree: optionalNumber(n.outDegree),
      centrality: optionalNumber(n.centrality),
      metadata: plainObject(n.metadata),
    });
  }

  const edges: CausalEdge[] = [];
  const edgeIds = new Set<string>();
  let skippedEdges = 0;
  let duplicateEdges = 0;

  for (const raw of rawEdges) {
    const e = plainObject(raw);
    const source = optionalString(e?.source)?.trim();
    const target = optionalString(e?.target)?.trim();
    const known = (id: string) => nodeIds.has(id) || existingNodeIds.has(id);
    if (!e || !source || !target || !known(source) || !known(target)) {
      skippedEdges++;
      continue;
    }
    const relationType = ALL_RELATIONS.includes(e.relationType as RelationType)
      ? (e.relationType as RelationType)
      : 'causes';

    const base = optionalString(e.id)?.trim() || `${source}--${relationType}-->${target}`;
    const isSameEdge = (other: string) => {
      const x = existingEdges.get(other);
      return x?.source === source && x.target === target && x.relationType === relationType;
    };
    let id = base;
    let suffix = 2;
    // Stop on a free id, or on this very edge (renamed by an earlier merge or not)
    while (edgeIds.has(id) || (existingEdges.has(id) && !isSameEdge(id))) id = `${base}#${suffix++}`;
    edgeIds.add(id);
    if (existingEdges.has(id)) {
      duplicateEdges++;
      continue;
    }

    edges.push({
      id,
      source,
      target,
      relationType,
      weight: optionalNumber(e.weight),
      confidence: optionalNumber(e.confidence),
      statementId: optionalString(e.statementId),
      statementText: optionalString(e.statementText),
      metadata: plainObject(e.metadata),
    });
  }

  return { nodes, edges, skippedNodes, skippedEdges, duplicateEdges };
}
