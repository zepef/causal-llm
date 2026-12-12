// Regression tests for the medium findings of the second branch-wide review
import { beforeEach, describe, expect, it } from 'vitest';
import { createNegativeSampler } from '@/lib/embeddings/transformer';
import { applyImport, type ImportedGraph } from '@/lib/graph/import';
import { visibleIds } from '@/lib/graph/visibility';
import { useEmbeddingStore } from '@/stores/embeddingStore';
import { useGraphStore } from '@/stores/graphStore';
import type { CausalEdge, CausalNode, RelationType } from '@/types/graph';

const node = (id: string, extra: Partial<CausalNode> = {}): CausalNode => ({ id, label: id, type: 'concept', ...extra });
const edge = (id: string, source: string, target: string, relationType: RelationType = 'causes'): CausalEdge => ({
  id, source, target, relationType,
});
const merge = (file: ImportedGraph) => applyImport(file, 'merge', () => true);
const replace = (file: ImportedGraph) => applyImport(file, 'replace', () => true);
const vectors = () =>
  Object.fromEntries([...useEmbeddingStore.getState().embeddings.values()].map((e) => [e.conceptId, e.vector]));

beforeEach(() => {
  useGraphStore.getState().clearGraph();
  useEmbeddingStore.getState().clearEmbeddings();
});

describe('link prediction negatives', () => {
  const seeded = () => {
    let a = 1;
    return () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296);
  };

  it('never trains on a pair the evaluation uses', () => {
    const linked = new Set([1, 12, 23]); // 10 nodes: 0->1, 1->2, 2->3
    const sampler = createNegativeSampler(10, linked, 15, seeded());
    const evaluation = new Set(sampler.evaluation);
    expect(evaluation.size).toBe(15); // distinct pairs
    const trained = Array.from({ length: 30 }, () => sampler.training(20)).flat();
    expect(trained.filter((k) => evaluation.has(k))).toEqual([]);
    expect(trained.filter((k) => linked.has(k))).toEqual([]);
  });

  it('leaves negatives to train on when few pairs are unlinked', () => {
    // 4 nodes, 12 ordered pairs, all linked but four
    const unlinked = [4, 8, 12, 13];
    const linked = new Set(
      Array.from({ length: 16 }, (_, k) => k).filter((k) => Math.floor(k / 4) !== k % 4 && !unlinked.includes(k))
    );
    const sampler = createNegativeSampler(4, linked, 10, seeded());
    expect(sampler.evaluation).toHaveLength(2);
    expect(sampler.training(10).length).toBeGreaterThan(0);
  });
});

describe('merge import: edges', () => {
  it('keeps an edge whose generated id is taken by another edge', () => {
    replace({ nodes: [node('a'), node('b')], edges: [edge('edge_0', 'a', 'b')] });
    const summary = merge({ nodes: [node('c'), node('d')], edges: [edge('edge_0', 'c', 'd')] });

    expect(useGraphStore.getState().graph.getAllEdges().map((e) => [e.source, e.target])).toEqual([['a', 'b'], ['c', 'd']]);
    expect(summary).toMatchObject({ nodes: 2, edges: 1, duplicateEdges: 0 });
  });

  it('reports what was already there instead of counting it as imported', () => {
    const a = { nodes: [node('a'), node('b')], edges: [edge('edge_0', 'a', 'b')] };
    const b = { nodes: [node('c'), node('d')], edges: [edge('edge_0', 'c', 'd')] };
    replace(a);
    merge(b);
    // Importing both again adds nothing, renamed edge included
    expect(merge(a)).toMatchObject({ nodes: 0, duplicateNodes: 2, edges: 0, duplicateEdges: 1 });
    expect(merge(b)).toMatchObject({ nodes: 0, duplicateNodes: 2, edges: 0, duplicateEdges: 1 });
    expect(useGraphStore.getState().graph.getEdgeCount()).toBe(2);
  });
});

describe('merge import: embeddings', () => {
  const withVector = (id: string, embedding: number[], umap3d?: [number, number, number]) => node(id, { embedding, umap3d });

  it('leaves out vectors of another dimension', () => {
    replace({ nodes: [withVector('a', [1, 0, 0]), withVector('b', [0, 1, 0])], edges: [] });
    const summary = merge({ nodes: [withVector('c', [1, 0]), withVector('d', [0, 0, 1])], edges: [] });
    expect(vectors()).toEqual({ a: [1, 0, 0], b: [0, 1, 0], d: [0, 0, 1] });
    expect(summary).toMatchObject({ nodes: 2, skippedVectors: 1 });
  });

  it('leaves out vectors of another model, even with the same dimension', () => {
    replace({ nodes: [withVector('a', [1, 0])], edges: [], embeddingModel: 'model-a' });
    expect(merge({ nodes: [withVector('b', [0, 1])], edges: [], embeddingModel: 'model-b' })).toMatchObject({ skippedVectors: 1 });
    expect(merge({ nodes: [withVector('c', [0, 1])], edges: [], embeddingModel: 'model-a' })).toMatchObject({ skippedVectors: 0 });
    expect(Object.keys(vectors())).toEqual(['a', 'c']);
  });

  it('does not mix positions of two projections, and asks for a new one', () => {
    replace({ nodes: [withVector('a', [1, 0], [1, 1, 1])], edges: [] });
    const summary = merge({ nodes: [withVector('b', [0, 1], [9, 9, 9])], edges: [] });
    expect([...useEmbeddingStore.getState().umap3dProjections.keys()]).toEqual(['a']);
    expect(summary?.needsProjection).toBe(true);
  });

  it('takes vectors and positions as they are when there were none', () => {
    const summary = merge({ nodes: [withVector('a', [1, 0], [1, 1, 1])], edges: [], embeddingModel: 'model-a' });
    expect(useEmbeddingStore.getState().umap3dProjections.get('a')).toEqual([1, 1, 1]);
    expect(useEmbeddingStore.getState().embeddingModel).toBe('model-a');
    expect(summary?.needsProjection).toBe(false);
  });

  it('goes back to the input vectors when new ones join refined ones', () => {
    replace({ nodes: [withVector('a', [1, 0, 0])], edges: [] });
    useEmbeddingStore.getState().setEmbeddings([{ conceptId: 'a', label: 'a', vector: [5], sourceVector: [1, 0, 0] }]);
    const summary = merge({ nodes: [withVector('b', [0, 1, 0])], edges: [] });
    expect(vectors()).toEqual({ a: [1, 0, 0], b: [0, 1, 0] });
    expect(summary?.refinementReverted).toBe(true);
  });

  it('drops the vectors of the replaced graph', () => {
    replace({ nodes: [withVector('a', [1, 0], [1, 1, 1])], edges: [] });
    replace({ nodes: [node('b')], edges: [] });
    expect(useEmbeddingStore.getState().embeddings.size).toBe(0);
    expect(useEmbeddingStore.getState().umap3dProjections.size).toBe(0);
  });
});

describe('merging into the graph', () => {
  const computeEverything = () => {
    useGraphStore.getState().loadGraph({ nodes: [node('a'), node('b')], edges: [edge('e1', 'a', 'b')] });
    const store = useGraphStore.getState();
    store.computeAnalytics();
    store.queryEffects('a');
    store.highlightQueryResults();
    store.setFilteredNodeIds(new Set(['a', 'b']));
    store.setFilteredEdgeIds(new Set(['e1']));
    store.selectNode('a');
  };

  it('drops analytics, query results and id filters of the graph before the merge', () => {
    computeEverything();
    // Closes a cycle: "the graph is acyclic" would now be wrong
    useGraphStore.getState().mergeGraph({ nodes: [], edges: [edge('e2', 'b', 'a')] });
    const state = useGraphStore.getState();
    expect(state.analytics).toBeNull();
    expect(state.analyticsComputed).toBe(false);
    expect(state.queryResult).toBeNull();
    expect(state.filteredNodeIds).toBeNull();
    expect(state.filteredEdgeIds).toBeNull();
    expect(state.highlightedNodes.size).toBe(0);
    expect(state.selectedNodeId).toBe('a'); // the node is still there
  });

  it('keeps them when the merge adds nothing', () => {
    computeEverything();
    const { graph } = useGraphStore.getState();
    useGraphStore.getState().mergeGraph({ nodes: [node('a')], edges: [edge('e1', 'a', 'b')] });
    expect(useGraphStore.getState().graph).toBe(graph);
    expect(useGraphStore.getState().analyticsComputed).toBe(true);
  });
});

describe('visualization filters', () => {
  const nodes = [node('a', { domain: 'climate' }), node('b', { domain: 'health' }), node('c')];
  const edges = [
    { ...edge('ab', 'a', 'b'), confidence: 0.9 },
    { ...edge('ac', 'a', 'c', 'increases'), confidence: 0.4 },
  ];
  const ids = (hiddenDomains: string[], hiddenRelations: string[], minConfidence = 0) => {
    const { nodeIds, edgeIds } = visibleIds(nodes, edges, {
      hiddenDomains: new Set(hiddenDomains),
      hiddenRelations: new Set(hiddenRelations),
      minConfidence,
    });
    return [[...nodeIds], [...edgeIds]];
  };

  it('shows domains and relations unless they were unchecked', () => {
    // Choices made on another graph say nothing about this one's values
    expect(ids(['economy'], ['prevents'])).toEqual([['a', 'b', 'c'], ['ab', 'ac']]);
    expect(ids(['health'], [])).toEqual([['a', 'c'], ['ac']]);
    expect(ids([], ['increases'])).toEqual([['a', 'b', 'c'], ['ab']]);
    expect(ids([], [], 0.5)).toEqual([['a', 'b', 'c'], ['ab']]);
  });
});
