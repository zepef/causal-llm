// DEMOCRITUS - Server-side API key resolution
// The user's Anthropic key lives in an httpOnly cookie set by
// /api/settings/api-key, so page scripts (and any injected script) can use the
// app but never read the key itself. The server's ANTHROPIC_API_KEY is the
// fallback, only where serverApiKeyAllowed() (see lib/llm/anthropic.ts).

import type { NextRequest } from 'next/server';
import { serverApiKeyAllowed } from '@/lib/auth/access';

export const API_KEY_COOKIE = 'democritus_api_key';
export const API_KEY_MAX_LENGTH = 512;
export const API_KEY_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export function getUserApiKey(request: NextRequest): string | undefined {
  const value = request.cookies.get(API_KEY_COOKIE)?.value?.trim();
  return value ? value : undefined;
}

/** The server has ANTHROPIC_API_KEY set and may spend it for this caller. */
export function serverApiKeyUsable(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY) && serverApiKeyAllowed();
}

/** Last four characters, enough to tell keys apart without revealing them. */
export function keyHint(key: string): string {
  return key.length > 8 ? `…${key.slice(-4)}` : '…';
}
