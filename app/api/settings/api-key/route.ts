// DEMOCRITUS - API key storage
// GET reports whether a key is available, POST validates a key and stores it
// in an httpOnly cookie, DELETE removes it. The key is never sent back.

import { NextRequest, NextResponse } from 'next/server';
import {
  API_KEY_COOKIE,
  API_KEY_COOKIE_MAX_AGE,
  API_KEY_MAX_LENGTH,
  getUserApiKey,
  isSameOriginRequest,
  keyHint,
  serverApiKeyUsable,
} from '@/lib/api-key';
import { validateAnthropicKey } from '@/lib/llm/validate-key';

function status(userKey: string | undefined) {
  return {
    userKey: !!userKey,
    hint: userKey ? keyHint(userKey) : null,
    // The server key counts only where it may be spent for this caller
    serverKey: serverApiKeyUsable(),
  };
}

export async function GET(request: NextRequest) {
  return NextResponse.json(status(getUserApiKey(request)));
}

function crossOriginResponse() {
  return NextResponse.json({ error: 'Cross-origin requests are not allowed' }, { status: 403 });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return crossOriginResponse();
  // JSON only: a form posted from another site cannot send this content type
  // without a CORS preflight, which this route never answers
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^application\/json\b/i.test(contentType)) {
    return NextResponse.json({ error: 'Content-Type must be application/json' }, { status: 415 });
  }

  const body = await request.json().catch(() => null);
  const raw: unknown = body?.apiKey;
  const apiKey = typeof raw === 'string' ? raw.trim() : '';

  if (!apiKey || apiKey.length > API_KEY_MAX_LENGTH || /\s/.test(apiKey)) {
    return NextResponse.json({ error: 'A valid API key is required' }, { status: 400 });
  }

  const check = await validateAnthropicKey(apiKey);
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }

  const response = NextResponse.json(status(apiKey));
  response.cookies.set(API_KEY_COOKIE, apiKey, {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/api',
    maxAge: API_KEY_COOKIE_MAX_AGE,
  });
  return response;
}

export async function DELETE(request: NextRequest) {
  if (!isSameOriginRequest(request)) return crossOriginResponse();
  const response = NextResponse.json(status(undefined));
  response.cookies.set(API_KEY_COOKIE, '', { httpOnly: true, sameSite: 'strict', path: '/api', maxAge: 0 });
  return response;
}
