import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const createMock = vi.hoisted(() => vi.fn());
vi.mock('@anthropic-ai/sdk', async () =>
  (await import('./setup/anthropic-sdk-mock')).createSdkMock(createMock)
);

import { isAuthorized, serverApiKeyAllowed } from '@/lib/auth/access';
import { resolveApiKey } from '@/lib/llm/anthropic';
import { MissingApiKeyError } from '@/lib/llm/errors';
import { proxy } from '@/proxy';

const basic = (user: string, password: string) =>
  `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

afterEach(() => {
  vi.unstubAllEnvs();
  createMock.mockClear();
});

describe('Basic auth (APP_PASSWORD)', () => {
  it('is open when no password is configured', () => {
    vi.stubEnv('APP_PASSWORD', '');
    expect(isAuthorized(null)).toBe(true);
  });

  it('checks user and password when configured', () => {
    vi.stubEnv('APP_PASSWORD', 's3cret:with:colons');
    expect(isAuthorized(basic('democritus', 's3cret:with:colons'))).toBe(true);
    expect(isAuthorized(basic('democritus', 'wrong'))).toBe(false);
    expect(isAuthorized(basic('admin', 's3cret:with:colons'))).toBe(false);
    expect(isAuthorized(null)).toBe(false);
    expect(isAuthorized('Bearer s3cret')).toBe(false);
    expect(isAuthorized('Basic !!!not-base64')).toBe(false);

    vi.stubEnv('APP_USER', 'alice');
    expect(isAuthorized(basic('alice', 's3cret:with:colons'))).toBe(true);
  });

  it('makes the proxy answer 401 with a Basic challenge', () => {
    vi.stubEnv('APP_PASSWORD', 'pw');
    const denied = proxy(new NextRequest('http://localhost/api/projects'));
    expect(denied.status).toBe(401);
    expect(denied.headers.get('www-authenticate')).toMatch(/^Basic realm="DEMOCRITUS"/);

    const allowed = proxy(
      new NextRequest('http://localhost/api/projects', { headers: { authorization: basic('democritus', 'pw') } })
    );
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('x-middleware-next')).toBe('1');
  });

  it('refuses cross-site state-changing requests even with cached credentials', () => {
    vi.stubEnv('APP_PASSWORD', 'pw');
    const authorization = basic('democritus', 'pw');
    const crossSite = proxy(
      new NextRequest('http://localhost/api/llm/topics', {
        method: 'POST',
        headers: { authorization, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
      })
    );
    expect(crossSite.status).toBe(403);

    const sameSite = proxy(
      new NextRequest('http://localhost/api/llm/topics', {
        method: 'POST',
        headers: { authorization, origin: 'http://localhost', 'sec-fetch-site': 'same-origin' },
      })
    );
    expect(sameSite.headers.get('x-middleware-next')).toBe('1');

    // Reads stay possible, and the check also applies without a password
    const read = proxy(
      new NextRequest('http://localhost/api/projects', {
        headers: { authorization, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
      })
    );
    expect(read.headers.get('x-middleware-next')).toBe('1');
    vi.stubEnv('APP_PASSWORD', '');
    const open = proxy(
      new NextRequest('http://localhost/api/projects', {
        method: 'DELETE',
        headers: { origin: 'https://evil.example' },
      })
    );
    expect(open.status).toBe(403);
  });

  it('accepts same-origin requests behind a proxy that rewrites Host', () => {
    const send = (headers: Record<string, string>) =>
      proxy(
        new NextRequest('http://internal:3000/api/projects', {
          method: 'POST',
          headers: { host: 'internal:3000', origin: 'https://app.example', ...headers },
        })
      );
    // No X-Forwarded-Host: only the browser's own verdict tells the origins match
    expect(send({ 'sec-fetch-site': 'same-origin' }).headers.get('x-middleware-next')).toBe('1');

    // Any other verdict, or none, does not excuse a foreign Origin
    expect(send({ 'sec-fetch-site': 'same-site' }).status).toBe(403);
    expect(send({ 'sec-fetch-site': 'none' }).status).toBe(403);
    expect(send({}).status).toBe(403);
  });
});

describe('server API key fallback', () => {
  it('prefers the caller key', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-server');
    expect(resolveApiKey('sk-client')).toBe('sk-client');
  });

  it('is refused on an unprotected production server', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_PASSWORD', '');
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-server');
    expect(serverApiKeyAllowed()).toBe(false);
    expect(() => resolveApiKey()).toThrow(MissingApiKeyError);
  });

  it('is used behind APP_PASSWORD, and under next dev', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-server');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_PASSWORD', 'pw');
    expect(resolveApiKey()).toBe('sk-server');

    vi.stubEnv('APP_PASSWORD', '');
    vi.stubEnv('NODE_ENV', 'development');
    expect(resolveApiKey()).toBe('sk-server');
  });

  it('makes LLM routes answer 401 without calling the API', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_PASSWORD', '');
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-server');
    const { POST } = await import('@/app/api/llm/statements/route');

    const res = await POST(
      new NextRequest('http://localhost/api/llm/statements', {
        method: 'POST',
        body: JSON.stringify({ question: 'Why?' }),
      })
    );
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe('missing_api_key');
    expect(createMock).not.toHaveBeenCalled();
  });

  it('reports server key availability without leaking it', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_PASSWORD', '');
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-server');
    const { GET } = await import('@/app/api/settings/server-key/route');
    const body = await GET().json();
    expect(body).toEqual({ accessProtected: false, serverKeyConfigured: true, serverKeyUsable: false });
    expect(JSON.stringify(body)).not.toContain('sk-server');
  });
});
