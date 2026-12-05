// DEMOCRITUS - Semantics of relation types for causal queries
//
// Every triple is read source -> target in the causal direction (the extraction
// prompt asks for that, including for `requires`: "X requires Y" is stored as
// X -> Y only when X is the prerequisite, see RELATION_DESCRIPTIONS).

import type { CausalEdge, RelationType } from '@/types/graph';

/** +1: more source -> more target; -1: more source -> less target; 0: sign unknown. */
export type Sign = 1 | -1 | 0;

export interface RelationSemantics {
  /** False for associations, which must not be followed as causal links. */
  causal: boolean;
  sign: Sign;
}

export const RELATION_SEMANTICS: Record<RelationType, RelationSemantics> = {
  causes: { causal: true, sign: 1 },
  enables: { causal: true, sign: 1 },
  requires: { causal: true, sign: 1 },
  produces: { causal: true, sign: 1 },
  increases: { causal: true, sign: 1 },
  triggers: { causal: true, sign: 1 },
  amplifies: { causal: true, sign: 1 },
  prevents: { causal: true, sign: -1 },
  decreases: { causal: true, sign: -1 },
  inhibits: { causal: true, sign: -1 },
  modulates: { causal: true, sign: 0 },
  mediates: { causal: true, sign: 0 },
  correlates_with: { causal: false, sign: 0 },
};

export const ALL_RELATIONS = Object.keys(RELATION_SEMANTICS) as RelationType[];

/** Default for causal queries: everything except non-causal associations. */
export const CAUSAL_RELATIONS: readonly RelationType[] = ALL_RELATIONS.filter(
  (r) => RELATION_SEMANTICS[r].causal
);

export interface TraversalOptions {
  /** Relation types to follow. Default: CAUSAL_RELATIONS (correlations excluded). */
  relations?: Iterable<RelationType>;
  /** Ignore edges whose confidence is below this (edges without confidence count as 1). */
  minConfidence?: number;
}

export type EdgePredicate = (edge: CausalEdge) => boolean;

export function edgePredicate(options: TraversalOptions = {}): EdgePredicate {
  const relations = new Set(options.relations ?? CAUSAL_RELATIONS);
  const minConfidence = options.minConfidence ?? 0;
  return (edge) => relations.has(edge.relationType) && (edge.confidence ?? 1) >= minConfidence;
}

/** Polarity of a chain or of a set of chains between two nodes. */
export type Polarity = 'positive' | 'negative' | 'unknown' | 'mixed';

/**
 * Sign of one step, given the edges allowed between the two nodes: agreeing
 * signs give that sign; conflicting or unsigned relations give 0.
 */
export function stepSign(edges: CausalEdge[]): Sign {
  const signs = new Set(edges.map((e) => RELATION_SEMANTICS[e.relationType].sign));
  if (signs.size !== 1) return 0;
  return signs.values().next().value as Sign;
}

/** Product of step signs: an even number of negative steps is positive. */
export function chainSign(steps: Sign[]): Sign {
  return steps.reduce<Sign>((acc, s) => (acc * s) as Sign, 1);
}

export function signToPolarity(sign: Sign): Polarity {
  return sign === 1 ? 'positive' : sign === -1 ? 'negative' : 'unknown';
}

/**
 * Net polarity over several paths: mixed if signed paths disagree (the net
 * effect depends on magnitudes the graph does not hold); otherwise unknown if
 * any path is unsigned; otherwise the common sign.
 */
export function netPolarity(polarities: Polarity[]): Polarity {
  if (polarities.length === 0) return 'unknown';
  const signed = new Set(polarities.filter((p) => p === 'positive' || p === 'negative'));
  if (signed.size > 1 || polarities.includes('mixed')) return 'mixed';
  if (polarities.includes('unknown')) return 'unknown';
  return signed.values().next().value as Polarity;
}
