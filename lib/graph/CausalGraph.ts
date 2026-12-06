// DEMOCRITUS - Core CausalGraph class
// Implements the graph data structure with adjacency lists and simplicial complex support

import type {
  CausalNode,
  CausalEdge,
  RelationType,
  SimplicialComplex,
  GraphStats,
  GraphAnalytics,
  Community,
  SerializedGraph,
  CausalGraphData,
} from '@/types/graph';
import {
  chainSign,
  edgePredicate,
  signToPolarity,
  stepSign,
  type EdgePredicate,
  type Polarity,
  type TraversalOptions,
} from './relations';

export interface PathStep {
  from: string;
  to: string;
  relations: RelationType[];
  polarity: Polarity;
}

export interface PathExplanation {
  path: string[];
  steps: PathStep[];
  polarity: Polarity;
}

/**
 * CausalGraph - Main graph data structure for DEMOCRITUS
 *
 * Supports:
 * - Node and edge CRUD operations
 * - Adjacency list for efficient traversal
 * - Triangle detection for simplicial complex
 * - Graph metrics and statistics
 * - Serialization/deserialization
 */
/** Small seeded PRNG (mulberry32), for reproducible graph algorithms. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class CausalGraph {
  private nodes: Map<string, CausalNode>;
  private edges: Map<string, CausalEdge>;
  private adjacencyList: Map<string, Set<string>>;      // outgoing edges: nodeId -> Set<targetNodeIds>
  private reverseAdjacencyList: Map<string, Set<string>>; // incoming edges: nodeId -> Set<sourceNodeIds>
  private edgeIndex: Map<string, Set<string>>;          // nodeId -> Set<edgeIds> (all connected edges)

  constructor() {
    this.nodes = new Map();
    this.edges = new Map();
    this.adjacencyList = new Map();
    this.reverseAdjacencyList = new Map();
    this.edgeIndex = new Map();
  }

  // ============ Node Operations ============

  addNode(node: CausalNode): void {
    if (this.nodes.has(node.id)) {
      throw new Error(`Node with id ${node.id} already exists`);
    }
    this.nodes.set(node.id, { ...node });
    this.adjacencyList.set(node.id, new Set());
    this.reverseAdjacencyList.set(node.id, new Set());
    this.edgeIndex.set(node.id, new Set());
  }

  getNode(id: string): CausalNode | undefined {
    return this.nodes.get(id);
  }

  hasNode(id: string): boolean {
    return this.nodes.has(id);
  }

  updateNode(id: string, updates: Partial<CausalNode>): void {
    const node = this.nodes.get(id);
    if (!node) {
      throw new Error(`Node with id ${id} not found`);
    }
    this.nodes.set(id, { ...node, ...updates, id }); // Preserve ID
  }

  removeNode(id: string): void {
    if (!this.nodes.has(id)) return;

    // Remove all connected edges
    const connectedEdges = this.edgeIndex.get(id);
    if (connectedEdges) {
      for (const edgeId of connectedEdges) {
        this.removeEdge(edgeId);
      }
    }

    // Clean up adjacency lists
    this.adjacencyList.delete(id);
    this.reverseAdjacencyList.delete(id);
    this.edgeIndex.delete(id);
    this.nodes.delete(id);
  }

  getAllNodes(): CausalNode[] {
    return Array.from(this.nodes.values());
  }

  getNodeCount(): number {
    return this.nodes.size;
  }

  // ============ Edge Operations ============

  addEdge(edge: CausalEdge): void {
    if (this.edges.has(edge.id)) {
      throw new Error(`Edge with id ${edge.id} already exists`);
    }
    if (!this.nodes.has(edge.source)) {
      throw new Error(`Source node ${edge.source} not found`);
    }
    if (!this.nodes.has(edge.target)) {
      throw new Error(`Target node ${edge.target} not found`);
    }

    this.edges.set(edge.id, { ...edge });

    // Update adjacency lists
    this.adjacencyList.get(edge.source)?.add(edge.target);
    this.reverseAdjacencyList.get(edge.target)?.add(edge.source);

    // Update edge index
    this.edgeIndex.get(edge.source)?.add(edge.id);
    this.edgeIndex.get(edge.target)?.add(edge.id);
  }

  getEdge(id: string): CausalEdge | undefined {
    return this.edges.get(id);
  }

  hasEdge(id: string): boolean {
    return this.edges.has(id);
  }

  updateEdge(id: string, updates: Partial<CausalEdge>): void {
    const edge = this.edges.get(id);
    if (!edge) {
      throw new Error(`Edge with id ${id} not found`);
    }
    // Don't allow changing source/target
    this.edges.set(id, {
      ...edge,
      ...updates,
      id,
      source: edge.source,
      target: edge.target
    });
  }

  removeEdge(id: string): void {
    const edge = this.edges.get(id);
    if (!edge) return;

    // Update edge index
    this.edgeIndex.get(edge.source)?.delete(id);
    this.edgeIndex.get(edge.target)?.delete(id);

    this.edges.delete(id);

    // Several edges (different relation types) may link the same ordered pair:
    // only drop the adjacency once the last of them is gone.
    const pairStillLinked = [...(this.edgeIndex.get(edge.source) ?? [])].some((edgeId) => {
      const other = this.edges.get(edgeId);
      return other?.source === edge.source && other.target === edge.target;
    });
    if (!pairStillLinked) {
      this.adjacencyList.get(edge.source)?.delete(edge.target);
      this.reverseAdjacencyList.get(edge.target)?.delete(edge.source);
    }
  }

  getAllEdges(): CausalEdge[] {
    return Array.from(this.edges.values());
  }

  getEdgeCount(): number {
    return this.edges.size;
  }

  // ============ Graph Traversal ============

  /**
   * Get outgoing neighbors of a node
   */
  getOutNeighbors(nodeId: string): string[] {
    return Array.from(this.adjacencyList.get(nodeId) || []);
  }

  /**
   * Get incoming neighbors of a node
   */
  getInNeighbors(nodeId: string): string[] {
    return Array.from(this.reverseAdjacencyList.get(nodeId) || []);
  }

  /**
   * Get all neighbors (both in and out)
   */
  getAllNeighbors(nodeId: string): string[] {
    const outNeighbors = this.adjacencyList.get(nodeId) || new Set();
    const inNeighbors = this.reverseAdjacencyList.get(nodeId) || new Set();
    return Array.from(new Set([...outNeighbors, ...inNeighbors]));
  }

  /**
   * Get edges between two nodes
   */
  getEdgesBetween(sourceId: string, targetId: string): CausalEdge[] {
    return this.getAllEdges().filter(
      edge => edge.source === sourceId && edge.target === targetId
    );
  }

  /**
   * Get all edges connected to a node
   */
  getConnectedEdges(nodeId: string): CausalEdge[] {
    const edgeIds = this.edgeIndex.get(nodeId) || new Set();
    return Array.from(edgeIds).map(id => this.edges.get(id)!).filter(Boolean);
  }

  /**
   * Get out-degree of a node
   */
  getOutDegree(nodeId: string): number {
    return this.adjacencyList.get(nodeId)?.size || 0;
  }

  /**
   * Get in-degree of a node
   */
  getInDegree(nodeId: string): number {
    return this.reverseAdjacencyList.get(nodeId)?.size || 0;
  }

  /**
   * Get total degree of a node
   */
  getDegree(nodeId: string): number {
    return this.getOutDegree(nodeId) + this.getInDegree(nodeId);
  }

  // ============ Causal Queries ============
  // All queries follow only the edges allowed by TraversalOptions. By default
  // that excludes `correlates_with`: an association is not a causal link, so
  // it must not make a node a "cause", an "ancestor" or a step on a path.

  private allowedOutEdges(nodeId: string, allowed: EdgePredicate): CausalEdge[] {
    return this.getConnectedEdges(nodeId).filter((e) => e.source === nodeId && allowed(e));
  }

  private allowedInEdges(nodeId: string, allowed: EdgePredicate): CausalEdge[] {
    return this.getConnectedEdges(nodeId).filter((e) => e.target === nodeId && allowed(e));
  }

  private allowedOutNeighbors(nodeId: string, allowed: EdgePredicate): string[] {
    return [...new Set(this.allowedOutEdges(nodeId, allowed).map((e) => e.target))];
  }

  private allowedInNeighbors(nodeId: string, allowed: EdgePredicate): string[] {
    return [...new Set(this.allowedInEdges(nodeId, allowed).map((e) => e.source))];
  }

  private toNodes(ids: Iterable<string>): CausalNode[] {
    return [...ids].map((id) => this.nodes.get(id)).filter((n): n is CausalNode => n !== undefined);
  }

  private reachable(nodeId: string, step: (id: string) => string[]): Set<string> {
    const visited = new Set<string>();
    const queue = step(nodeId);
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const next of step(current)) if (!visited.has(next)) queue.push(next);
    }
    visited.delete(nodeId); // a cycle back to the start does not make a node its own cause
    return visited;
  }

  /** Direct causes: sources of allowed edges pointing to this node. */
  findCauses(nodeId: string, options?: TraversalOptions): CausalNode[] {
    return this.toNodes(this.allowedInNeighbors(nodeId, edgePredicate(options)));
  }

  /** Direct effects: targets of allowed edges leaving this node. */
  findEffects(nodeId: string, options?: TraversalOptions): CausalNode[] {
    return this.toNodes(this.allowedOutNeighbors(nodeId, edgePredicate(options)));
  }

  /** All upstream nodes through allowed edges. */
  findAllAncestors(nodeId: string, options?: TraversalOptions): CausalNode[] {
    const allowed = edgePredicate(options);
    return this.toNodes(this.reachable(nodeId, (id) => this.allowedInNeighbors(id, allowed)));
  }

  /** All downstream nodes through allowed edges. */
  findAllDescendants(nodeId: string, options?: TraversalOptions): CausalNode[] {
    const allowed = edgePredicate(options);
    return this.toNodes(this.reachable(nodeId, (id) => this.allowedOutNeighbors(id, allowed)));
  }

  /** Shortest directed path through allowed edges (BFS), as node ids. */
  findShortestPath(fromId: string, toId: string, options?: TraversalOptions): string[] | null {
    if (!this.hasNode(fromId) || !this.hasNode(toId)) return null;
    if (fromId === toId) return [fromId];

    const allowed = edgePredicate(options);
    const previous = new Map<string, string>([[fromId, fromId]]);
    const queue = [fromId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const next of this.allowedOutNeighbors(current, allowed)) {
        if (previous.has(next)) continue;
        previous.set(next, current);
        if (next === toId) {
          const path = [toId];
          while (path[0] !== fromId) path.unshift(previous.get(path[0])!);
          return path;
        }
        queue.push(next);
      }
    }
    return null;
  }

  /**
   * Simple directed paths through allowed edges, shortest first.
   * maxDepth bounds the number of nodes on a path; maxPaths bounds the result
   * and maxSteps the work, since the number of paths grows exponentially with
   * graph density.
   */
  findCausalPaths(
    fromId: string,
    toId: string,
    maxDepth: number = 10,
    options?: TraversalOptions & { maxPaths?: number; maxSteps?: number }
  ): string[][] {
    return this.searchCausalPaths(fromId, toId, maxDepth, options).paths;
  }

  /**
   * findCausalPaths, plus whether the search stopped early (maxPaths paths
   * found, or maxSteps steps spent) so that more paths may exist.
   */
  searchCausalPaths(
    fromId: string,
    toId: string,
    maxDepth: number = 10,
    options?: TraversalOptions & { maxPaths?: number; maxSteps?: number }
  ): { paths: string[][]; truncated: boolean } {
    if (!this.hasNode(fromId) || !this.hasNode(toId)) return { paths: [], truncated: false };
    if (fromId === toId) return { paths: [[fromId]], truncated: false };

    const allowed = edgePredicate(options);
    const maxPaths = options?.maxPaths ?? 200;
    const maxSteps = options?.maxSteps ?? 200_000;
    const maxEdges = maxDepth - 1;

    // Simple paths can be exponential in number. Paths are produced by
    // increasing length (iterative deepening), pruned with each node's distance
    // to the target, and the search stops after maxPaths paths or maxSteps
    // steps: a dense graph cannot freeze the page, and a truncated result
    // still holds the most direct paths.
    const distToTarget = new Map<string, number>([[toId, 0]]);
    const queue = [toId];
    while (queue.length > 0) {
      const node = queue.shift()!;
      const d = distToTarget.get(node)!;
      for (const parent of this.allowedInNeighbors(node, allowed)) {
        if (!distToTarget.has(parent)) {
          distToTarget.set(parent, d + 1);
          queue.push(parent);
        }
      }
    }
    const shortest = distToTarget.get(fromId);
    if (shortest === undefined) return { paths: [], truncated: false };

    const paths: string[][] = [];
    let steps = 0;
    // One path past the limit tells a result cut short from one with exactly
    // maxPaths paths
    const wanted = maxPaths + 1;

    // Collect the simple paths of exactly `length` edges
    const dfs = (current: string, path: string[], onPath: Set<string>, length: number) => {
      if (paths.length >= wanted || ++steps > maxSteps) return;
      const used = path.length - 1;
      if (current === toId) {
        if (used === length) paths.push([...path]);
        return;
      }
      for (const next of this.allowedOutNeighbors(current, allowed)) {
        const remaining = distToTarget.get(next);
        if (remaining === undefined || onPath.has(next)) continue;
        if (used + 1 + remaining > length) continue;
        onPath.add(next);
        path.push(next);
        dfs(next, path, onPath, length);
        path.pop();
        onPath.delete(next);
      }
    };

    for (let length = shortest; length <= maxEdges; length++) {
      if (paths.length >= wanted || steps > maxSteps) break;
      dfs(fromId, [fromId], new Set<string>([fromId]), length);
    }

    return { paths: paths.slice(0, maxPaths), truncated: paths.length > maxPaths || steps > maxSteps };
  }

  /** Ancestors with no allowed incoming edge. */
  findRootCauses(nodeId: string, options?: TraversalOptions): CausalNode[] {
    const allowed = edgePredicate(options);
    return this.findAllAncestors(nodeId, options).filter(
      (node) => this.allowedInEdges(node.id, allowed).length === 0
    );
  }

  /** Descendants with no allowed outgoing edge. */
  findUltimateEffects(nodeId: string, options?: TraversalOptions): CausalNode[] {
    const allowed = edgePredicate(options);
    return this.findAllDescendants(nodeId, options).filter(
      (node) => this.allowedOutEdges(node.id, allowed).length === 0
    );
  }

  /**
   * Relations and polarity along a path of node ids. A step whose allowed
   * edges disagree in sign (e.g. both `increases` and `decreases`), or that
   * only has unsigned relations (`modulates`, `mediates`), has unknown sign,
   * and so does the whole path.
   */
  explainPath(path: string[], options?: TraversalOptions): PathExplanation {
    const allowed = edgePredicate(options);
    const steps: PathStep[] = [];
    for (let i = 0; i < path.length - 1; i++) {
      const edges = this.allowedOutEdges(path[i], allowed).filter((e) => e.target === path[i + 1]);
      const sign = stepSign(edges);
      steps.push({
        from: path[i],
        to: path[i + 1],
        relations: edges.map((e) => e.relationType),
        polarity: signToPolarity(sign),
      });
    }
    const polarity = signToPolarity(
      chainSign(steps.map((s) => (s.polarity === 'positive' ? 1 : s.polarity === 'negative' ? -1 : 0)))
    );
    return { path, steps, polarity };
  }

  // ============ Triangle Detection (for Geometric Transformer) ============

  /**
   * Find all triangles in the graph
   * A triangle is three nodes A, B, C where edges exist: A->B, B->C, A->C (or any cycle)
   */
  findTriangles(): [string, string, string][] {
    const triangles: [string, string, string][] = [];
    const nodeIds = Array.from(this.nodes.keys());

    // For each node A
    for (const a of nodeIds) {
      const neighborsA = this.getAllNeighbors(a);

      // For each neighbor B of A
      for (const b of neighborsA) {
        if (b <= a) continue; // Avoid duplicates

        const neighborsB = this.getAllNeighbors(b);

        // Find common neighbors (forming triangle)
        for (const c of neighborsB) {
          if (c <= b) continue; // Avoid duplicates

          // Check if A and C are connected
          if (this.areConnected(a, c)) {
            triangles.push([a, b, c]);
          }
        }
      }
    }

    return triangles;
  }

  /**
   * Check if two nodes are connected (in either direction)
   */
  areConnected(nodeA: string, nodeB: string): boolean {
    const outA = this.adjacencyList.get(nodeA);
    const outB = this.adjacencyList.get(nodeB);
    return (outA?.has(nodeB) || outB?.has(nodeA)) ?? false;
  }

  /**
   * Build simplicial complex for Geometric Transformer
   */
  toSimplicialComplex(): SimplicialComplex {
    return {
      vertices: this.getAllNodes(),
      edges: this.getAllEdges(),
      triangles: this.findTriangles(),
    };
  }

  // ============ Graph Metrics ============

  /**
   * Compute graph statistics
   */
  getStats(): GraphStats {
    const nodes = this.getAllNodes();
    const edges = this.getAllEdges();
    const triangles = this.findTriangles();

    // Count relation types
    const relationTypeCounts = {} as Record<RelationType, number>;
    for (const edge of edges) {
      relationTypeCounts[edge.relationType] =
        (relationTypeCounts[edge.relationType] || 0) + 1;
    }

    // Get unique domains
    const domains = [...new Set(nodes.map(n => n.domain).filter(Boolean))] as string[];

    // Calculate average degree
    const totalDegree = nodes.reduce((sum, n) => sum + this.getDegree(n.id), 0);
    const avgDegree = nodes.length > 0 ? totalDegree / nodes.length : 0;

    // Calculate density: E / (V * (V-1)) for directed graph
    const maxEdges = nodes.length * (nodes.length - 1);
    const density = maxEdges > 0 ? edges.length / maxEdges : 0;

    // Find hub nodes (top 10 by degree)
    const hubNodes = nodes
      .map(n => ({ id: n.id, label: n.label, degree: this.getDegree(n.id) }))
      .sort((a, b) => b.degree - a.degree)
      .slice(0, 10);

    return {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      triangleCount: triangles.length,
      domains,
      relationTypeCounts,
      avgDegree,
      density,
      hubNodes,
    };
  }

  // ============ Graph Analytics ============

  /**
   * Calculate PageRank scores for all nodes
   * @param damping - Damping factor (default 0.85)
   * @param iterations - Number of iterations (default 20)
   */
  calculatePageRank(damping: number = 0.85, iterations: number = 20): Map<string, number> {
    const nodes = this.getAllNodes();
    const n = nodes.length;
    if (n === 0) return new Map();

    // Initialize PageRank scores
    const pr = new Map<string, number>();
    const initialScore = 1 / n;
    for (const node of nodes) {
      pr.set(node.id, initialScore);
    }

    // Iteratively update scores
    for (let i = 0; i < iterations; i++) {
      const newPr = new Map<string, number>();

      // Nodes without out-links spread their score uniformly; without this the
      // total mass leaks away and scores no longer sum to 1.
      let danglingMass = 0;
      for (const node of nodes) {
        if (this.getOutDegree(node.id) === 0) danglingMass += pr.get(node.id) || 0;
      }

      for (const node of nodes) {
        let incomingScore = danglingMass / n;

        // Sum contributions from incoming edges
        for (const sourceId of this.getInNeighbors(node.id)) {
          const sourceOutDegree = this.getOutDegree(sourceId);
          if (sourceOutDegree > 0) {
            incomingScore += (pr.get(sourceId) || 0) / sourceOutDegree;
          }
        }

        // Apply damping factor
        newPr.set(node.id, (1 - damping) / n + damping * incomingScore);
      }

      // Update scores
      for (const [id, score] of newPr) {
        pr.set(id, score);
      }
    }

    return pr;
  }

  /**
   * Calculate betweenness centrality for all nodes
   * Measures how often a node appears on shortest paths between other nodes
   */
  calculateBetweennessCentrality(): Map<string, number> {
    const nodes = this.getAllNodes();
    const centrality = new Map<string, number>();

    // Initialize to 0
    for (const node of nodes) {
      centrality.set(node.id, 0);
    }

    // For each pair of nodes, find shortest paths and count intermediaries
    for (const source of nodes) {
      // BFS to find all shortest paths from source
      const dist = new Map<string, number>();
      const paths = new Map<string, number>(); // Number of shortest paths to each node
      const pred = new Map<string, string[]>(); // Predecessors on shortest paths

      dist.set(source.id, 0);
      paths.set(source.id, 1);

      const queue: string[] = [source.id];
      const stack: string[] = [];

      while (queue.length > 0) {
        const v = queue.shift()!;
        stack.push(v);

        for (const w of this.getOutNeighbors(v)) {
          // First time seeing w
          if (!dist.has(w)) {
            dist.set(w, dist.get(v)! + 1);
            queue.push(w);
          }

          // Shortest path to w via v
          if (dist.get(w) === dist.get(v)! + 1) {
            paths.set(w, (paths.get(w) || 0) + (paths.get(v) || 0));
            if (!pred.has(w)) pred.set(w, []);
            pred.get(w)!.push(v);
          }
        }
      }

      // Accumulate dependencies
      const delta = new Map<string, number>();
      for (const node of nodes) {
        delta.set(node.id, 0);
      }

      while (stack.length > 0) {
        const w = stack.pop()!;
        for (const v of pred.get(w) || []) {
          const contribution = (paths.get(v) || 0) / (paths.get(w) || 1) * (1 + (delta.get(w) || 0));
          delta.set(v, (delta.get(v) || 0) + contribution);
        }
        if (w !== source.id) {
          centrality.set(w, (centrality.get(w) || 0) + (delta.get(w) || 0));
        }
      }
    }

    // Normalize (for directed graph)
    const n = nodes.length;
    if (n > 2) {
      const factor = 1 / ((n - 1) * (n - 2));
      for (const [id, value] of centrality) {
        centrality.set(id, value * factor);
      }
    }

    return centrality;
  }

  /**
   * Calculate closeness centrality for all nodes
   * Measures how close a node is to all other reachable nodes
   */
  calculateClosenessCentrality(): Map<string, number> {
    const nodes = this.getAllNodes();
    const centrality = new Map<string, number>();

    for (const source of nodes) {
      // BFS to find distances to all reachable nodes
      const dist = new Map<string, number>();
      dist.set(source.id, 0);

      const queue: string[] = [source.id];

      while (queue.length > 0) {
        const v = queue.shift()!;
        for (const w of this.getOutNeighbors(v)) {
          if (!dist.has(w)) {
            dist.set(w, dist.get(v)! + 1);
            queue.push(w);
          }
        }
      }

      // Calculate closeness (sum of distances to reachable nodes)
      const reachable = dist.size - 1; // Exclude self
      if (reachable > 0) {
        let totalDist = 0;
        for (const [id, d] of dist) {
          if (id !== source.id) {
            totalDist += d;
          }
        }
        // Normalized closeness: (reachable / (n-1)) * (reachable / totalDist)
        const n = nodes.length;
        centrality.set(source.id, reachable > 0 ? (reachable / (n - 1)) * (reachable / totalDist) : 0);
      } else {
        centrality.set(source.id, 0);
      }
    }

    return centrality;
  }

  /**
   * Find connected components (treating graph as undirected)
   */
  findConnectedComponents(): CausalNode[][] {
    const visited = new Set<string>();
    const components: CausalNode[][] = [];

    for (const node of this.getAllNodes()) {
      if (visited.has(node.id)) continue;

      const component: CausalNode[] = [];
      const queue = [node.id];

      while (queue.length > 0) {
        const current = queue.shift()!;
        if (visited.has(current)) continue;
        visited.add(current);

        const currentNode = this.nodes.get(current);
        if (currentNode) component.push(currentNode);

        // Add all neighbors (both directions)
        for (const neighbor of this.getAllNeighbors(current)) {
          if (!visited.has(neighbor)) {
            queue.push(neighbor);
          }
        }
      }

      if (component.length > 0) {
        components.push(component);
      }
    }

    return components;
  }

  /**
   * Find strongly connected components using Tarjan's algorithm
   */
  findStronglyConnectedComponents(): CausalNode[][] {
    const nodes = this.getAllNodes();
    const index = new Map<string, number>();
    const lowlink = new Map<string, number>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    const sccs: CausalNode[][] = [];
    let currentIndex = 0;

    const strongconnect = (nodeId: string) => {
      index.set(nodeId, currentIndex);
      lowlink.set(nodeId, currentIndex);
      currentIndex++;
      stack.push(nodeId);
      onStack.add(nodeId);

      for (const neighbor of this.getOutNeighbors(nodeId)) {
        if (!index.has(neighbor)) {
          strongconnect(neighbor);
          lowlink.set(nodeId, Math.min(lowlink.get(nodeId)!, lowlink.get(neighbor)!));
        } else if (onStack.has(neighbor)) {
          lowlink.set(nodeId, Math.min(lowlink.get(nodeId)!, index.get(neighbor)!));
        }
      }

      // If nodeId is a root node, pop the stack and generate an SCC
      if (lowlink.get(nodeId) === index.get(nodeId)) {
        const scc: CausalNode[] = [];
        let w: string;
        do {
          w = stack.pop()!;
          onStack.delete(w);
          const node = this.nodes.get(w);
          if (node) scc.push(node);
        } while (w !== nodeId);
        sccs.push(scc);
      }
    };

    for (const node of nodes) {
      if (!index.has(node.id)) {
        strongconnect(node.id);
      }
    }

    return sccs;
  }

  /**
   * Detect communities using Label Propagation Algorithm (LPA)
   * Nodes adopt the label that most of their neighbors have
   * @param maxIterations - Maximum iterations (default 100)
   */
  detectCommunities(maxIterations: number = 100, seed: number = 42): Community[] {
    // Sorted ids and a seeded shuffle make the result the same for the same
    // graph, so communities (and their colours) do not change on recompute.
    const byId = (a: CausalNode, b: CausalNode) => {
      if (a.id === b.id) return 0;
      return a.id < b.id ? -1 : 1;
    };
    const nodes = [...this.getAllNodes()].sort(byId);
    if (nodes.length === 0) return [];
    const random = mulberry32(seed);

    // Initialize: each node in its own community
    const labels = new Map<string, number>();
    nodes.forEach((node, i) => labels.set(node.id, i));

    // Iterate until convergence or max iterations
    let changed = true;
    let iteration = 0;

    while (changed && iteration < maxIterations) {
      changed = false;
      iteration++;

      // Process nodes in a (seeded) random order for better convergence.
      // Fisher-Yates: sorting with a random comparator is biased.
      const shuffledNodes = [...nodes];
      for (let i = shuffledNodes.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [shuffledNodes[i], shuffledNodes[j]] = [shuffledNodes[j], shuffledNodes[i]];
      }

      for (const node of shuffledNodes) {
        const neighbors = this.getAllNeighbors(node.id);
        if (neighbors.length === 0) continue;

        // Count label frequencies among neighbors
        const labelCounts = new Map<number, number>();
        for (const neighborId of neighbors) {
          const label = labels.get(neighborId)!;
          labelCounts.set(label, (labelCounts.get(label) || 0) + 1);
        }

        // Find the most frequent label. On a tie, keep the current label if it
        // is among the best (avoids oscillation), else take the smallest.
        const currentLabel = labels.get(node.id)!;
        let maxCount = 0;
        for (const count of labelCounts.values()) maxCount = Math.max(maxCount, count);
        let maxLabel = currentLabel;
        if (labelCounts.get(currentLabel) !== maxCount) {
          maxLabel = Infinity;
          for (const [label, count] of labelCounts) {
            if (count === maxCount && label < maxLabel) maxLabel = label;
          }
        }

        // Update label if different
        if (maxLabel !== labels.get(node.id)) {
          labels.set(node.id, maxLabel);
          changed = true;
        }
      }
    }

    // Group nodes by their final labels
    const communityMap = new Map<number, string[]>();
    for (const [nodeId, label] of labels) {
      if (!communityMap.has(label)) {
        communityMap.set(label, []);
      }
      communityMap.get(label)!.push(nodeId);
    }

    // Convert to Community objects and calculate density
    const communities: Community[] = [];
    let communityId = 0;

    for (const [, nodeIds] of communityMap) {
      if (nodeIds.length < 1) continue;

      // Calculate internal density
      let internalEdges = 0;
      const nodeSet = new Set(nodeIds);
      for (const nodeId of nodeIds) {
        for (const neighbor of this.getAllNeighbors(nodeId)) {
          if (nodeSet.has(neighbor)) {
            internalEdges++;
          }
        }
      }
      // Each edge counted twice (from both endpoints), and for directed graph
      internalEdges = Math.floor(internalEdges / 2);

      const maxEdges = nodeIds.length * (nodeIds.length - 1) / 2;
      const density = maxEdges > 0 ? internalEdges / maxEdges : 1;

      // Generate a label from the most central node
      const centralNode = nodeIds
        .map(id => ({ id, degree: this.getDegree(id) }))
        .sort((a, b) => b.degree - a.degree)[0];
      const labelNode = this.getNode(centralNode.id);

      communities.push({
        id: communityId++,
        nodes: nodeIds,
        size: nodeIds.length,
        density,
        label: labelNode?.label || `Community ${communityId}`,
      });
    }

    // Sort by size descending
    return communities.sort((a, b) => b.size - a.size);
  }

  /**
   * Calculate modularity of a community partition
   * Higher modularity indicates better community structure
   */
  calculateModularity(communities: Community[]): number {
    const m = this.edges.size; // Total edges
    if (m === 0) return 0;

    let modularity = 0;

    for (const community of communities) {
      const nodeSet = new Set(community.nodes);

      for (const nodeI of community.nodes) {
        for (const nodeJ of community.nodes) {
          // Actual edge
          const aij = this.areConnected(nodeI, nodeJ) ? 1 : 0;

          // Expected edges (degree product / 2m)
          const ki = this.getDegree(nodeI);
          const kj = this.getDegree(nodeJ);
          const expected = (ki * kj) / (2 * m);

          modularity += aij - expected;
        }
      }
    }

    return modularity / (2 * m);
  }

  /**
   * Get comprehensive analytics for the graph
   */
  getAnalytics(): GraphAnalytics {
    const communities = this.detectCommunities();
    return {
      pageRank: this.calculatePageRank(),
      betweenness: this.calculateBetweennessCentrality(),
      closeness: this.calculateClosenessCentrality(),
      connectedComponents: this.findConnectedComponents().map(c => c.map(n => n.id)),
      stronglyConnectedComponents: this.findStronglyConnectedComponents().map(c => c.map(n => n.id)),
      communities,
    };
  }

  // ============ Domain Operations ============

  /**
   * Get all nodes in a specific domain
   */
  getNodesByDomain(domain: string): CausalNode[] {
    return this.getAllNodes().filter(n => n.domain === domain);
  }

  /**
   * Get subgraph for a specific domain
   */
  getSubgraphByDomain(domain: string): CausalGraph {
    const subgraph = new CausalGraph();
    const domainNodeIds = new Set<string>();

    // Add domain nodes
    for (const node of this.getNodesByDomain(domain)) {
      subgraph.addNode(node);
      domainNodeIds.add(node.id);
    }

    // Add edges within domain
    for (const edge of this.getAllEdges()) {
      if (domainNodeIds.has(edge.source) && domainNodeIds.has(edge.target)) {
        subgraph.addEdge(edge);
      }
    }

    return subgraph;
  }

  // ============ Serialization ============

  /**
   * Serialize graph to JSON-compatible object
   */
  serialize(): SerializedGraph {
    const stats = this.getStats();
    return {
      version: '1.0.0',
      nodes: this.getAllNodes(),
      edges: this.getAllEdges(),
      metadata: {
        createdAt: new Date().toISOString(),
        nodeCount: stats.nodeCount,
        edgeCount: stats.edgeCount,
        domains: stats.domains,
      },
    };
  }

  /**
   * Deserialize from JSON object
   */
  static deserialize(data: SerializedGraph): CausalGraph {
    const graph = new CausalGraph();

    // Add nodes first
    for (const node of data.nodes) {
      graph.addNode(node);
    }

    // Then add edges
    for (const edge of data.edges) {
      graph.addEdge(edge);
    }

    return graph;
  }

  /**
   * Export to simple data format
   */
  toData(): CausalGraphData {
    return {
      nodes: this.getAllNodes(),
      edges: this.getAllEdges(),
    };
  }

  /**
   * Import from simple data format
   */
  static fromData(data: CausalGraphData): CausalGraph {
    const graph = new CausalGraph();
    for (const node of data.nodes) {
      graph.addNode(node);
    }
    for (const edge of data.edges) {
      graph.addEdge(edge);
    }
    return graph;
  }

  // ============ Utility Methods ============

  /**
   * Clear the entire graph
   */
  clear(): void {
    this.nodes.clear();
    this.edges.clear();
    this.adjacencyList.clear();
    this.reverseAdjacencyList.clear();
    this.edgeIndex.clear();
  }

  /**
   * Return a new reference that shares this graph's storage, in O(1).
   * State stores call it after a mutation so that subscribers and memos keyed
   * on the graph reference see the change (Immer cannot track class
   * instances). The previous reference stays usable and sees the same data.
   */
  withNewIdentity(): CausalGraph {
    return Object.assign(Object.create(CausalGraph.prototype), this) as CausalGraph;
  }

  /**
   * Clone the graph
   */
  clone(): CausalGraph {
    return CausalGraph.deserialize(this.serialize());
  }

  /**
   * Merge another graph into this one
   */
  merge(other: CausalGraph): void {
    for (const node of other.getAllNodes()) {
      if (!this.hasNode(node.id)) {
        this.addNode(node);
      }
    }
    for (const edge of other.getAllEdges()) {
      if (!this.hasEdge(edge.id)) {
        try {
          this.addEdge(edge);
        } catch {
          // Skip edges with missing nodes
        }
      }
    }
  }

  /**
   * Get nodes filtered by predicate
   */
  filterNodes(predicate: (node: CausalNode) => boolean): CausalNode[] {
    return this.getAllNodes().filter(predicate);
  }

  /**
   * Get edges filtered by predicate
   */
  filterEdges(predicate: (edge: CausalEdge) => boolean): CausalEdge[] {
    return this.getAllEdges().filter(predicate);
  }

  /**
   * Get edges by relation type
   */
  getEdgesByRelationType(relationType: RelationType): CausalEdge[] {
    return this.filterEdges(e => e.relationType === relationType);
  }
}

/**
 * Create a new CausalGraph instance
 */
export function createCausalGraph(): CausalGraph {
  return new CausalGraph();
}

/**
 * Generate a unique edge ID from source, target, and relation
 */
export function generateEdgeId(
  source: string,
  target: string,
  relationType: RelationType
): string {
  return `${source}--${relationType}-->${target}`;
}

/**
 * Normalize concept name for matching
 */
export function normalizeConceptName(name: string): string {
  return name.toLowerCase().trim().replace(/\s+/g, ' ');
}
