// DEMOCRITUS - Geometric Transformer, trained on the graph it refines
//
// Earlier versions ran randomly initialised weights once (no training) and
// aggregated in plain JS, so "refined" embeddings were a random linear mix of
// the semantic ones. This version is differentiable end to end and is trained
// with a self-supervised task that the graph itself provides: directed link
// prediction. Its effect is measured, not assumed:
//
// - a share of the node pairs (all relations of a pair together) is held out;
// - the model is trained on the remaining edges only (messages included, so
//   the held-out links never leak into the encoder);
// - the held-out AUC is compared with two baselines: cosine similarity of the
//   input embeddings, and the same model before training.
//
// Architecture (per refinement):
//   H = X W_in                                    node features, X = semantic embeddings
//   edge tokens   [H_s + R_rel + P_src, H_t + R_rel + P_tgt]  -> transformer layers
//   triangle tokens [H_a, H_b, H_c]                            -> transformer layers
//   each token output is scattered back (mean) to its node: edge and triangle messages
//   Z = LayerNorm(H + M_edge W_e + M_tri W_t)
//   score(s -> t) = (Z_s B) . Z_t + b             asymmetric: direction matters

import * as tf from '@tensorflow/tfjs';

export interface GeometricTransformerConfig {
  hiddenDim: number;
  numHeads: number;
  numLayers: number;
  epochs: number;
  learningRate: number;
  /** Share of node pairs held out for evaluation. */
  testFraction: number;
  /** Below this many distinct linked pairs there is nothing to learn from. */
  minPairs: number;
  /** Triangles used as context (a deterministic sample beyond this). */
  maxTriangles: number;
  seed: number;
}

export const DEFAULT_GT_CONFIG: GeometricTransformerConfig = {
  // 32 / 30 epochs: on synthetic community graphs, as good on held-out links
  // as 64 dims or more epochs, at a fraction of the cost (CPU backend).
  hiddenDim: 32,
  numHeads: 4,
  numLayers: 1,
  epochs: 30,
  learningRate: 0.01,
  testFraction: 0.15,
  minPairs: 10,
  maxTriangles: 2000,
  seed: 42,
};

export interface GtEdge {
  source: string;
  target: string;
  relationType: string;
}

export interface RefinementReport {
  nodes: number;
  /** Distinct ordered pairs used for training / held out. */
  trainPairs: number;
  testPairs: number;
  triangles: number;
  epochs: number;
  finalLoss: number;
  /** Held-out link prediction AUC (0.5 = chance). */
  auc: { inputCosine: number; untrained: number; trained: number };
  /** True when the trained model beat the input embeddings on held-out links. */
  improved: boolean;
  outputDim: number;
}

export class TooFewEdgesError extends Error {
  constructor(readonly pairs: number, readonly required: number) {
    super(
      `Only ${pairs} distinct linked pairs: at least ${required} are needed to train ` +
        'and evaluate the Geometric Transformer.'
    );
    this.name = 'TooFewEdgesError';
  }
}

// ---------------------------------------------------------------------------
// Small deterministic helpers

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

function shuffle<T>(items: T[], rand: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Probability that a random positive outranks a random negative (ties count half). */
export function auc(positives: number[], negatives: number[]): number {
  if (positives.length === 0 || negatives.length === 0) return NaN;
  let wins = 0;
  for (const p of positives) for (const n of negatives) wins += p > n ? 1 : p === n ? 0.5 : 0;
  return wins / (positives.length * negatives.length);
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na * nb) || 1);
}

/**
 * Negative pairs (keys s * n + t of nodes that are not linked) for evaluation,
 * fixed once, and for training, drawn anew at each call. Training never sees
 * an evaluation pair: a model taught that these very pairs are not links would
 * score them low from memory, and its AUC would overstate what it learned.
 * Evaluation takes at most half of the unlinked pairs, so a dense graph still
 * has negatives to train on.
 */
export function createNegativeSampler(
  n: number,
  linked: ReadonlySet<number>,
  evaluationCount: number,
  rand: () => number
): { evaluation: number[]; training: (count: number) => number[] } {
  // Hands random unlinked pairs to `take` until it returns false (has enough)
  const draw = (tries: number, take: (key: number) => boolean): void => {
    for (let i = 0; i < tries; i++) {
      const a = Math.floor(rand() * n);
      const b = Math.floor(rand() * n);
      if (a !== b && !linked.has(a * n + b) && !take(a * n + b)) return;
    }
  };
  const unlinked = n * (n - 1) - linked.size;
  const target = Math.min(evaluationCount, Math.floor(unlinked / 2));
  const evaluation = new Set<number>();
  if (target > 0) draw(target * 50, (key) => evaluation.add(key).size < target);

  const training = (count: number): number[] => {
    const keys: number[] = [];
    draw(count * 50, (key) => evaluation.has(key) || keys.push(key) < count);
    return keys;
  };
  return { evaluation: [...evaluation], training };
}

interface IndexedEdge {
  s: number;
  t: number;
  r: number;
}

/** Triangles of the undirected graph spanned by the edges, as sorted index triples. */
function findTriangles(n: number, edges: IndexedEdge[]): [number, number, number][] {
  const adj = Array.from({ length: n }, () => new Set<number>());
  for (const { s, t } of edges) {
    if (s === t) continue;
    adj[s].add(t);
    adj[t].add(s);
  }
  const out: [number, number, number][] = [];
  for (let a = 0; a < n; a++) {
    for (const b of adj[a]) {
      if (b <= a) continue;
      for (const c of adj[b]) if (c > b && adj[a].has(c)) out.push([a, b, c]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Model

class Params {
  readonly vars: tf.Variable[] = [];
  private n = 0;
  constructor(private seed: number) {}

  /**
   * tf.variable() shares the initial tensor's data and adds a reference to
   * it: unless that tensor is disposed, variable.dispose() never frees the
   * memory and every model leaks its weights.
   */
  private own(initialValue: tf.Tensor): tf.Variable {
    const v = tf.variable(initialValue);
    initialValue.dispose();
    this.vars.push(v);
    return v;
  }

  glorot(shape: number[]): tf.Variable {
    return this.own(tf.initializers.glorotUniform({ seed: this.seed + this.n++ }).apply(shape) as tf.Tensor);
  }
  normal(shape: number[], std = 0.02): tf.Variable {
    return this.own(tf.randomNormal(shape, 0, std, 'float32', this.seed + this.n++));
  }
  const(shape: number[], value: number): tf.Variable {
    return this.own(tf.fill(shape, value));
  }
  dispose(): void {
    for (const v of this.vars) v.dispose();
  }
}

function layerNorm(x: tf.Tensor, gamma: tf.Tensor, beta: tf.Tensor): tf.Tensor {
  const { mean, variance } = tf.moments(x, -1, true);
  return x.sub(mean).div(variance.add(1e-5).sqrt()).mul(gamma).add(beta);
}

/** Pre-norm transformer block over short token sequences [B, L, h]. */
class Block {
  private wq: tf.Variable; private wk: tf.Variable; private wv: tf.Variable; private wo: tf.Variable;
  private w1: tf.Variable; private b1: tf.Variable; private w2: tf.Variable; private b2: tf.Variable;
  private g1: tf.Variable; private be1: tf.Variable; private g2: tf.Variable; private be2: tf.Variable;

  constructor(p: Params, private h: number, private heads: number) {
    this.wq = p.glorot([h, h]);
    this.wk = p.glorot([h, h]);
    this.wv = p.glorot([h, h]);
    this.wo = p.glorot([h, h]);
    this.w1 = p.glorot([h, 2 * h]);
    this.b1 = p.const([2 * h], 0);
    this.w2 = p.glorot([2 * h, h]);
    this.b2 = p.const([h], 0);
    this.g1 = p.const([h], 1);
    this.be1 = p.const([h], 0);
    this.g2 = p.const([h], 1);
    this.be2 = p.const([h], 0);
  }

  call(x: tf.Tensor3D): tf.Tensor3D {
    const [b, l, h] = x.shape;
    const k = h / this.heads;
    const split = (t: tf.Tensor) => t.reshape([b, l, this.heads, k]).transpose([0, 2, 1, 3]);

    const xn = layerNorm(x, this.g1, this.be1).reshape([b * l, h]);
    const q = split(xn.matMul(this.wq));
    const kk = split(xn.matMul(this.wk));
    const v = split(xn.matMul(this.wv));
    const att = tf.softmax(q.matMul(kk, false, true).div(Math.sqrt(k)), -1);
    const ctx = att.matMul(v).transpose([0, 2, 1, 3]).reshape([b * l, h]).matMul(this.wo);
    const x1 = x.add(ctx.reshape([b, l, h]));

    const x1n = layerNorm(x1, this.g2, this.be2).reshape([b * l, h]);
    const ff = tf.relu(x1n.matMul(this.w1).add(this.b1)).matMul(this.w2).add(this.b2);
    return x1.add(ff.reshape([b, l, h])) as tf.Tensor3D;
  }
}

interface Structure {
  edges: IndexedEdge[];
  triangles: [number, number, number][];
}

/**
 * Constant selector matrices for one structure, built once and reused every
 * epoch. Gathering node rows is a matmul with a one-hot matrix [k, N], and
 * scattering token outputs back is a matmul with a degree-normalized
 * incidence matrix [N, k]. tf.gather / unsortedSegmentSum (and gather's
 * gradient, which is a segment sum) loop over the N segments on the CPU
 * backend and made training an order of magnitude slower.
 */
interface Prepared {
  edge?: { pick: [tf.Tensor2D, tf.Tensor2D]; rel: tf.Tensor2D; scatter: tf.Tensor2D };
  tri?: { pick: [tf.Tensor2D, tf.Tensor2D, tf.Tensor2D]; scatter: tf.Tensor2D };
}

function oneHot(indices: number[], depth: number): tf.Tensor2D {
  const m = new Float32Array(indices.length * depth);
  indices.forEach((i, row) => (m[row * depth + i] = 1));
  return tf.tensor2d(m, [indices.length, depth]);
}

/** [n, members.length]: column j sends token j to node members[j], averaged per node. */
function incidence(n: number, members: number[]): tf.Tensor2D {
  const width = members.length;
  const m = new Float32Array(n * width);
  const deg = new Float32Array(n);
  members.forEach((node) => deg[node]++);
  members.forEach((node, j) => (m[node * width + j] = 1 / deg[node]));
  return tf.tensor2d(m, [n, width]);
}

function prepare(n: number, numRelations: number, st: Structure): Prepared {
  const out: Prepared = {};
  if (st.edges.length > 0) {
    out.edge = {
      pick: [oneHot(st.edges.map((e) => e.s), n), oneHot(st.edges.map((e) => e.t), n)],
      rel: oneHot(st.edges.map((e) => e.r), Math.max(1, numRelations)),
      // token order after reshape: e0.src, e0.tgt, e1.src, ...
      scatter: incidence(n, st.edges.flatMap((e) => [e.s, e.t])),
    };
  }
  if (st.triangles.length > 0) {
    out.tri = {
      pick: [0, 1, 2].map((k) => oneHot(st.triangles.map((t) => t[k]), n)) as [tf.Tensor2D, tf.Tensor2D, tf.Tensor2D],
      scatter: incidence(n, st.triangles.flat()),
    };
  }
  return out;
}

function disposePrepared(p: Prepared): void {
  p.edge?.pick.forEach((t) => t.dispose());
  p.edge?.rel.dispose();
  p.edge?.scatter.dispose();
  p.tri?.pick.forEach((t) => t.dispose());
  p.tri?.scatter.dispose();
}

class GtModel {
  readonly params: Params;
  private win: tf.Variable; private rel: tf.Variable; private pos: tf.Variable;
  private we: tf.Variable; private wt: tf.Variable; private g: tf.Variable; private be: tf.Variable;
  private bil: tf.Variable; private bias: tf.Variable;
  private edgeBlocks: Block[];
  private triBlocks: Block[];

  constructor(inputDim: number, numRelations: number, private cfg: GeometricTransformerConfig) {
    const h = cfg.hiddenDim;
    const p = (this.params = new Params(cfg.seed));
    this.win = p.glorot([inputDim, h]);
    this.rel = p.normal([Math.max(1, numRelations), h]);
    this.pos = p.normal([2, h]);
    this.edgeBlocks = Array.from({ length: cfg.numLayers }, () => new Block(p, h, cfg.numHeads));
    this.triBlocks = Array.from({ length: cfg.numLayers }, () => new Block(p, h, cfg.numHeads));
    this.we = p.glorot([h, h]);
    this.wt = p.glorot([h, h]);
    this.g = p.const([h], 1);
    this.be = p.const([h], 0);
    this.bil = p.glorot([h, h]);
    this.bias = p.const([1], 0);
  }

  /** Node representations Z [N, h], using only the prepared edges / triangles as messages. */
  encode(x: tf.Tensor2D, st: Prepared): tf.Tensor2D {
    const h = this.cfg.hiddenDim;
    const H = x.matMul(this.win);
    let mix: tf.Tensor = H;

    if (st.edge) {
      const { pick, rel, scatter } = st.edge;
      const r = rel.matMul(this.rel);
      const [p0, p1] = tf.split(this.pos, 2, 0);
      let tokens = tf.stack([pick[0].matMul(H).add(r).add(p0), pick[1].matMul(H).add(r).add(p1)], 1) as tf.Tensor3D;
      for (const blk of this.edgeBlocks) tokens = blk.call(tokens);
      mix = mix.add(scatter.matMul(tokens.reshape([-1, h])).matMul(this.we));
    }

    if (st.tri) {
      const { pick, scatter } = st.tri;
      let tokens = tf.stack(pick.map((p) => p.matMul(H)), 1) as tf.Tensor3D;
      for (const blk of this.triBlocks) tokens = blk.call(tokens);
      mix = mix.add(scatter.matMul(tokens.reshape([-1, h])).matMul(this.wt));
    }

    return layerNorm(mix, this.g, this.be) as tf.Tensor2D;
  }

  /** Logits that s -> t is a link, for pairs given as one-hot selectors [P, N]. */
  score(z: tf.Tensor2D, s: tf.Tensor2D, t: tf.Tensor2D): tf.Tensor1D {
    return s.matMul(z).matMul(this.bil).mul(t.matMul(z)).sum(1).add(this.bias) as tf.Tensor1D;
  }

  dispose(): void {
    this.params.dispose();
  }
}

// ---------------------------------------------------------------------------
// Training and refinement

export interface RefinementResult {
  embeddings: Map<string, number[]>;
  report: RefinementReport;
}

/**
 * Train the Geometric Transformer on this graph (directed link prediction),
 * evaluate it on held-out pairs, and return node embeddings computed with the
 * trained weights over the full graph (L2-normalized, hiddenDim dimensions).
 */
export async function trainAndRefine(
  nodeEmbeddings: Map<string, number[]>,
  edges: GtEdge[],
  config: Partial<GeometricTransformerConfig> = {},
  onProgress?: (fraction: number, message: string) => void
): Promise<RefinementResult> {
  const cfg = { ...DEFAULT_GT_CONFIG, ...config };
  if (cfg.hiddenDim % cfg.numHeads !== 0) throw new Error('hiddenDim must be divisible by numHeads');
  await tf.ready();

  const ids = [...nodeEmbeddings.keys()];
  const index = new Map(ids.map((id, i) => [id, i]));
  const X = ids.map((id) => nodeEmbeddings.get(id)!);
  const dims = new Set(X.map((v) => v.length));
  if (dims.size !== 1) throw new Error(`Inconsistent embedding dimensions: ${[...dims].join(', ')}`);

  const relations = [...new Set(edges.map((e) => e.relationType))].sort();
  const relIndex = new Map(relations.map((r, i) => [r, i]));
  const all: IndexedEdge[] = edges
    .filter((e) => index.has(e.source) && index.has(e.target) && e.source !== e.target)
    .map((e) => ({ s: index.get(e.source)!, t: index.get(e.target)!, r: relIndex.get(e.relationType)! }));

  // Split by ordered pair, so another relation of a held-out pair cannot leak it.
  const pairKey = (s: number, t: number) => s * ids.length + t;
  const pairs = [...new Set(all.map((e) => pairKey(e.s, e.t)))];
  if (pairs.length < cfg.minPairs) throw new TooFewEdgesError(pairs.length, cfg.minPairs);

  const rand = mulberry32(cfg.seed);
  const nTest = Math.max(2, Math.round(pairs.length * cfg.testFraction));
  const testPairs = new Set(shuffle(pairs, rand).slice(0, nTest));
  const trainEdges = all.filter((e) => !testPairs.has(pairKey(e.s, e.t)));
  const trainPairs = [...new Set(trainEdges.map((e) => pairKey(e.s, e.t)))];
  const linked = new Set(pairs);

  const capTriangles = (t: [number, number, number][]) =>
    t.length <= cfg.maxTriangles ? t : shuffle(t, mulberry32(cfg.seed + 1)).slice(0, cfg.maxTriangles);
  const trainTriangles = capTriangles(findTriangles(ids.length, trainEdges));
  const fullTriangles = capTriangles(findTriangles(ids.length, all));

  const n = ids.length;
  const negatives = createNegativeSampler(n, linked, nTest * 5, rand);
  const unpair = (keys: number[]): [number[], number[]] => [keys.map((k) => Math.floor(k / n)), keys.map((k) => k % n)];

  // Fixed evaluation set: held-out links vs pairs that are not linked at all.
  const [testS, testT] = unpair([...testPairs]);
  const [negS, negT] = unpair(negatives.evaluation);

  const inputCosine = auc(
    testS.map((s, i) => cosine(X[s], X[testT[i]])),
    negS.map((s, i) => cosine(X[s], X[negT[i]]))
  );

  const x = tf.tensor2d(X);
  const model = new GtModel(X[0].length, relations.length, cfg);
  const train = prepare(n, relations.length, { edges: trainEdges, triangles: trainTriangles });
  const full = prepare(n, relations.length, { edges: all, triangles: fullTriangles });
  const evalSel = [oneHot(testS, n), oneHot(testT, n), oneHot(negS, n), oneHot(negT, n)] as const;
  const evaluate = (st: Prepared) =>
    tf.tidy(() => {
      const z = model.encode(x, st);
      const pos = Array.from(model.score(z, evalSel[0], evalSel[1]).dataSync());
      const neg = Array.from(model.score(z, evalSel[2], evalSel[3]).dataSync());
      return auc(pos, neg);
    });

  // Disposed in finally, so a failure mid-training (e.g. an allocation error)
  // does not leave them in the tfjs engine for the life of the server
  let optimizer: tf.Optimizer | null = null;
  let trSel: readonly tf.Tensor2D[] = [];
  let negSel: readonly tf.Tensor2D[] = [];

  try {
    const untrained = evaluate(train);
    optimizer = tf.train.adam(cfg.learningRate);
    const [trS, trT] = unpair(trainPairs);
    trSel = [oneHot(trS, n), oneHot(trT, n)];
    let finalLoss = NaN;

    for (let epoch = 0; epoch < cfg.epochs; epoch++) {
      // Fresh negatives each epoch, never a held-out pair nor an evaluation negative.
      const [ns, nt] = unpair(negatives.training(trS.length));
      negSel = [oneHot(ns, n), oneHot(nt, n)];
      const loss = optimizer.minimize(() => {
        const z = model.encode(x, train);
        const logits = tf.concat([model.score(z, trSel[0], trSel[1]), model.score(z, negSel[0], negSel[1])]);
        const labels = tf.concat([tf.ones([trS.length]), tf.zeros([ns.length])]);
        return tf.losses.sigmoidCrossEntropy(labels, logits) as tf.Scalar;
      }, true, model.params.vars);
      finalLoss = (await loss!.data())[0];
      loss!.dispose();
      negSel.forEach((t) => t.dispose());
      negSel = [];
      if (epoch % 10 === 0 || epoch === cfg.epochs - 1) {
        onProgress?.((epoch + 1) / cfg.epochs, `Training: epoch ${epoch + 1}/${cfg.epochs}, loss ${finalLoss.toFixed(3)}`);
      }
      // Training is synchronous on the CPU backend: yield every epoch so the
      // server keeps answering other requests
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    optimizer.dispose();
    optimizer = null;
    trSel.forEach((t) => t.dispose());
    trSel = [];

    const trained = evaluate(train);

    // Final embeddings: trained weights, all edges and triangles as context.
    const z = tf.tidy(() => {
      const enc = model.encode(x, full);
      return enc.div(enc.norm('euclidean', 1, true).maximum(1e-8)) as tf.Tensor2D;
    });
    const rows = (await z.array()) as number[][];
    z.dispose();

    return {
      embeddings: new Map(ids.map((id, i) => [id, rows[i]])),
      report: {
        nodes: n,
        trainPairs: trainPairs.length,
        testPairs: testS.length,
        triangles: fullTriangles.length,
        epochs: cfg.epochs,
        finalLoss,
        auc: { inputCosine, untrained, trained },
        improved: trained > inputCosine,
        outputDim: cfg.hiddenDim,
      },
    };
  } finally {
    optimizer?.dispose();
    trSel.forEach((t) => t.dispose());
    negSel.forEach((t) => t.dispose());
    model.dispose();
    x.dispose();
    disposePrepared(train);
    disposePrepared(full);
    evalSel.forEach((t) => t.dispose());
  }
}
