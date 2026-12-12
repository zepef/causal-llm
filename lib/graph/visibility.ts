// DEMOCRITUS - Which nodes and edges the visualization filters leave visible

import type { CausalEdge, CausalNode } from '@/types/graph';

export interface VisibilityFilters {
  /** Domains and relation types the user unchecked; any other one is visible. */
  hiddenDomains: ReadonlySet<string>;
  hiddenRelations: ReadonlySet<string>;
  minConfidence: number;
}

export function visibleIds(
  nodes: CausalNode[],
  edges: CausalEdge[],
  { hiddenDomains, hiddenRelations, minConfidence }: VisibilityFilters
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set(nodes.filter((n) => !n.domain || !hiddenDomains.has(n.domain)).map((n) => n.id));
  const edgeIds = new Set(
    edges
      .filter(
        (e) =>
          !hiddenRelations.has(e.relationType) &&
          (e.confidence || 1) >= minConfidence &&
          nodeIds.has(e.source) &&
          nodeIds.has(e.target)
      )
      .map((e) => e.id)
  );
  return { nodeIds, edgeIds };
}
