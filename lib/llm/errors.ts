// DEMOCRITUS - Error responses shared by the LLM routes

import { NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

/** A failure in the model's output (refusal, truncation, malformed or off-schema JSON). */
export class LlmOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmOutputError';
  }
}

export class MissingApiKeyError extends Error {
  constructor() {
    super(
      'No Anthropic API key: enter yours in Settings. ' +
        "The server's ANTHROPIC_API_KEY is only used when the app is protected by APP_PASSWORD."
    );
    this.name = 'MissingApiKeyError';
  }
}

/**
 * Map a route failure onto a status the client can act on. Upstream rate
 * limits and overloads keep a retryable status (429 / 503, with Retry-After)
 * instead of collapsing into a 500 that the client must not retry.
 */
export function llmErrorResponse(error: unknown, message: string): NextResponse {
  if (error instanceof z.ZodError) {
    return NextResponse.json({ error: 'Invalid request', details: error.issues }, { status: 400 });
  }
  if (error instanceof SyntaxError) {
    return NextResponse.json({ error: 'Request body is not valid JSON' }, { status: 400 });
  }
  if (error instanceof MissingApiKeyError) {
    return NextResponse.json(
      { error: 'Missing API key', code: 'missing_api_key', details: error.message },
      { status: 401 }
    );
  }
  if (error instanceof Anthropic.AuthenticationError) {
    return NextResponse.json(
      { error: 'Invalid API key', code: 'invalid_api_key', details: error.message },
      { status: 401 }
    );
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return NextResponse.json(
      { error: 'The API key is not allowed to use this model', code: 'permission_denied', details: error.message },
      { status: 403 }
    );
  }
  if (error instanceof LlmOutputError) {
    // Not retryable as is: the same request would fail the same way
    return NextResponse.json(
      { error: `${message}: ${error.message}`, code: 'bad_model_output', details: error.message },
      { status: 500 }
    );
  }
  if (error instanceof Anthropic.APIUserAbortError) {
    // The client went away (Stop): nobody reads this response.
    return NextResponse.json({ error: 'Request aborted', code: 'aborted' }, { status: 499 });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return NextResponse.json(
      { error: 'Anthropic API unreachable', code: 'upstream_unreachable', details: error.message },
      { status: 503 }
    );
  }
  if (error instanceof Anthropic.APIError && error.status !== undefined) {
    const retryAfter = error.headers?.get?.('retry-after');
    const headers = retryAfter ? { 'Retry-After': retryAfter } : undefined;
    if (error.status === 429) {
      return NextResponse.json(
        { error: 'Rate limited by the Anthropic API', code: 'rate_limited', details: error.message },
        { status: 429, headers }
      );
    }
    if (error.status >= 500) {
      // Includes 529 (overloaded).
      return NextResponse.json(
        { error: 'Anthropic API overloaded or failing', code: 'overloaded', details: error.message },
        { status: 503, headers }
      );
    }
  }
  // Unknown failures are logged, not echoed: their text can carry internals
  console.error(`${message}:`, error);
  return NextResponse.json({ error: message }, { status: 500 });
}
