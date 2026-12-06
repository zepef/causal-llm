// DEMOCRITUS - Topic Expansion API Route
// Module 1: BFS expansion of topics via LLM

import { NextRequest, NextResponse } from 'next/server';
import { llmErrorResponse } from '@/lib/llm/errors';
import { z } from 'zod';
import { createJsonMessage, DEFAULT_MODEL } from '@/lib/llm/anthropic';
import { topicExpansionSchema } from '@/lib/llm/schemas';
import { llmRequestOptionsShape } from '@/lib/llm/models';
import { getUserApiKey } from '@/lib/api-key';
import {
  topicExpansionPrompt,
  TOPIC_EXPANSION_SYSTEM,
} from '@/lib/llm/prompts/topic-expansion';

// Request validation schema
const requestSchema = z.object({
  topic: z.string().trim().min(1, 'Topic is required').max(500),
  depth: z.number().int().min(0).max(10).default(0),
  maxDepth: z.number().int().min(1).max(10).default(5),
  context: z.string().max(4000).optional(),
  projectId: z.string().max(100).optional(),
  ...llmRequestOptionsShape,
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { topic, depth, maxDepth, context, model, maxTokens } = requestSchema.parse(body);

    // Don't expand if at max depth
    if (depth >= maxDepth) {
      return NextResponse.json({
        subtopics: [],
        message: 'Maximum depth reached',
      });
    }

    // Generate the prompt
    const prompt = topicExpansionPrompt(topic, depth, maxDepth, context);

    // Call Claude API with optional API key
    const response = await createJsonMessage(prompt, topicExpansionSchema, {
      model: model ?? DEFAULT_MODEL,
      systemPrompt: TOPIC_EXPANSION_SYSTEM,
      apiKey: getUserApiKey(request),
      signal: request.signal,
      maxTokens,
    });

    // Add IDs and depth to subtopics
    const subtopicsWithMetadata = response.subtopics.map((subtopic, index) => ({
      id: `topic-${Date.now()}-${index}`,
      ...subtopic,
      depth: depth + 1,
      parentTopic: topic,
    }));

    return NextResponse.json({
      subtopics: subtopicsWithMetadata,
      parentTopic: topic,
      depth: depth,
    });
  } catch (error) {
    return llmErrorResponse(error, 'Failed to expand topic');
  }
}
