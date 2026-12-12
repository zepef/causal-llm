// The user's Anthropic key is kept in an httpOnly cookie, never in page storage
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const createMock = vi.hoisted(() => vi.fn());
const listMock = vi.hoisted(() => vi.fn());
vi.mock('@anthropic-ai/sdk', async () =>
  (await import('./setup/anthropic-sdk-mock')).createSdkMock(createMock, listMock)
);

import Anthropic from '@anthropic-ai/sdk';
import { DELETE, GET, POST } from '@/app/api/settings/api-key/route';

type ErrorCtor = new (status: number | undefined, message?: string) => Error;
const sdk = Anthropic as unknown as Record<'AuthenticationError' | 'APIError', ErrorCtor>;

function request(method: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/settings/api-key', {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
  });
}

afterEach(() => {
  listMock.mockReset();
  vi.unstubAllEnvs();
});

describe('API key cookie route', () => {
  it('validates the key, stores it in an httpOnly cookie and never sends it back', async () => {
    listMock.mockResolvedValueOnce({ data: [] });
    const res = await POST(request('POST', { apiKey: '  sk-ant-secret-1234  ' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ userKey: true, hint: '…1234' });
    expect(JSON.stringify(body)).not.toContain('secret');

    const cookie = res.cookies.get('democritus_api_key');
    expect(cookie?.value).toBe('sk-ant-secret-1234');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'strict', path: '/api' });
    // Plain HTTP: a Secure cookie would be dropped by the browser
    expect(cookie?.secure).toBeFalsy();

    listMock.mockResolvedValueOnce({ data: [] });
    const https = await POST(
      request('POST', { apiKey: 'sk-ant-secret-1234' }, undefined, { 'X-Forwarded-Proto': 'https' })
    );
    expect(https.cookies.get('democritus_api_key')?.secure).toBe(true);
  });

  it('rejects a key Anthropic refuses, and malformed input, without setting a cookie', async () => {
    listMock.mockRejectedValueOnce(new sdk.AuthenticationError(401, 'bad key'));
    let res = await POST(request('POST', { apiKey: 'sk-ant-wrong' }));
    expect(res.status).toBe(401);
    expect(res.cookies.get('democritus_api_key')).toBeUndefined();

    res = await POST(request('POST', { apiKey: 'has a space' }));
    expect(res.status).toBe(400);
    res = await POST(request('POST', {}));
    expect(res.status).toBe(400);
    expect(listMock).toHaveBeenCalledTimes(1);
  });

  it('reports the status from the cookie and clears it on DELETE', async () => {
    let body = await (await GET(request('GET', undefined, 'democritus_api_key=sk-ant-secret-1234'))).json();
    expect(body).toMatchObject({ userKey: true, hint: '…1234' });

    body = await (await GET(request('GET'))).json();
    expect(body).toMatchObject({ userKey: false, hint: null });

    const res = await DELETE(request('DELETE'));
    expect(res.cookies.get('democritus_api_key')?.value).toBe('');
  });

  it('refuses cross-origin requests and non-JSON bodies before checking the key', async () => {
    let res = await POST(request('POST', { apiKey: 'sk-ant-evil' }, undefined, { Origin: 'https://evil.example' }));
    expect(res.status).toBe(403);
    res = await POST(request('POST', { apiKey: 'sk-ant-evil' }, undefined, { 'Sec-Fetch-Site': 'cross-site' }));
    expect(res.status).toBe(403);
    res = await POST(request('POST', { apiKey: 'sk-ant-evil' }, undefined, { 'Content-Type': 'text/plain' }));
    expect(res.status).toBe(415);
    res = await DELETE(request('DELETE', undefined, undefined, { Origin: 'https://evil.example' }));
    expect(res.status).toBe(403);
    expect(res.cookies.get('democritus_api_key')).toBeUndefined();
    expect(listMock).not.toHaveBeenCalled();

    // The app's own pages are accepted
    listMock.mockResolvedValueOnce({ data: [] });
    res = await POST(request('POST', { apiKey: 'sk-ant-secret-1234' }, undefined, {
      Origin: 'http://localhost',
      'Sec-Fetch-Site': 'same-origin',
    }));
    expect(res.status).toBe(200);

    // Behind several proxies X-Forwarded-Host lists one host per proxy
    listMock.mockResolvedValueOnce({ data: [] });
    res = await POST(request('POST', { apiKey: 'sk-ant-secret-1234' }, undefined, {
      Origin: 'https://app.example',
      'X-Forwarded-Host': 'app.example, proxy.internal',
    }));
    expect(res.status).toBe(200);
  });

  it('counts the server key only where it may be spent for the caller', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-server');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_PASSWORD', '');
    expect((await (await GET(request('GET'))).json()).serverKey).toBe(false);
    vi.stubEnv('APP_PASSWORD', 'pw');
    expect((await (await GET(request('GET'))).json()).serverKey).toBe(true);
  });
});

describe('LLM routes read the key from the cookie only', () => {
  it('ignores a key sent in the body', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_PASSWORD', '');
    createMock.mockClear();
    const { POST: statements } = await import('@/app/api/llm/statements/route');
    const res = await statements(
      new NextRequest('http://localhost/api/llm/statements', {
        method: 'POST',
        body: JSON.stringify({ question: 'Why?', apiKey: 'sk-in-body' }),
      })
    );
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe('missing_api_key');
    expect(createMock).not.toHaveBeenCalled();
  });
});
