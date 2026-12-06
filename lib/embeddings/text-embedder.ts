// DEMOCRITUS - Semantic text embeddings (server only)
// Runs a sentence-embedding model locally with transformers.js / ONNX Runtime:
// no API key, no per-call cost, concept labels never leave the server.
// The model is downloaded from the Hugging Face Hub on first use, then cached.

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FeatureExtractionPipeline } from '@huggingface/transformers';

/** Sentence-transformers model; override with EMBEDDING_MODEL (any feature-extraction ONNX model). */
export const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL ?? 'Xenova/all-MiniLM-L6-v2';

const BATCH_SIZE = 64;

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;

function getExtractor(): Promise<FeatureExtractionPipeline> {
  extractorPromise ??= (async () => {
    const { env, pipeline } = await import('@huggingface/transformers');
    // Default cache is inside node_modules, read-only on serverless hosts.
    if (process.env.TRANSFORMERS_CACHE) env.cacheDir = process.env.TRANSFORMERS_CACHE;
    else if (process.env.VERCEL) env.cacheDir = join(tmpdir(), 'transformers-cache');
    // 8-bit quantized weights: ~4x smaller download, negligible quality loss for this use.
    return pipeline('feature-extraction', EMBEDDING_MODEL, { dtype: 'q8' });
  })().catch((error) => {
    extractorPromise = null; // allow a retry after e.g. a network failure
    throw error;
  });
  return extractorPromise;
}

export interface EmbeddingBatch {
  vectors: number[][];
  model: string;
  dimension: number;
}

/**
 * Embed texts as L2-normalized mean-pooled sentence vectors, so cosine
 * similarity is a dot product and Euclidean distance is monotonic in it.
 */
export async function embedTexts(texts: string[]): Promise<EmbeddingBatch> {
  if (texts.length === 0) return { vectors: [], model: EMBEDDING_MODEL, dimension: 0 };

  const extractor = await getExtractor();
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const output = await extractor(texts.slice(i, i + BATCH_SIZE), {
      pooling: 'mean',
      normalize: true,
    });
    vectors.push(...(output.tolist() as number[][]));
    output.dispose();
  }

  return { vectors, model: EMBEDDING_MODEL, dimension: vectors[0].length };
}
