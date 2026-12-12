import { describe, expect, it } from 'vitest';
import { useGraphStore } from '@/stores/graphStore';
import type { CausalEdge, CausalNode, RelationType } from '@/types/graph';

const node = (id: string): CausalNode => ({ id, label: id, type: 'concept' });
const edge = (source: string, relationType: RelationType, target: string): CausalEdge => ({
  id: `${source}-${relationType}-${target}`,
  source,
  target,
  relationType,
});

describe('graph store causal queries', () => {
  // Two routes from exercise to diabetes with opposite signs, plus a correlation.
  useGraphStore.getState().loadGraph({
    nodes: ['exercise', 'weight', 'appetite', 'diabetes', 'sleep'].map(node),
    edges: [
      edge('exercise', 'decreases', 'weight'),
      edge('weight', 'increases', 'diabetes'),
      edge('exercise', 'increases', 'appetite'),
      edge('appetite', 'increases', 'diabetes'),
      edge('sleep', 'correlates_with', 'diabetes'),
    ],
  });

  it('reports per-path polarity, relations and a mixed net effect', () => {
    useGraphStore.getState().queryPath('exercise', 'diabetes');
    const r = useGraphStore.getState().queryResult!;
    expect(r.paths).toHaveLength(2);
    expect(new Set(r.pathPolarities)).toEqual(new Set(['negative', 'positive']));
    expect(r.netPolarity).toBe('mixed');
    expect(r.pathSteps![0][0].relations).toHaveLength(1);
    expect(r.relations).not.toContain('correlates_with');
  });

  it('applies the relation filter to the query and to highlighting', () => {
    const { queryPath, highlightQueryResults } = useGraphStore.getState();
    queryPath('exercise', 'diabetes', { relations: ['decreases', 'increases'] as RelationType[] });
    expect(useGraphStore.getState().queryResult!.paths).toHaveLength(2);

    queryPath('exercise', 'diabetes', { relations: ['increases'] });
    const r = useGraphStore.getState().queryResult!;
    expect(r.paths).toEqual([['exercise', 'appetite', 'diabetes']]);
    expect(r.netPolarity).toBe('positive');

    highlightQueryResults();
    expect([...useGraphStore.getState().highlightedEdges].sort()).toEqual([
      'appetite-increases-diabetes',
      'exercise-increases-appetite',
    ]);
  });

  it('ignores correlations for direct causes unless included', () => {
    const { queryCauses } = useGraphStore.getState();
    queryCauses('diabetes');
    expect(useGraphStore.getState().queryResult!.results.map((n) => n.id).sort()).toEqual(['appetite', 'weight']);
    queryCauses('diabetes', { relations: ['increases', 'correlates_with'] });
    expect(useGraphStore.getState().queryResult!.results.map((n) => n.id).sort()).toEqual(['appetite', 'sleep', 'weight']);
  });
});
