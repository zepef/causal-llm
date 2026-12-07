// Regression tests for the findings of the branch-wide review
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { useGraphStore } from '@/stores/graphStore';
import { captureDataGeneration, usePipelineStore } from '@/stores/pipelineStore';
import { sanitizeGraphData } from '@/lib/graph/sanitize';
import type { CausalNode } from '@/types/graph';

const node = (id: string, domain?: string): CausalNode => ({ id, label: id, type: 'concept', domain });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('replacing the graph', () => {
  it('drops analytics, query results and filters that described the old graph', () => {
    const store = useGraphStore.getState();
    store.loadGraph({
      nodes: [node('a', 'health'), node('b', 'health')],
      edges: [{ id: 'e', source: 'a', target: 'b', relationType: 'increases' }],
    });
    useGraphStore.getState().computeAnalytics();
    useGraphStore.getState().setFilteredNodeIds(new Set(['a']));
    useGraphStore.getState().setDomainFilter('health');
    useGraphStore.getState().setRelationFilter('increases');
    useGraphStore.getState().queryPath('a', 'b');
    expect(useGraphStore.getState().analyticsComputed).toBe(true);

    useGraphStore.getState().loadGraph({ nodes: [node('x', 'economy')], edges: [] });
    const state = useGraphStore.getState();
    expect(state.analytics).toBeNull();
    expect(state.analyticsComputed).toBe(false);
    expect(state.queryResult).toBeNull();
    expect(state.filteredNodeIds).toBeNull();
    // Neither the domain nor the relation exists in the new graph
    expect(state.filterByDomain).toBeNull();
    expect(state.filterByRelationType).toBeNull();
  });

  it('keeps a domain filter the new graph still has', () => {
    useGraphStore.getState().loadGraph({ nodes: [node('a', 'health')], edges: [] });
    useGraphStore.getState().setDomainFilter('health');
    useGraphStore.getState().loadGraph({ nodes: [node('b', 'health')], edges: [] });
    expect(useGraphStore.getState().filterByDomain).toBe('health');
  });
});

describe('merge import validation', () => {
  it('keeps edges to nodes already in the graph', () => {
    const raw = [{ id: 'n', source: 'n', target: 'x', relationType: 'causes' }];
    expect(sanitizeGraphData([node('n')], raw).edges).toHaveLength(0);
    const merged = sanitizeGraphData([node('n')], raw, new Set(['x']));
    expect(merged.edges).toHaveLength(1);
    expect(merged.skippedEdges).toBe(0);
  });
});

describe('pipeline data replaced', () => {
  it('turns a captured check false and clears isRunning on project load', async () => {
    usePipelineStore.getState().startPipeline('', 'root');
    const sameData = captureDataGeneration();
    expect(sameData()).toBe(true);
    expect(usePipelineStore.getState().isRunning).toBe(true);

    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      pipeline: { topics: [], questions: [], statements: [], triples: [] },
    })));
    expect(await usePipelineStore.getState().loadFromProject('p1')).toBe(true);
    expect(sameData()).toBe(false);
    expect(usePipelineStore.getState().isRunning).toBe(false);
  });
});

describe('embedding refinement size limit', () => {
  it('refuses graphs whose dense matrices would not fit', async () => {
    const { POST } = await import('@/app/api/embeddings/compute/route');
    const nodes = Array.from({ length: 2000 }, (_, i) => ({ id: `n${i}`, label: `n${i}` }));
    const edges = Array.from({ length: 3000 }, (_, i) => ({
      id: `e${i}`,
      source: `n${i % 2000}`,
      target: `n${(i + 1) % 2000}`,
      relationType: 'causes',
    }));
    const embeddings = Object.fromEntries(nodes.map((n) => [n.id, [1, 0]]));
    const res = await POST(
      new NextRequest('http://localhost/api/embeddings/compute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodes, edges, embeddings }),
      })
    );
    expect(res.status).toBe(413);
  });
});
