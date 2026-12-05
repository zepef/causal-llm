import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const createMock = vi.hoisted(() => vi.fn());
vi.mock('@anthropic-ai/sdk', async () =>
  (await import('./setup/anthropic-sdk-mock')).createSdkMock(createMock)
);

import Anthropic from '@anthropic-ai/sdk';
import { POST } from '@/app/api/llm/statements/route';

type ErrorCtor = new (status: number | undefined, message?: string, headers?: Headers) => Error;
const sdk = Anthropic as unknown as Record<'APIError' | 'APIUserAbortError' | 'APIConnectionError', ErrorCtor>;

function call() {
  return POST(
    new NextRequest('http://localhost/api/llm/statements', {
      method: 'POST',
      body: JSON.stringify({ question: 'Why?' }),
      // The user's key travels in its httpOnly cookie, never in the body
      headers: { Cookie: 'democritus_api_key=sk-test' },
    })
  );
}

describe('LLM route error mapping', () => {
  it('passes upstream rate limits through as 429 with Retry-After', async () => {
    createMock.mockRejectedValueOnce(new sdk.APIError(429, 'rate limited', new Headers({ 'retry-after': '7' })));
    const res = await call();
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('7');
    expect((await res.json()).code).toBe('rate_limited');
  });

  it('maps overload (529) and upstream 5xx to a retryable 503', async () => {
    createMock.mockRejectedValueOnce(new sdk.APIError(529, 'overloaded'));
    const res = await call();
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('overloaded');
  });

  it('maps connection failures to 503 and client aborts to 499', async () => {
    createMock.mockRejectedValueOnce(new sdk.APIConnectionError(undefined, 'ECONNRESET'));
    expect((await call()).status).toBe(503);
    createMock.mockRejectedValueOnce(new sdk.APIUserAbortError(undefined, 'aborted'));
    expect((await call()).status).toBe(499);
  });

  it('forwards the request signal to the upstream call', async () => {
    createMock.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"statements":[]}' }] });
    await call();
    expect(createMock.mock.calls.at(-1)![1]).toMatchObject({ signal: expect.any(AbortSignal) });
  });
});
