// DEMOCRITUS - Access control (Next.js Proxy, formerly Middleware)
// Active only when APP_PASSWORD is set; see lib/auth/access.ts.

import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS_REALM, isAuthorized } from '@/lib/auth/access';

export function proxy(request: NextRequest) {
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
