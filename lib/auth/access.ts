// DEMOCRITUS - Minimal access control
//
// Setting APP_PASSWORD protects every page and API route with HTTP Basic auth
// (see proxy.ts). Browsers resend the credentials on same-origin fetches, so
// the client code needs no change. Without APP_PASSWORD the app is open: fine
// on localhost, not on a public deployment.

import { createHash, timingSafeEqual } from 'node:crypto';

export const ACCESS_REALM = 'DEMOCRITUS';
const DEFAULT_USER = 'democritus';

export function isAccessProtected(): boolean {
  return Boolean(process.env.APP_PASSWORD);
}

// Hash both sides so the comparison is constant-time whatever the lengths.
function safeEqual(a: string, b: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** True when the Authorization header carries the configured user and password. */
export function isAuthorized(authorization: string | null): boolean {
  const password = process.env.APP_PASSWORD;
  if (!password) return true;
  if (!authorization?.startsWith('Basic ')) return false;

  let decoded: string;
  try {
    decoded = Buffer.from(authorization.slice(6).trim(), 'base64').toString('utf8');
  } catch {
    return false;
  }
  const separator = decoded.indexOf(':');
  if (separator < 0) return false;

  const user = decoded.slice(0, separator);
  const given = decoded.slice(separator + 1);
  const expectedUser = process.env.APP_USER || DEFAULT_USER;
  // Evaluate both comparisons: no early exit revealing which part was wrong.
  const userOk = safeEqual(user, expectedUser);
  const passwordOk = safeEqual(given, password);
  return userOk && passwordOk;
}

/**
 * The server's ANTHROPIC_API_KEY is spent on behalf of whoever calls the LLM
 * routes, so it is only used when those callers are authenticated, or under
 * `next dev`, which is not meant to be exposed. Otherwise callers bring their
 * own key (Settings).
 */
export function serverApiKeyAllowed(): boolean {
  return isAccessProtected() || process.env.NODE_ENV === 'development';
}
