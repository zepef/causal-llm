import { describe, expect, it } from 'vitest';
import { CausalGraph, generateEdgeId, normalizeConceptName } from '@/lib/graph/CausalGraph';
import type { CausalEdge, RelationType } from '@/types/graph';

function graphOf(edges: Array<[string, RelationType, string]>, extraNodes: string[] = []): CausalGraph {
  const g = new CausalGraph();
  const ids = new Set([...extraNodes, ...edges.flatMap(([s, , t]) => [s, t])]);
  for (const id of ids) g.addNode({ id, label: id.toUpperCase(), type: 'concept' });
  for (const [source, relationType, target] of edges) {
    g.addEdge({ id: generateEdgeId(source, target, relationType), source, target, relationType });
  }
  return g;
}

const ids = (nodes: Array<{ id: string }>) => nodes.map((n) => n.id).sort();

describe('CausalGraph: nodes and edges', () => {
  it('rejects duplicate nodes, duplicate edges and dangling edges', () => {
    const g = graphOf([['a', 'causes', 'b']]);
    expect(() => g.addNode({ id: 'a', label: 'A', type: 'concept' })).toThrow(/already exists/);
    expect(() =>
      g.addEdge({ id: generateEdgeId('a', 'b', 'causes'), source: 'a', target: 'b', relationType: 'causes' })
    ).toThrow(/already exists/);
    expect(() => g.addEdge({ id: 'x', source: 'a', target: 'zzz', relationType: 'causes' })).toThrow(/not found/);
  });

  it('keeps adjacency while another relation still links the same pair', () => {
    const g = graphOf([
      ['a', 'causes', 'b'],
      ['a', 'increases', 'b'],
    ]);
    g.removeEdge(generateEdgeId('a', 'b', 'causes'));

    expect(g.getOutNeighbors('a')).toEqual(['b']);
    expect(g.getInNeighbors('b')).toEqual(['a']);
    expect(g.findShortestPath('a', 'b')).toEqual(['a', 'b']);

    g.removeEdge(generateEdgeId('a', 'b', 'increases'));
    expect(g.getOutNeighbors('a')).toEqual([]);
    expect(g.getInNeighbors('b')).toEqual([]);
    expect(g.findShortestPath('a', 'b')).toBeNull();
  });

  it('removing a node removes its edges in both directions', () => {
    const g = graphOf([
      ['a', 'causes', 'b'],
      ['b', 'causes', 'c'],
      ['c', 'causes', 'a'],
    ]);
    g.removeNode('b');
    expect(g.getNodeCount()).toBe(2);
    expect(g.getAllEdges().map((e) => e.id)).toEqual([generateEdgeId('c', 'a', 'causes')]);
    expect(g.getOutNeighbors('a')).toEqual([]);
  });

  it('updateEdge cannot rewire source or target', () => {
    const g = graphOf([['a', 'causes', 'b']]);
    const id = generateEdgeId('a', 'b', 'causes');
    g.updateEdge(id, { source: 'b', target: 'a', confidence: 0.4 } as Partial<CausalEdge>);
    expect(g.getEdge(id)).toMatchObject({ source: 'a', target: 'b', confidence: 0.4 });
  });

  it('serializes and deserializes losslessly', () => {
    const g = graphOf([
      ['a', 'causes', 'b'],
      ['b', 'prevents', 'c'],
    ]);
    const copy = CausalGraph.deserialize(JSON.parse(JSON.stringify(g.serialize())));
    expect(copy.toData()).toEqual(g.toData());
  });
});

describe('CausalGraph: causal queries', () => {
  //   a → b → d
  //   a → c → d → e
  const g = graphOf([
    ['a', 'causes', 'b'],
    ['a', 'causes', 'c'],
    ['b', 'causes', 'd'],
    ['c', 'causes', 'd'],
    ['d', 'causes', 'e'],
  ]);

  it('finds direct causes and effects', () => {
    expect(ids(g.findCauses('d'))).toEqual(['b', 'c']);
    expect(ids(g.findEffects('a'))).toEqual(['b', 'c']);
  });

  it('finds ancestors, descendants, roots and leaves', () => {
    expect(ids(g.findAllAncestors('e'))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(g.findAllDescendants('b'))).toEqual(['d', 'e']);
    expect(ids(g.findRootCauses('e'))).toEqual(['a']);
    expect(ids(g.findUltimateEffects('a'))).toEqual(['e']);
  });

  it('follows edge direction for paths', () => {
    expect(g.findShortestPath('a', 'e')).toHaveLength(4);
    expect(g.findShortestPath('e', 'a')).toBeNull();
    expect(g.findCausalPaths('a', 'e').map((p) => p.join('')).sort()).toEqual(['abde', 'acde']);
    expect(g.findCausalPaths('a', 'e', 2)).toEqual([]);
  });
});

describe('CausalGraph: structure and analytics', () => {
  it('finds each triangle once, regardless of edge direction', () => {
    const g = graphOf([
      ['a', 'causes', 'b'],
      ['b', 'causes', 'c'],
      ['c', 'causes', 'a'],
      ['c', 'causes', 'd'],
    ]);
    expect(g.findTriangles()).toEqual([['a', 'b', 'c']]);
    expect(g.toSimplicialComplex().triangles).toHaveLength(1);
  });

  it('computes density and hub nodes', () => {
    const g = graphOf([
      ['a', 'causes', 'b'],
      ['a', 'causes', 'c'],
    ]);
    const stats = g.getStats();
    expect(stats.density).toBeCloseTo(2 / 6);
    expect(stats.hubNodes[0]).toMatchObject({ id: 'a', degree: 2 });
    expect(stats.relationTypeCounts.causes).toBe(2);
  });

  it('PageRank is a probability distribution even with dangling nodes', () => {
    const g = graphOf([
      ['a', 'causes', 'b'],
      ['a', 'causes', 'c'],
      ['b', 'causes', 'c'],
    ]); // c has no out-links
    const pr = g.calculatePageRank(0.85, 100);
    const total = [...pr.values()].reduce((sum, v) => sum + v, 0);
    expect(total).toBeCloseTo(1, 6);
    expect(pr.get('c')!).toBeGreaterThan(pr.get('b')!);
    expect(pr.get('b')!).toBeGreaterThan(pr.get('a')!);
  });

  it('betweenness is highest on the bridge node', () => {
    const g = graphOf([
      ['a', 'causes', 'b'],
      ['b', 'causes', 'c'],
    ]);
    const bc = g.calculateBetweennessCentrality();
    expect(bc.get('b')).toBeCloseTo(1 / 2); // 1 path through b, normalized by (n-1)(n-2)
    expect(bc.get('a')).toBe(0);
    expect(bc.get('c')).toBe(0);
  });

  it('finds weakly and strongly connected components', () => {
    const g = graphOf(
      [
        ['a', 'causes', 'b'],
        ['b', 'causes', 'a'],
        ['b', 'causes', 'c'],
      ],
      ['lonely']
    );
    expect(g.findConnectedComponents().map((c) => ids(c)).sort()).toEqual([['a', 'b', 'c'], ['lonely']]);
    expect(
      g
        .findStronglyConnectedComponents()
        .map((c) => ids(c).join(','))
        .sort()
    ).toEqual(['a,b', 'c', 'lonely']);
  });

  it('separates two disconnected cliques into communities with positive modularity', () => {
    const g = graphOf([
      ['a1', 'causes', 'a2'],
      ['a2', 'causes', 'a3'],
      ['a3', 'causes', 'a1'],
      ['b1', 'causes', 'b2'],
      ['b2', 'causes', 'b3'],
      ['b3', 'causes', 'b1'],
    ]);
    const communities = g.detectCommunities();
    expect(communities.map((c) => [...c.nodes].sort()).sort()).toEqual([
      ['a1', 'a2', 'a3'],
      ['b1', 'b2', 'b3'],
    ]);
    expect(g.calculateModularity(communities)).toBeCloseTo(0.5);
  });

  it('extracts a domain subgraph with only internal edges', () => {
    const g = new CausalGraph();
    g.addNode({ id: 'x', label: 'X', type: 'concept', domain: 'bio' });
    g.addNode({ id: 'y', label: 'Y', type: 'concept', domain: 'bio' });
    g.addNode({ id: 'z', label: 'Z', type: 'concept', domain: 'eco' });
    g.addEdge({ id: 'xy', source: 'x', target: 'y', relationType: 'causes' });
    g.addEdge({ id: 'yz', source: 'y', target: 'z', relationType: 'causes' });
    const sub = g.getSubgraphByDomain('bio');
    expect(sub.getNodeCount()).toBe(2);
    expect(sub.getAllEdges().map((e) => e.id)).toEqual(['xy']);
  });
});

describe('helpers', () => {
  it('normalizes concept names for matching', () => {
    expect(normalizeConceptName('  Global   Warming ')).toBe('global warming');
  });
});
