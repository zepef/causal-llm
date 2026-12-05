// Structural similarity between graph slices
import { describe, expect, it } from 'vitest';
import { SliceManager } from '@/lib/topos/slice-manager';

type Similarity = (a: unknown, b: unknown) => number;
const similarity = (SliceManager.prototype as unknown as { computeFeatureSimilarity: Similarity })
  .computeFeatureSimilarity;

describe('slice feature similarity', () => {
  const isolated = {
    totalDegree: 0,
    isHub: false,
    isSource: false,
    isSink: false,
    inRelationTypes: new Map(),
    outRelationTypes: new Map(),
  };

  it('does not report isolated nodes as analogous', () => {
    expect(similarity.call({}, isolated, isolated)).toBe(0);
  });

  it('scores identical linked nodes as near-identical', () => {
    const linked = { ...isolated, totalDegree: 2, isSource: true, outRelationTypes: new Map([['causes', 2]]) };
    expect(similarity.call({}, linked, linked)).toBeGreaterThan(0.9);
  });
});
