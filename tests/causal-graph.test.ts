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

describe('CausalGraph: relation-aware queries', () => {
  // smoking -increases-> tar -increases-> cancer
  // exercise -decreases-> weight -increases-> diabetes
  // ice_cream -correlates_with-> drowning ; heat -causes-> ice_cream, heat -causes-> drowning
  const g = graphOf([
    ['smoking', 'increases', 'tar'],
    ['tar', 'increases', 'cancer'],
    ['exercise', 'decreases', 'weight'],
    ['weight', 'increases', 'diabetes'],
    ['heat', 'causes', 'ice_cream'],
    ['heat', 'causes', 'drowning'],
    ['ice_cream', 'correlates_with', 'drowning'],
  ]);

  it('does not treat correlations as causes by default', () => {
    expect(ids(g.findCauses('drowning'))).toEqual(['heat']);
    expect(ids(g.findAllAncestors('drowning'))).toEqual(['heat']);
    expect(g.findShortestPath('ice_cream', 'drowning')).toBeNull();
    expect(ids(g.findRootCauses('drowning'))).toEqual(['heat']);
  });

  it('follows correlations when asked to', () => {
    const all = { relations: ['causes', 'correlates_with'] as RelationType[] };
    expect(ids(g.findCauses('drowning', all))).toEqual(['heat', 'ice_cream']);
    expect(g.findShortestPath('ice_cream', 'drowning', all)).toEqual(['ice_cream', 'drowning']);
    // ice_cream is a leaf once correlations are ignored
    expect(ids(g.findUltimateEffects('heat'))).toEqual(['drowning', 'ice_cream']);
    expect(ids(g.findUltimateEffects('heat', all))).toEqual(['drowning']);
  });

  it('filters by relation type and confidence', () => {
    const h = new CausalGraph();
    for (const id of ['a', 'b', 'c']) h.addNode({ id, label: id, type: 'concept' });
    h.addEdge({ id: 'ab', source: 'a', target: 'b', relationType: 'causes', confidence: 0.9 });
    h.addEdge({ id: 'bc', source: 'b', target: 'c', relationType: 'enables', confidence: 0.3 });

    expect(ids(h.findAllDescendants('a'))).toEqual(['b', 'c']);
    expect(ids(h.findAllDescendants('a', { minConfidence: 0.5 }))).toEqual(['b']);
    expect(ids(h.findAllDescendants('a', { relations: ['enables'] }))).toEqual([]);
  });

  it('chains polarity along paths', () => {
    expect(g.explainPath(['smoking', 'tar', 'cancer']).polarity).toBe('positive');
    const exercise = g.explainPath(['exercise', 'weight', 'diabetes']);
    expect(exercise.polarity).toBe('negative');
    expect(exercise.steps.map((s) => s.relations)).toEqual([['decreases'], ['increases']]);
  });

  it('marks unsigned or conflicting steps as unknown', () => {
    const h = graphOf([
      ['a', 'modulates', 'b'],
      ['b', 'increases', 'c'],
      ['x', 'increases', 'y'],
      ['x', 'decreases', 'y'],
      ['p', 'prevents', 'q'],
      ['q', 'inhibits', 'r'],
    ]);
    expect(h.explainPath(['a', 'b', 'c']).polarity).toBe('unknown');
    expect(h.explainPath(['x', 'y']).polarity).toBe('unknown');
    expect(h.explainPath(['p', 'q', 'r']).polarity).toBe('positive'); // two negatives
  });

  it('returns paths shortest first and caps their number', () => {
    const h = graphOf([
      ['a', 'causes', 'b'],
      ['b', 'causes', 'c'],
      ['a', 'causes', 'c'],
      ['a', 'causes', 'd'],
      ['d', 'causes', 'c'],
    ]);
    const paths = h.findCausalPaths('a', 'c');
    expect(paths[0]).toEqual(['a', 'c']);
    expect(paths).toHaveLength(3);
    expect(h.findCausalPaths('a', 'c', 10, { maxPaths: 2 })).toHaveLength(2);
  });

  it('does not report a node as its own ancestor through a cycle', () => {
    const h = graphOf([
      ['a', 'causes', 'b'],
      ['b', 'causes', 'a'],
    ]);
    expect(ids(h.findAllAncestors('a'))).toEqual(['b']);
  });
});

describe('net polarity over paths', () => {
  it('agrees, conflicts or stays unknown', async () => {
    const { netPolarity } = await import('@/lib/graph/relations');
    expect(netPolarity(['positive', 'positive'])).toBe('positive');
    expect(netPolarity(['negative'])).toBe('negative');
    expect(netPolarity(['positive', 'negative'])).toBe('mixed');
    expect(netPolarity(['positive', 'unknown'])).toBe('unknown');
    expect(netPolarity([])).toBe('unknown');
  });
});

describe('bounded and reproducible algorithms', () => {
  const node = (id: string) => ({ id, label: id, type: 'concept' as const });

  it('findCausalPaths stays fast on a dense graph and returns the shortest path first', () => {
    // Layered DAG: 12 layers of 4 fully connected nodes = 4^11 paths
    const g = new CausalGraph();
    const layers = 12, width = 4;
    for (let l = 0; l < layers; l++) for (let w = 0; w < width; w++) g.addNode(node(`n${l}_${w}`));
    g.addNode(node('S')); g.addNode(node('T')); g.addNode(node('X'));
    for (let w = 0; w < width; w++) {
      g.addEdge({ id: `s${w}`, source: 'S', target: `n0_${w}`, relationType: 'causes' });
      g.addEdge({ id: `t${w}`, source: `n${layers - 1}_${w}`, target: 'T', relationType: 'causes' });
    }
    for (let l = 0; l < layers - 1; l++)
      for (let a = 0; a < width; a++)
        for (let b = 0; b < width; b++)
          g.addEdge({ id: `e${l}_${a}_${b}`, source: `n${l}_${a}`, target: `n${l + 1}_${b}`, relationType: 'causes' });
    g.addEdge({ id: 'shortcut', source: 'S', target: 'T', relationType: 'causes' });

    const started = Date.now();
    const paths = g.findCausalPaths('S', 'T', 20);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(paths.length).toBeGreaterThan(1);
    expect(paths.length).toBeLessThanOrEqual(200);
    expect(paths[0]).toEqual(['S', 'T']);
    for (let i = 1; i < paths.length; i++) expect(paths[i].length).toBeGreaterThanOrEqual(paths[i - 1].length);
    expect(g.findCausalPaths('S', 'X')).toEqual([]);

    // Stopping at the step budget is reported, not only at the path budget
    const bySteps = g.searchCausalPaths('S', 'T', 20, { maxPaths: 10_000, maxSteps: 500 });
    expect(bySteps.paths.length).toBeLessThan(10_000);
    expect(bySteps.truncated).toBe(true);
    expect(g.searchCausalPaths('S', 'T', 2)).toEqual({ paths: [['S', 'T']], truncated: false });
  });

  it('reports truncation only when more paths exist than the limit', () => {
    // S -> m0..m4 -> T: exactly five paths
    const g = new CausalGraph();
    g.addNode(node('S')); g.addNode(node('T'));
    for (let i = 0; i < 5; i++) {
      g.addNode(node(`m${i}`));
      g.addEdge({ id: `a${i}`, source: 'S', target: `m${i}`, relationType: 'causes' });
      g.addEdge({ id: `b${i}`, source: `m${i}`, target: 'T', relationType: 'causes' });
    }
    const exact = g.searchCausalPaths('S', 'T', 10, { maxPaths: 5 });
    expect(exact.paths).toHaveLength(5);
    expect(exact.truncated).toBe(false);
    const cut = g.searchCausalPaths('S', 'T', 10, { maxPaths: 4 });
    expect(cut.paths).toHaveLength(4);
    expect(cut.truncated).toBe(true);
  });

  it('detectCommunities gives the same result on every run', () => {
    const g = new CausalGraph();
    const ids = Array.from({ length: 30 }, (_, i) => `v${i}`);
    ids.forEach((id) => g.addNode(node(id)));
    for (let i = 0; i < 15; i++) for (let k = i + 1; k < 15; k += 3) g.addEdge({ id: `a${i}_${k}`, source: ids[i], target: ids[k], relationType: 'causes' });
    for (let i = 15; i < 30; i++) for (let k = i + 1; k < 30; k += 3) g.addEdge({ id: `b${i}_${k}`, source: ids[i], target: ids[k], relationType: 'causes' });
    g.addEdge({ id: 'bridge', source: 'v0', target: 'v15', relationType: 'causes' });
    const signature = () => JSON.stringify(g.detectCommunities().map((c) => [...c.nodes].sort()).sort());
    const first = signature();
    for (let r = 0; r < 5; r++) expect(signature()).toBe(first);
  });
});
