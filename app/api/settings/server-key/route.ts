// DEMOCRITUS - Whether LLM calls can fall back to the server's API key
// Tells the Settings page if a personal key is required. Never returns the key.

import { NextResponse } from 'next/server';
import { isAccessProtected, serverApiKeyAllowed } from '@/lib/auth/access';

export const dynamic = 'force-dynamic';

export function GET() {
  const configured = Boolean(process.env.ANTHROPIC_API_KEY);
  return NextResponse.json({
    accessProtected: isAccessProtected(),
    serverKeyConfigured: configured,
    serverKeyUsable: configured && serverApiKeyAllowed(),
  });
}
