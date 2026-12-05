// DEMOCRITUS - Anthropic key validation shared by the settings routes

import Anthropic from '@anthropic-ai/sdk';

export type KeyCheck =
  | { ok: true }
  | { ok: false; status: number; error: string };

/** Listing models authenticates the key without generating tokens. */
export async function validateAnthropicKey(apiKey: string): Promise<KeyCheck> {
  try {
    await new Anthropic({ apiKey }).models.list({ limit: 1 });
    return { ok: true };
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      return { ok: false, status: 401, error: 'Invalid API key' };
    }
    if (error instanceof Anthropic.PermissionDeniedError) {
      return { ok: false, status: 403, error: 'This API key does not have permission to use the API' };
    }
    if (error instanceof Anthropic.RateLimitError) {
      return { ok: false, status: 429, error: 'Rate limited while validating the key, try again shortly' };
    }
    console.error('API key validation failed:', error);
    return { ok: false, status: 502, error: 'Could not reach the Anthropic API to validate the key' };
  }
}
