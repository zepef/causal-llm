// DEMOCRITUS - Test API Key Route
// Validates an Anthropic API key with a free, model-independent API call

import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const apiKey: unknown = body?.apiKey;

    if (typeof apiKey !== 'string' || apiKey.trim() === '') {
      return NextResponse.json(
        { error: 'API key is required' },
        { status: 400 }
      );
    }

    // Create a client with the provided key
    const anthropic = new Anthropic({
      apiKey: apiKey.trim(),
    });

    // Listing models authenticates the key without generating tokens, and does
    // not break when a given model ID is retired.
    await anthropic.models.list({ limit: 1 });

    return NextResponse.json({ valid: true });
  } catch (error) {
    console.error('API key test failed:', error);

    if (error instanceof Anthropic.AuthenticationError) {
      return NextResponse.json(
        { error: 'Invalid API key' },
        { status: 401 }
      );
    }

    if (error instanceof Anthropic.PermissionDeniedError) {
      return NextResponse.json(
        { error: 'This API key does not have permission to use the API' },
        { status: 403 }
      );
    }

    if (error instanceof Anthropic.RateLimitError) {
      return NextResponse.json(
        { error: 'Rate limited while validating the key, try again shortly' },
        { status: 429 }
      );
    }

    return NextResponse.json(
      { error: 'Failed to validate API key' },
      { status: 500 }
    );
  }
}
