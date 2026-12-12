// DEMOCRITUS - Embedding refinement API
// Trains the Geometric Transformer on the submitted graph (directed link
// prediction), evaluates it on held-out links, and returns the refined
// embeddings with that evaluation. See lib/embeddings/transformer.ts.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { CausalGraph } from '@/lib/graph/CausalGraph';
import {
  DEFAULT_GT_CONFIG,
  TooFewEdgesError,
  trainAndRefine,
  type RefinementReport,
} from '@/lib/embeddings/transformer';
import { createComplexBuilder } from '@/lib/embeddings/simplicial';
import type { CausalNode, CausalEdge } from '@/types/graph';

export const runtime = 'nodejs';
// Training runs on the CPU backend: ~2 s for 30 nodes, ~20 s for 80 nodes / 550 edges.
export const maxDuration = 120;

// The transformer gathers and scatters with dense [edges x nodes] matrices
// (see lib/embeddings/transformer.ts), about ten of them: memory and time grow
// with edges x nodes. 5M keeps the buffers to a few hundred MB.
const MAX_EDGE_NODE_PRODUCT = 5_000_000;

const ComputeRequestSchema = z.object({
  nodes: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        type: z.string().optional(),
        domain: z.string().optional(),
      })
    )
    .max(2000),
  edges: z
    .array(
      z.object({
        id: z.string(),
        source: z.string(),
        target: z.string(),
        relationType: z.string(),
        confidence: z.number().optional(),
      })
    )
    .max(20000),
  embeddings: z.record(z.string(), z.array(z.number())),
  config: z
    .object({
      hiddenDim: z.number().int().min(8).max(128).optional(),
      numHeads: z.number().int().min(1).max(8).optional(),
      numLayers: z.number().int().min(1).max(3).optional(),
      epochs: z.number().int().min(1).max(300).optional(),
      seed: z.number().int().optional(),
    })
    .optional(),
});

interface ComputeResponse {
  success: boolean;
  refinedEmbeddings?: Record<string, number[]>;
  report?: RefinementReport;
  complexStats?: {
    numVertices: number;
    numEdges: number;
    numTriangles: number;
    avgDegree: number;
    avgClustering: number;
    density: number;
  };
  error?: string;
  code?: string;
}

/**
 * POST /api/embeddings/compute
 *
 * Body: nodes, edges, embeddings (Record<nodeId, number[]>), optional config.
 * 200: refinedEmbeddings (L2-normalized, report.outputDim dims) and report
 *      (held-out AUC of the trained model vs input cosine and untrained model;
 *      report.improved says whether the refinement beat the input embeddings).
 * 422: too few linked pairs to train and evaluate.
 */
export async function POST(request: NextRequest): Promise<NextResponse<ComputeResponse>> {
  try {
    // Parse and validate request body
    const body = await request.json();
    const parseResult = ComputeRequestSchema.safeParse(body);

    if (!parseResult.success) {
      return NextResponse.json(
        {
          success: false,
          error: `Validation error: ${parseResult.error.issues.map((i) => i.message).join(', ')}`,
        },
        { status: 400 }
      );
    }

    const { nodes, edges, embeddings, config } = parseResult.data;

    if (nodes.length * edges.length > MAX_EDGE_NODE_PRODUCT) {
      return NextResponse.json(
        {
          success: false,
          error: `Graph too large to refine (${nodes.length} nodes x ${edges.length} edges; at most ${MAX_EDGE_NODE_PRODUCT.toLocaleString('en-US')})`,
        },
        { status: 413 }
      );
    }

    // Validate that we have embeddings for all nodes
    for (const node of nodes) {
      if (!embeddings[node.id]) {
        return NextResponse.json(
          {
            success: false,
            error: `Missing embedding for node: ${node.id}`,
          },
          { status: 400 }
        );
      }
    }

    // Build the causal graph
    const graph = new CausalGraph();

    for (const node of nodes) {
      graph.addNode(node as CausalNode);
    }

    for (const edge of edges) {
      try {
        graph.addEdge(edge as CausalEdge);
      } catch (e) {
        // Skip edges with missing nodes
        console.warn(`Skipping edge ${edge.id}: ${(e as Error).message}`);
      }
    }

    // Check minimum requirements
    if (graph.getNodeCount() < 2) {
      return NextResponse.json(
        {
          success: false,
          error: 'Need at least 2 nodes for embedding computation',
        },
        { status: 400 }
      );
    }

    // Get simplicial complex stats
    const complexBuilder = createComplexBuilder(graph);
    const complexStats = complexBuilder.getComplexStats();

    // Convert embeddings to Map
    const embeddingMap = new Map<string, number[]>(nodes.map((node) => [node.id, embeddings[node.id]]));

    // Check embedding dimension consistency
    const embDims = new Set(Array.from(embeddingMap.values()).map((v) => v.length));
    if (embDims.size > 1) {
      return NextResponse.json(
        {
          success: false,
          error: `Inconsistent embedding dimensions: ${[...embDims].join(', ')}`,
        },
        { status: 400 }
      );
    }

    try {
      const { embeddings: refined, report } = await trainAndRefine(
        embeddingMap,
        graph.getAllEdges(),
        config ?? {}
      );
      return NextResponse.json({
        success: true,
        refinedEmbeddings: Object.fromEntries(refined),
        report,
        complexStats,
      });
    } catch (error) {
      if (error instanceof TooFewEdgesError) {
        return NextResponse.json(
          { success: false, code: 'too_few_edges', error: error.message, complexStats },
          { status: 422 }
        );
      }
      throw error;
    }
  } catch (error) {
    console.error('Embedding computation error:', error);

    return NextResponse.json(
      {
        success: false,
        error: `Computation error: ${(error as Error).message}`,
      },
      { status: 500 }
    );
  }
}

/**
 * GET /api/embeddings/compute
 *
 * Returns the default configuration for the Geometric Transformer
 */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json({
    config: DEFAULT_GT_CONFIG,
    description:
      'Geometric Transformer trained per request on the submitted graph (directed link prediction), ' +
      'with held-out AUC reported against input-embedding cosine and the untrained model',
  });
}
