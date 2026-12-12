// DEMOCRITUS - Graph state management with Zustand
// Central store for causal graph state

import { castDraft, enableMapSet, type Draft } from 'immer';
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type { CausalNode, CausalEdge, RelationType, GraphStats, CausalQueryResult, GraphAnalytics } from '@/types/graph';
import {
  CAUSAL_RELATIONS,
  edgePredicate,
  netPolarity,
  type TraversalOptions,
} from '@/lib/graph/relations';

function nodeQuery(
  query: CausalQueryResult['query'],
  sourceNodeId: string,
  results: CausalNode[],
  options: TraversalOptions = {}
): CausalQueryResult {
  return {
    query,
    sourceNodeId,
    results,
    relations: [...(options.relations ?? CAUSAL_RELATIONS)],
    minConfidence: options.minConfidence ?? 0,
  };
}
import { CausalGraph } from '@/lib/graph/CausalGraph';

// Enable Immer MapSet plugin
enableMapSet();

// Most paths a causal path query lists; past it the result is marked truncated
const MAX_QUERY_PATHS = 200;

interface GraphState {
  // Core graph instance
  graph: CausalGraph;

  // Selection state
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  highlightedNodes: Set<string>;
  highlightedEdges: Set<string>;

  // Filtering
  filterByDomain: string | null;
  filterByRelationType: RelationType | null;
  searchQuery: string;
  filteredNodeIds: Set<string> | null;
  filteredEdgeIds: Set<string> | null;

  // View state
  showLabels: boolean;

  // Computed (cached)
  stats: GraphStats | null;

  // Query results
  queryResult: CausalQueryResult | null;

  // Analytics results (cached)
  analytics: GraphAnalytics | null;
  analyticsComputed: boolean;

  // Actions
  addNode: (node: CausalNode) => void;
  addEdge: (edge: CausalEdge) => void;
  removeNode: (nodeId: string) => void;
  removeEdge: (edgeId: string) => void;
  updateNode: (nodeId: string, updates: Partial<CausalNode>) => void;
  updateEdge: (edgeId: string, updates: Partial<CausalEdge>) => void;

  // Selection
  selectNode: (nodeId: string | null) => void;
  selectEdge: (edgeId: string | null) => void;
  highlightNeighbors: (nodeId: string) => void;
  clearHighlights: () => void;

  // Filtering
  setDomainFilter: (domain: string | null) => void;
  setRelationFilter: (relationType: RelationType | null) => void;
  setSearchQuery: (query: string) => void;
  setFilteredNodeIds: (ids: Set<string> | null) => void;
  setFilteredEdgeIds: (ids: Set<string> | null) => void;

  // View
  toggleLabels: () => void;

  // Graph operations
  loadGraph: (data: { nodes: CausalNode[]; edges: CausalEdge[] }) => void;
  clearGraph: () => void;
  mergeGraph: (data: { nodes: CausalNode[]; edges: CausalEdge[] }) => void;

  // Utility
  getFilteredNodes: () => CausalNode[];
  getFilteredEdges: () => CausalEdge[];
  refreshStats: () => void;

  // Causal Queries
  queryCauses: (nodeId: string, options?: TraversalOptions) => void;
  queryEffects: (nodeId: string, options?: TraversalOptions) => void;
  queryAncestors: (nodeId: string, options?: TraversalOptions) => void;
  queryDescendants: (nodeId: string, options?: TraversalOptions) => void;
  queryRootCauses: (nodeId: string, options?: TraversalOptions) => void;
  queryUltimateEffects: (nodeId: string, options?: TraversalOptions) => void;
  queryPath: (fromId: string, toId: string, options?: TraversalOptions) => void;
  clearQueryResult: () => void;
  highlightQueryResults: () => void;

  // Analytics
  computeAnalytics: () => void;
  clearAnalytics: () => void;
}

// CausalGraph is a class instance, which Immer does not draft: mutations go to
// the live object and leave the reference unchanged. Give the graph a new
// identity after every mutation so subscribers and memos keyed on it update.
function markGraphChanged(state: Draft<GraphState>) {
  state.graph = castDraft((state.graph as CausalGraph).withNewIdentity());
  state.stats = null;
}

// Build a graph off-store so a duplicate id or a dangling edge throws before
// the current graph is touched.
function buildGraph(data: { nodes: CausalNode[]; edges: CausalEdge[] }): CausalGraph {
  const graph = new CausalGraph();
  for (const node of data.nodes) {
    graph.addNode(node);
  }
  for (const edge of data.edges) {
    graph.addEdge(edge);
  }
  return graph;
}

/**
 * Clear what was computed from the graph before it changed: stats, analytics,
 * query result, highlights and the node and edge id filters.
 */
function clearComputedState(state: Draft<GraphState>) {
  state.highlightedNodes.clear();
  state.highlightedEdges.clear();
  state.stats = null;
  state.queryResult = null;
  state.filteredNodeIds = null;
  state.filteredEdgeIds = null;
  state.analytics = null;
  state.analyticsComputed = false;
}

/**
 * Clear what described the previous graph when the graph is replaced: the
 * computed state and the selection. Domain and relation filters are kept only
 * if the new graph still has them.
 */
function resetGraphDerivedState(state: Draft<GraphState>) {
  clearComputedState(state);
  state.selectedNodeId = null;
  state.selectedEdgeId = null;
  const domain = state.filterByDomain;
  if (domain && !state.graph.getAllNodes().some((n) => n.domain === domain)) {
    state.filterByDomain = null;
  }
  const relation = state.filterByRelationType;
  if (relation && !state.graph.getAllEdges().some((e) => e.relationType === relation)) {
    state.filterByRelationType = null;
  }
}

export const useGraphStore = create<GraphState>()(
  immer((set, get) => ({
    // Initial state
    graph: new CausalGraph(),
    selectedNodeId: null,
    selectedEdgeId: null,
    highlightedNodes: new Set(),
    highlightedEdges: new Set(),
    filterByDomain: null,
    filterByRelationType: null,
    searchQuery: '',
    filteredNodeIds: null,
    filteredEdgeIds: null,
    showLabels: true,
    stats: null,
    queryResult: null,
    analytics: null,
    analyticsComputed: false,

    // Node operations
    addNode: (node) =>
      set((state) => {
        state.graph.addNode(node);
        markGraphChanged(state);
      }),

    addEdge: (edge) =>
      set((state) => {
        state.graph.addEdge(edge);
        markGraphChanged(state);
      }),

    removeNode: (nodeId) =>
      set((state) => {
        state.graph.removeNode(nodeId);
        if (state.selectedNodeId === nodeId) {
          state.selectedNodeId = null;
        }
        state.highlightedNodes.delete(nodeId);
        markGraphChanged(state);
      }),

    removeEdge: (edgeId) =>
      set((state) => {
        state.graph.removeEdge(edgeId);
        if (state.selectedEdgeId === edgeId) {
          state.selectedEdgeId = null;
        }
        state.highlightedEdges.delete(edgeId);
        markGraphChanged(state);
      }),

    updateNode: (nodeId, updates) =>
      set((state) => {
        state.graph.updateNode(nodeId, updates);
        markGraphChanged(state);
      }),

    updateEdge: (edgeId, updates) =>
      set((state) => {
        state.graph.updateEdge(edgeId, updates);
        markGraphChanged(state);
      }),

    // Selection
    selectNode: (nodeId) =>
      set((state) => {
        state.selectedNodeId = nodeId;
        state.selectedEdgeId = null;
      }),

    selectEdge: (edgeId) =>
      set((state) => {
        state.selectedEdgeId = edgeId;
        state.selectedNodeId = null;
      }),

    highlightNeighbors: (nodeId) =>
      set((state) => {
        state.highlightedNodes.clear();
        state.highlightedEdges.clear();

        state.highlightedNodes.add(nodeId);

        // Add all neighbors
        const neighbors = state.graph.getAllNeighbors(nodeId);
        for (const neighbor of neighbors) {
          state.highlightedNodes.add(neighbor);
        }

        // Add connected edges
        const edges = state.graph.getConnectedEdges(nodeId);
        for (const edge of edges) {
          state.highlightedEdges.add(edge.id);
        }
      }),

    clearHighlights: () =>
      set((state) => {
        state.highlightedNodes.clear();
        state.highlightedEdges.clear();
      }),

    // Filtering
    setDomainFilter: (domain) =>
      set((state) => {
        state.filterByDomain = domain;
      }),

    setRelationFilter: (relationType) =>
      set((state) => {
        state.filterByRelationType = relationType;
      }),

    setSearchQuery: (query) =>
      set((state) => {
        state.searchQuery = query;
      }),

    setFilteredNodeIds: (ids) =>
      set((state) => {
        state.filteredNodeIds = ids;
      }),

    setFilteredEdgeIds: (ids) =>
      set((state) => {
        state.filteredEdgeIds = ids;
      }),

    // View
    toggleLabels: () =>
      set((state) => {
        state.showLabels = !state.showLabels;
      }),

    // Graph operations
    loadGraph: (data) => {
      const graph = buildGraph(data);
      set((state) => {
        state.graph = graph;
        resetGraphDerivedState(state);
      });
    },

    clearGraph: () =>
      set((state) => {
        state.graph = new CausalGraph();
        resetGraphDerivedState(state);
      }),

    mergeGraph: (data) =>
      set((state) => {
        let changed = false;
        for (const node of data.nodes) {
          if (!state.graph.hasNode(node.id)) {
            state.graph.addNode(node);
            changed = true;
          }
        }
        for (const edge of data.edges) {
          if (!state.graph.hasEdge(edge.id)) {
            try {
              state.graph.addEdge(edge);
              changed = true;
            } catch {
              // Skip edges with missing nodes
            }
          }
        }
        if (!changed) return;
        // Paths, cycles and centralities may all differ now; the selection and
        // the domain and relation filters still exist in the merged graph
        clearComputedState(state);
        markGraphChanged(state);
      }),

    // Utility functions
    getFilteredNodes: () => {
      const state = get();
      let nodes = state.graph.getAllNodes();

      if (state.filterByDomain) {
        nodes = nodes.filter((n) => n.domain === state.filterByDomain);
      }

      if (state.searchQuery) {
        const query = state.searchQuery.toLowerCase();
        nodes = nodes.filter(
          (n) =>
            n.label.toLowerCase().includes(query) ||
            n.description?.toLowerCase().includes(query)
        );
      }

      return nodes;
    },

    getFilteredEdges: () => {
      const state = get();
      let edges = state.graph.getAllEdges();

      if (state.filterByRelationType) {
        edges = edges.filter((e) => e.relationType === state.filterByRelationType);
      }

      // Filter by visible nodes
      const visibleNodeIds = new Set(state.getFilteredNodes().map((n) => n.id));
      edges = edges.filter(
        (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target)
      );

      return edges;
    },

    refreshStats: () =>
      set((state) => {
        state.stats = state.graph.getStats();
      }),

    // Causal Query Actions (options: relation types / min confidence to follow)
    queryCauses: (nodeId, options) =>
      set((state) => {
        state.queryResult = nodeQuery('causes', nodeId, state.graph.findCauses(nodeId, options), options);
      }),

    queryEffects: (nodeId, options) =>
      set((state) => {
        state.queryResult = nodeQuery('effects', nodeId, state.graph.findEffects(nodeId, options), options);
      }),

    queryAncestors: (nodeId, options) =>
      set((state) => {
        state.queryResult = nodeQuery('ancestors', nodeId, state.graph.findAllAncestors(nodeId, options), options);
      }),

    queryDescendants: (nodeId, options) =>
      set((state) => {
        state.queryResult = nodeQuery('descendants', nodeId, state.graph.findAllDescendants(nodeId, options), options);
      }),

    queryRootCauses: (nodeId, options) =>
      set((state) => {
        state.queryResult = nodeQuery('rootCauses', nodeId, state.graph.findRootCauses(nodeId, options), options);
      }),

    queryUltimateEffects: (nodeId, options) =>
      set((state) => {
        state.queryResult = nodeQuery(
          'ultimateEffects',
          nodeId,
          state.graph.findUltimateEffects(nodeId, options),
          options
        );
      }),

    queryPath: (fromId, toId, options) =>
      set((state) => {
        // Shortest first; the shortest path is always the first entry.
        // truncated: the search stopped at its path or step budget.
        const { paths, truncated } = state.graph.searchCausalPaths(fromId, toId, 10, { ...options, maxPaths: MAX_QUERY_PATHS });
        const explanations = paths.map((p) => state.graph.explainPath(p, options));

        const nodeIds = new Set(paths.flat());
        const results = Array.from(nodeIds)
          .map((id) => state.graph.getNode(id))
          .filter((n): n is CausalNode => n !== undefined);

        state.queryResult = {
          ...nodeQuery('path', fromId, results, options),
          targetNodeId: toId,
          paths,
          pathPolarities: explanations.map((e) => e.polarity),
          pathSteps: explanations.map((e) =>
            e.steps.map(({ from, to, relations }) => ({ from, to, relations }))
          ),
          netPolarity: netPolarity(explanations.map((e) => e.polarity)),
          truncated,
        };
      }),

    clearQueryResult: () =>
      set((state) => {
        state.queryResult = null;
      }),

    highlightQueryResults: () =>
      set((state) => {
        const result = state.queryResult;
        if (!result) return;

        state.highlightedNodes.clear();
        state.highlightedEdges.clear();

        state.highlightedNodes.add(result.sourceNodeId);
        if (result.targetNodeId) state.highlightedNodes.add(result.targetNodeId);
        for (const node of result.results) state.highlightedNodes.add(node.id);

        // Only the edges the query actually followed.
        const followed = edgePredicate(result);
        if (result.pathSteps) {
          const steps = new Set(result.pathSteps.flat().map((st) => `${st.from}\u0000${st.to}`));
          for (const edge of state.graph.getAllEdges()) {
            if (followed(edge) && steps.has(`${edge.source}\u0000${edge.target}`)) {
              state.highlightedEdges.add(edge.id);
            }
          }
        } else {
          for (const edge of state.graph.getAllEdges()) {
            if (
              followed(edge) &&
              state.highlightedNodes.has(edge.source) &&
              state.highlightedNodes.has(edge.target)
            ) {
              state.highlightedEdges.add(edge.id);
            }
          }
        }
      }),

    // Analytics Actions
    computeAnalytics: () =>
      set((state) => {
        state.analytics = state.graph.getAnalytics();
        state.analyticsComputed = true;
      }),

    clearAnalytics: () =>
      set((state) => {
        state.analytics = null;
        state.analyticsComputed = false;
      }),
  }))
);

// Selector hooks for common patterns
export const useSelectedNode = () =>
  useGraphStore((state) => {
    if (!state.selectedNodeId) return null;
    return state.graph.getNode(state.selectedNodeId);
  });

export const useSelectedEdge = () =>
  useGraphStore((state) => {
    if (!state.selectedEdgeId) return null;
    return state.graph.getEdge(state.selectedEdgeId);
  });

export const useGraphStats = () =>
  useGraphStore((state) => {
    // Compute stats directly from graph to avoid mutation during render
    // Use cached stats if available, otherwise compute on-demand
    return state.stats ?? state.graph.getStats();
  });

export const useQueryResult = () =>
  useGraphStore((state) => state.queryResult);

export const useGraphAnalytics = () =>
  useGraphStore((state) => state.analytics);
