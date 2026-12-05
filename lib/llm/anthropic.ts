// DEMOCRITUS - Anthropic Claude API client
// Configured for causal knowledge extraction

import Anthropic from '@anthropic-ai/sdk';

// Create an Anthropic client with optional API key
// Falls back to ANTHROPIC_API_KEY environment variable if not provided
export function createAnthropicClient(apiKey?: string): Anthropic {
  return new Anthropic({
    apiKey: apiKey || process.env.ANTHROPIC_API_KEY,
  });
}

// Default client using environment variable
const anthropic = createAnthropicClient();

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

/**
 * Default model configuration
 */
// Current-generation models. Claude 5.x models reject non-default sampling
// parameters (temperature/top_p/top_k), so none are sent. They also think
// adaptively by default, and thinking counts toward max_tokens.
export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const FAST_MODEL = 'claude-haiku-5-5';

// Leaves room for adaptive thinking plus the JSON answer while staying under
// the SDK's non-streaming HTTP timeout.
const DEFAULT_MAX_TOKENS = 16000;

export interface MessageOptions {
  model?: string;
  maxTokens?: number;
  systemPrompt?: string;
  apiKey?: string;
}

/**
 * Create a message with Claude
 */
export async function createMessage(
  prompt: string,
  options: MessageOptions = {}
): Promise<string> {
  await checkRateLimit();

  const {
    model = DEFAULT_MODEL,
    maxTokens = DEFAULT_MAX_TOKENS,
    systemPrompt,
    apiKey,
  } = options;

  // Use provided API key or default client
  const client = apiKey ? createAnthropicClient(apiKey) : anthropic;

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
  });

  // Check why generation stopped before reading the content: a truncated or
  // declined answer would otherwise surface later as a confusing JSON error.
  const stopReason: string | null = response.stop_reason;
  if (stopReason === 'refusal') {
    throw new Error('The model declined to answer this request');
  }
  if (stopReason === 'max_tokens') {
    throw new Error(
      `Response truncated at max_tokens (${maxTokens}); increase maxTokens or reduce the request size`
    );
  }

  // A response can begin with thinking blocks: read the answer by type
  const textContent = response.content.find((block) => block.type === 'text');
  if (!textContent || textContent.type !== 'text') {
    throw new Error('No text content in response');
  }

  return textContent.text;
}

/**
 * Create a streaming message with Claude
 */
export async function* createStreamingMessage(
  prompt: string,
  options: MessageOptions = {}
): AsyncGenerator<string, void, unknown> {
  await checkRateLimit();

  const {
    model = DEFAULT_MODEL,
    maxTokens = DEFAULT_MAX_TOKENS,
    systemPrompt,
    apiKey,
  } = options;

  const client = apiKey ? createAnthropicClient(apiKey) : anthropic;

  const stream = client.messages.stream({
    model,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages: [
      {
        role: 'user',
        content: prompt,
      },
    ],
  });

  for await (const event of stream) {
    if (
      event.type === 'content_block_delta' &&
      event.delta.type === 'text_delta'
    ) {
      yield event.delta.text;
    }
  }
}

/**
 * Parse JSON from Claude's response, handling markdown code blocks
 */
export function parseJsonResponse<T>(response: string): T {
  // Try to extract JSON from markdown code blocks
  const jsonMatch = response.match(/```(?:json)?\s*([\s\S]*?)```/);
  const jsonStr = jsonMatch ? jsonMatch[1].trim() : response.trim();

  try {
    return JSON.parse(jsonStr) as T;
  } catch (error) {
    throw new Error(`Failed to parse JSON response: ${error}`);
  }
}

/**
 * Create a message and parse JSON response
 */
export async function createJsonMessage<T>(
  prompt: string,
  options: MessageOptions = {}
): Promise<T> {
  const response = await createMessage(prompt, options);
  return parseJsonResponse<T>(response);
}

// Export the client for direct use if needed
export { anthropic };
