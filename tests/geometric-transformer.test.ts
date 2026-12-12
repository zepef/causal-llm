import { describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs';
import { auc, trainAndRefine, TooFewEdgesError, type GtEdge } from '@/lib/embeddings/transformer';

function rng(seed: number) {
  let a = seed;
  return () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/**
 * Two communities; links mostly inside a community and oriented from
 * lower to higher index. Input embeddings are random: the structure is only
 * in the graph, so cosine of inputs is at chance and only training can help.
 */
function communityGraph(perCommunity = 14, seed = 7) {
  const rand = rng(seed);
  const n = perCommunity * 2;
  const embeddings = new Map<string, number[]>();
  for (let i = 0; i < n; i++) embeddings.set(`n${i}`, Array.from({ length: 32 }, () => rand() - 0.5));
  const edges: GtEdge[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const same = Math.floor(i / perCommunity) === Math.floor(j / perCommunity);
      if (rand() < (same ? 0.35 : 0.02)) {
        edges.push({ source: `n${i}`, target: `n${j}`, relationType: rand() < 0.5 ? 'causes' : 'increases' });
      }
    }
  }
  return { embeddings, edges };
}

describe('auc', () => {
  it('ranks positives above negatives', () => {
    expect(auc([3, 4], [1, 2])).toBe(1);
    expect(auc([1], [1])).toBe(0.5);
    expect(auc([1, 2], [3, 4])).toBe(0);
  });
});

describe('Geometric Transformer training', () => {
  it('learns held-out links that input embeddings cannot predict', { timeout: 120_000 }, async () => {
    const { embeddings, edges } = communityGraph();
    const { embeddings: out, report } = await trainAndRefine(embeddings, edges);

    expect(report.testPairs).toBeGreaterThanOrEqual(2);
    expect(report.trainPairs + report.testPairs).toBe(new Set(edges.map((e) => `${e.source}>${e.target}`)).size);
    expect(Math.abs(report.auc.inputCosine - 0.5)).toBeLessThan(0.25); // random inputs: near chance
    expect(report.auc.trained).toBeGreaterThan(0.75);
    expect(report.auc.trained).toBeGreaterThan(report.auc.inputCosine + 0.15);
    expect(report.improved).toBe(true);

    expect(out.size).toBe(embeddings.size);
    const v = out.get('n0')!;
    expect(v).toHaveLength(report.outputDim);
    expect(Math.hypot(...v)).toBeCloseTo(1, 4);
  });

  it('is deterministic for a given seed', { timeout: 120_000 }, async () => {
    const { embeddings, edges } = communityGraph(8, 3);
    const a = await trainAndRefine(embeddings, edges, { epochs: 20 });
    const b = await trainAndRefine(embeddings, edges, { epochs: 20 });
    expect(a.report.auc).toEqual(b.report.auc);
  });

  it('refuses graphs too small to train and evaluate on', async () => {
    const embeddings = new Map([['a', [1, 0]], ['b', [0, 1]], ['c', [1, 1]]]);
    const edges: GtEdge[] = [
      { source: 'a', target: 'b', relationType: 'causes' },
      { source: 'b', target: 'c', relationType: 'causes' },
    ];
    await expect(trainAndRefine(embeddings, edges)).rejects.toBeInstanceOf(TooFewEdgesError);
  });
});

describe('Geometric Transformer memory', () => {
  it('frees every tensor once training is done', { timeout: 120_000 }, async () => {
    const { embeddings, edges } = communityGraph(8, 5);
    await trainAndRefine(embeddings, edges, { epochs: 2 }); // warm up backend caches
    const before = tf.memory().numTensors;
    await trainAndRefine(embeddings, edges, { epochs: 2 });
    expect(tf.memory().numTensors).toBe(before);
  });
});
