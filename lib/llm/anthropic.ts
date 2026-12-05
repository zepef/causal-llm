// DEMOCRITUS - Anthropic Claude API client
// Configured for causal knowledge extraction

import Anthropic from '@anthropic-ai/sdk';
import { serverApiKeyAllowed } from '@/lib/auth/access';
import type { z } from 'zod';
import { LlmOutputError, MissingApiKeyError } from './errors';
import { DEFAULT_MAX_TOKENS, DEFAULT_MODEL } from './models';

/**
 * The caller's key if given; otherwise the server's ANTHROPIC_API_KEY, but
 * only where serverApiKeyAllowed() (authenticated deployment or `next dev`).
 */
export function resolveApiKey(clientKey?: string): string {
  if (clientKey) return clientKey;
  const serverKey = process.env.ANTHROPIC_API_KEY;
  if (serverKey && serverApiKeyAllowed()) return serverKey;
  throw new MissingApiKeyError();
}

export function createAnthropicClient(apiKey?: string): Anthropic {
  return new Anthropic({ apiKey: resolveApiKey(apiKey) });
}

// Rate limiting configuration
const RATE_LIMIT = {
  maxRequestsPerMinute: 50,
  requestQueue: [] as number[],
};

/**
 * Check and enforce rate limiting
 */
async function checkRateLimit(): Promise<void> {
  const now = Date.now();
  const oneMinuteAgo = now - 60000;

  // Remove old requests from queue
  RATE_LIMIT.requestQueue = RATE_LIMIT.requestQueue.filter(
    (timestamp) => timestamp > oneMinuteAgo
  );

  // If at limit, wait
  if (RATE_LIMIT.requestQueue.length >= RATE_LIMIT.maxRequestsPerMinute) {
    const oldestRequest = RATE_LIMIT.requestQueue[0];
    const waitTime = oldestRequest + 60000 - now;
    if (waitTime > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
  }

  // Add current request to queue
  RATE_LIMIT.requestQueue.push(now);
}

export { DEFAULT_MODEL, FAST_MODEL } from './models';

export interface CreateMessageOptions {
  model?: string;
  maxTokens?: number;
  systemPrompt?: string;
  apiKey?: string;
  /** Aborts the upstream call, e.g. the route's request.signal when the client stops. */
  signal?: AbortSignal;
}

/**
 * Create a message with Claude.
 *
 * No sampling parameters (temperature/top_p) are sent: current Claude models
 * reject them. Output variability is steered by the prompts instead.
 */
export async function createMessage(
  prompt: string,
  options: CreateMessageOptions = {}
): Promise<string> {
  await checkRateLimit();

  const {
    model = DEFAULT_MODEL,
    maxTokens = DEFAULT_MAX_TOKENS,
    systemPrompt,
    apiKey,
    signal,
  } = options;

  const client = createAnthropicClient(apiKey);

  const response = await client.messages.create({
    model,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages: [
      {
        role: 'user',
        content: prompt,
      },
    ],
  }, { signal });

  if (response.stop_reason === 'refusal') {
    throw new LlmOutputError(`model ${model} declined the request (stop_reason: refusal)`);
  }
  if (response.stop_reason === 'max_tokens') {
    throw new LlmOutputError(
      `response truncated at max_tokens=${maxTokens}; raise "Max Tokens" in Settings`
    );
  }

  // A response can begin with thinking blocks: read the answer by type
  const textContent = response.content.find((block) => block.type === 'text');
  if (!textContent || textContent.type !== 'text') {
    throw new LlmOutputError('the response contained no text');
  }

  return textContent.text;
}

/**
 * Parse JSON from Claude's response, handling markdown code blocks and text
 * around the JSON object.
 */
export function parseJsonResponse(response: string): unknown {
  const fenced = response.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidates = [fenced?.[1], response];
  const first = response.indexOf('{');
  const last = response.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(response.slice(first, last + 1));

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate.trim());
    } catch {
      // try the next candidate
    }
  }
  throw new LlmOutputError('the response was not valid JSON');
}

/**
 * Create a message, parse its JSON and validate it against a schema, so a
 * malformed answer fails here instead of deep in the client.
 */
export async function createJsonMessage<T>(
  prompt: string,
  schema: z.ZodType<T>,
  options: CreateMessageOptions = {}
): Promise<T> {
  const response = await createMessage(prompt, options);
  const parsed = schema.safeParse(parseJsonResponse(response));
  if (!parsed.success) {
    throw new LlmOutputError(
      `the response did not match the expected format (${parsed.error.issues[0]?.path.join('.') || 'root'})`
    );
  }
  return parsed.data;
}
