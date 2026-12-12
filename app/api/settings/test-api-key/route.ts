// DEMOCRITUS - Test API Key Route
// Checks the key the app would use (the stored cookie, else the server key
// where it may be used) with a free, model-independent API call.

import { NextRequest, NextResponse } from 'next/server';
import { getUserApiKey, serverApiKeyUsable } from '@/lib/api-key';
import { validateAnthropicKey } from '@/lib/llm/validate-key';

export async function POST(request: NextRequest) {
  const apiKey =
    getUserApiKey(request) || (serverApiKeyUsable() ? process.env.ANTHROPIC_API_KEY : undefined);
  if (!apiKey) {
    return NextResponse.json({ error: 'No API key configured' }, { status: 400 });
  }

  const check = await validateAnthropicKey(apiKey);
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }
  return NextResponse.json({ valid: true });
}
