// DEMOCRITUS - Triple Extraction API Route
// Module 4: Extract structured (source, relation, target) triples

import { NextRequest, NextResponse } from 'next/server';
import { llmErrorResponse } from '@/lib/llm/errors';
import { z } from 'zod';
import { createJsonMessage, DEFAULT_MODEL } from '@/lib/llm/anthropic';
import { tripleExtractionSchema, batchTripleExtractionSchema } from '@/lib/llm/schemas';
import { llmRequestOptionsShape } from '@/lib/llm/models';
import { getUserApiKey } from '@/lib/api-key';
import {
  tripleExtractionPrompt,
  TRIPLE_EXTRACTION_SYSTEM,
  batchTripleExtractionPrompt,
} from '@/lib/llm/prompts/triple-extraction';
import { normalizeConceptName, generateEdgeId } from '@/lib/graph/CausalGraph';

// Request validation schema for single statement
const singleRequestSchema = z.object({
  statement: z.string().trim().min(1, 'Statement is required').max(2000),
  statementId: z.string().max(200).optional(),
  projectId: z.string().max(100).optional(),
  ...llmRequestOptionsShape,
});

// Request validation schema for batch extraction
const batchRequestSchema = z.object({
  statements: z
    .array(z.string().trim().min(1).max(2000))
    .min(1, 'At least one statement is required')
    .max(50),
  projectId: z.string().max(100).optional(),
  ...llmRequestOptionsShape,
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    // Check if batch or single request
    if (Array.isArray(body.statements)) {
      return await handleBatchExtraction(body, request.signal, getUserApiKey(request));
    } else {
      return await handleSingleExtraction(body, request.signal, getUserApiKey(request));
    }
  } catch (error) {
    return llmErrorResponse(error, 'Failed to extract triples');
  }
}

async function handleSingleExtraction(body: unknown, signal: AbortSignal, apiKey: string | undefined) {
  const { statement, statementId, model, maxTokens } = singleRequestSchema.parse(body);

  // Generate the prompt
  const prompt = tripleExtractionPrompt(statement);

  // Call Claude API with optional API key
  const response = await createJsonMessage(prompt, tripleExtractionSchema, {
    model: model ?? DEFAULT_MODEL,
    systemPrompt: TRIPLE_EXTRACTION_SYSTEM,
    apiKey,
    signal,
    maxTokens,
  });

  // Process triples: normalize concept names and generate IDs
  const triplesWithMetadata = response.triples.map((triple) => {
    const normalizedSource = normalizeConceptName(triple.source);
    const normalizedTarget = normalizeConceptName(triple.target);

    return {
      id: generateEdgeId(normalizedSource, normalizedTarget, triple.relation),
      source: triple.source,
      sourceNormalized: normalizedSource,
      target: triple.target,
      targetNormalized: normalizedTarget,
      relation: triple.relation,
      confidence: triple.confidence,
      statementId,
      statement,
    };
  });

  // Extract unique concepts
  const concepts = new Map<string, { name: string; normalized: string }>();
  for (const triple of triplesWithMetadata) {
    if (!concepts.has(triple.sourceNormalized)) {
      concepts.set(triple.sourceNormalized, {
        name: triple.source,
        normalized: triple.sourceNormalized,
      });
    }
    if (!concepts.has(triple.targetNormalized)) {
      concepts.set(triple.targetNormalized, {
        name: triple.target,
        normalized: triple.targetNormalized,
      });
    }
  }

  return NextResponse.json({
    triples: triplesWithMetadata,
    concepts: Array.from(concepts.values()),
    statement,
    count: triplesWithMetadata.length,
  });
}

async function handleBatchExtraction(body: unknown, signal: AbortSignal, apiKey: string | undefined) {
  const { statements, model, maxTokens } = batchRequestSchema.parse(body);

  // Generate the batch prompt
  const prompt = batchTripleExtractionPrompt(statements);

  // Call Claude API with optional API key
  const response = await createJsonMessage(prompt, batchTripleExtractionSchema, {
    model: model ?? DEFAULT_MODEL,
    systemPrompt: TRIPLE_EXTRACTION_SYSTEM,
    apiKey,
    signal,
    maxTokens,
  });

  // Process all results
  const allTriples: Array<{
    id: string;
    source: string;
    sourceNormalized: string;
    target: string;
    targetNormalized: string;
    relation: string;
    confidence: number;
    statementIndex: number;
    statement: string;
  }> = [];

  const concepts = new Map<string, { name: string; normalized: string }>();

  for (const result of response.results) {
    const statement = statements[result.statementIndex];
    if (statement === undefined) continue; // model returned an out-of-range index

    for (const triple of result.triples) {
      const normalizedSource = normalizeConceptName(triple.source);
      const normalizedTarget = normalizeConceptName(triple.target);

      allTriples.push({
        id: generateEdgeId(normalizedSource, normalizedTarget, triple.relation),
        source: triple.source,
        sourceNormalized: normalizedSource,
        target: triple.target,
        targetNormalized: normalizedTarget,
        relation: triple.relation,
        confidence: triple.confidence,
        statementIndex: result.statementIndex,
        statement,
      });

      if (!concepts.has(normalizedSource)) {
        concepts.set(normalizedSource, {
          name: triple.source,
          normalized: normalizedSource,
        });
      }
      if (!concepts.has(normalizedTarget)) {
        concepts.set(normalizedTarget, {
          name: triple.target,
          normalized: normalizedTarget,
        });
      }
    }
  }

  return NextResponse.json({
    triples: allTriples,
    concepts: Array.from(concepts.values()),
    statementCount: statements.length,
    tripleCount: allTriples.length,
  });
}
