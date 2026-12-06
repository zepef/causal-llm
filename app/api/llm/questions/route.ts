// DEMOCRITUS - Question Generation API Route
// Module 2: Generate targeted causal queries

import { NextRequest, NextResponse } from 'next/server';
import { llmErrorResponse } from '@/lib/llm/errors';
import { z } from 'zod';
import { createJsonMessage, DEFAULT_MODEL } from '@/lib/llm/anthropic';
import { questionGenerationSchema } from '@/lib/llm/schemas';
import { llmRequestOptionsShape } from '@/lib/llm/models';
import { getUserApiKey } from '@/lib/api-key';
import {
  questionGenerationPrompt,
  QUESTION_GENERATION_SYSTEM,
} from '@/lib/llm/prompts/question-generation';

// Request validation schema
const requestSchema = z.object({
  topic: z.string().trim().min(1, 'Topic is required').max(500),
  context: z.string().max(4000).optional(),
  existingQuestions: z.array(z.string().max(1000)).max(100).optional(),
  topicId: z.string().max(200).optional(),
  projectId: z.string().max(100).optional(),
  ...llmRequestOptionsShape,
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { topic, context, existingQuestions, topicId, model, maxTokens } = requestSchema.parse(body);

    // Generate the prompt
    const prompt = questionGenerationPrompt(topic, context, existingQuestions);

    // Call Claude API with optional API key
    const response = await createJsonMessage(prompt, questionGenerationSchema, {
      model: model ?? DEFAULT_MODEL,
      systemPrompt: QUESTION_GENERATION_SYSTEM,
      apiKey: getUserApiKey(request),
      signal: request.signal,
      maxTokens,
    });

    // Add IDs to questions
    const questionsWithMetadata = response.questions.map((question, index) => ({
      id: `question-${Date.now()}-${index}`,
      ...question,
      topicId,
      topic,
    }));

    return NextResponse.json({
      questions: questionsWithMetadata,
      topic,
      count: questionsWithMetadata.length,
    });
  } catch (error) {
    return llmErrorResponse(error, 'Failed to generate questions');
  }
}
