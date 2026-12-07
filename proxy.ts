// DEMOCRITUS - Access control (Next.js Proxy, formerly Middleware)
// Basic auth is active only when APP_PASSWORD is set; see lib/auth/access.ts.
// State-changing requests must come from the app's own pages in every case.

import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS_REALM, isAuthorized } from '@/lib/auth/access';
import { isSameOriginRequest } from '@/lib/api-key';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function proxy(request: NextRequest) {
  // Browsers attach cached Basic credentials to cross-site requests too, and a
  // text/plain form post parses as JSON: without this check another site could
  // spend the server's API key or change projects through a signed-in browser.
  if (!SAFE_METHODS.has(request.method) && !isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Cross-origin request refused' }, { status: 403 });
  }

  if (isAuthorized(request.headers.get('authorization'))) return NextResponse.next();

  return new NextResponse('Authentication required', {
    status: 401,
    headers: { 'WWW-Authenticate': `Basic realm="${ACCESS_REALM}", charset="UTF-8"` },
  });
}

export const config = {
  // Everything except build assets (which hold no data).
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
