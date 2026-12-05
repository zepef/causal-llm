// DEMOCRITUS - Statement Generation API Route
// Module 3: Generate isolated causal claims

import { NextRequest, NextResponse } from 'next/server';
import { llmErrorResponse } from '@/lib/llm/errors';
import { z } from 'zod';
import { createJsonMessage, DEFAULT_MODEL } from '@/lib/llm/anthropic';
import { llmRequestOptionsShape } from '@/lib/llm/models';
import {
  statementGenerationPrompt,
  STATEMENT_GENERATION_SYSTEM,
  type StatementGenerationResponse,
} from '@/lib/llm/prompts/statement-generation';

// Request validation schema
const requestSchema = z.object({
  question: z.string().min(1, 'Question is required'),
  context: z.string().optional(),
  questionId: z.string().optional(),
  projectId: z.string().optional(),
  ...llmRequestOptionsShape,
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { question, context, questionId, apiKey, model, maxTokens } = requestSchema.parse(body);

    // Generate the prompt
    const prompt = statementGenerationPrompt(question, context);

    // Call Claude API with optional API key
    const response = await createJsonMessage<StatementGenerationResponse>(prompt, {
      model: model ?? DEFAULT_MODEL,
      systemPrompt: STATEMENT_GENERATION_SYSTEM,
      apiKey,
      signal: request.signal,
      maxTokens,
    });

    // Add IDs to statements
    const statementsWithMetadata = response.statements.map((statement, index) => ({
      id: `statement-${Date.now()}-${index}`,
      ...statement,
      questionId,
      question,
    }));

    return NextResponse.json({
      statements: statementsWithMetadata,
      question,
      count: statementsWithMetadata.length,
    });
  } catch (error) {
    return llmErrorResponse(error, 'Failed to generate statements');
  }
}
