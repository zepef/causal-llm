// DEMOCRITUS - Claude model catalogue and per-request LLM options
// Single source of truth for model IDs. Safe to import from client and server code.

import { z } from 'zod';

export const LLM_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (most capable)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (balanced)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest, cheapest)' },
] as const;

export type LlmModelId = (typeof LLM_MODELS)[number]['id'];

const MODEL_IDS = LLM_MODELS.map((m) => m.id) as [LlmModelId, ...LlmModelId[]];

/** Default model for causal extraction (topics, questions, statements, triples). */
export const DEFAULT_MODEL: LlmModelId = 'claude-opus-5-5';

/** Cheaper model for high-volume, low-stakes calls (API key test, embedding sketch). */
export const FAST_MODEL: LlmModelId = 'claude-haiku-5-5';

/**
 * Output budget per request. Current models think adaptively and thinking tokens
 * count against max_tokens, so the floor is kept well above the visible answer size.
 */
export const MIN_MAX_TOKENS = 2000;
export const MAX_MAX_TOKENS = 32000;
export const DEFAULT_MAX_TOKENS = 16000;

export function isLlmModelId(value: unknown): value is LlmModelId {
  return typeof value === 'string' && (MODEL_IDS as readonly string[]).includes(value);
}

/**
 * Fields every LLM route accepts in its JSON body, in addition to its own payload.
 * Spread into each route's zod object schema.
 */
export const llmRequestOptionsShape = {
  apiKey: z.string().min(1).optional(),
  model: z.enum(MODEL_IDS).optional(),
  maxTokens: z.number().int().min(MIN_MAX_TOKENS).max(MAX_MAX_TOKENS).optional(),
};

export const llmRequestOptionsSchema = z.object(llmRequestOptionsShape);
export type LlmRequestOptions = z.infer<typeof llmRequestOptionsSchema>;
