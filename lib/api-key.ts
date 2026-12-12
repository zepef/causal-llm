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

/**
 * Whether a state-changing request comes from this app's own pages.
 * Browsers send Origin (and Sec-Fetch-Site) on cross-site POST and DELETE, so
 * a page elsewhere cannot set or remove the key even if the SameSite cookie
 * defence were bypassed. Requests without these headers are not from a
 * browser and are let through.
 * Sec-Fetch-Site is the browser's own comparison of the two origins and page
 * scripts cannot set it, so "same-origin" settles the question: the server may
 * not know its public host, when a reverse proxy rewrites Host without sending
 * X-Forwarded-Host. Hosts are compared only when the header does not settle it.
 */
export function isSameOriginRequest(request: NextRequest): boolean {
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite === 'same-origin') return true;
  if (fetchSite && fetchSite !== 'none') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  // Behind a reverse proxy the public host is in X-Forwarded-Host; behind
  // several, the header lists one host per proxy and the first is the client's
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0].trim();
  const hosts = [request.headers.get('host'), forwardedHost, request.nextUrl.host];
  try {
    const originHost = new URL(origin).host;
    return hosts.some((h) => h === originHost);
  } catch {
    return false;
  }
}

/** Last four characters, enough to tell keys apart without revealing them. */
export function keyHint(key: string): string {
  return key.length > 8 ? `…${key.slice(-4)}` : '…';
}
