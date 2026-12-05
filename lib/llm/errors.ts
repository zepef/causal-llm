// DEMOCRITUS - Error responses shared by the LLM routes

import { NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

export class MissingApiKeyError extends Error {
  constructor() {
    super(
      'No Anthropic API key: enter yours in Settings. ' +
        "The server's ANTHROPIC_API_KEY is only used when the app is protected by APP_PASSWORD."
    );
    this.name = 'MissingApiKeyError';
  }
}

export function llmErrorResponse(error: unknown, message: string): NextResponse {
  if (error instanceof z.ZodError) {
    return NextResponse.json({ error: 'Invalid request', details: error.issues }, { status: 400 });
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
  console.error(`${message}:`, error);
  return NextResponse.json({ error: message, details: String(error) }, { status: 500 });
}
