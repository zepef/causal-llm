import { describe, expect, it, vi } from 'vitest';
import { runPool } from '@/lib/async/pool';
import { LlmRequestError, postLlm } from '@/lib/llm/client';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

describe('runPool', () => {
  it('never exceeds the concurrency and keeps input order', async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await runPool(
      [1, 2, 3, 4, 5, 6, 7],
      async (n) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await tick(10 - n);
        inFlight--;
        return n * 10;
      },
      { concurrency: 3 }
    );
    expect(peak).toBe(3);
    expect(out.map((o) => (o.status === 'fulfilled' ? o.value : null))).toEqual([10, 20, 30, 40, 50, 60, 70]);
  });

  it('skips the remaining items once aborted', async () => {
    const controller = new AbortController();
    const out = await runPool(
      [1, 2, 3, 4],
      async (n) => {
        if (n === 2) controller.abort();
        await tick();
        return n;
      },
      { concurrency: 1, signal: controller.signal }
    );
    expect(out.map((o) => o.status)).toEqual(['fulfilled', 'fulfilled', 'skipped', 'skipped']);
  });

  it('stops starting items after a fatal error, but records other failures', async () => {
    const out = await runPool(
      ['ok', 'bad', 'fatal', 'never'],
      async (s) => {
        if (s === 'bad') throw new Error('bad');
        if (s === 'fatal') throw new LlmRequestError('no key', 401);
        return s;
      },
      { concurrency: 1, isFatal: (e) => e instanceof LlmRequestError && e.fatal }
    );
    expect(out.map((o) => o.status)).toEqual(['fulfilled', 'rejected', 'rejected', 'skipped']);
  });
});

/** The rejection of a promise that must fail. */
const failure = (p: Promise<unknown>): Promise<LlmRequestError> =>
  p.then(
    () => {
      throw new Error('expected a failure');
    },
    (e: LlmRequestError) => e
  );

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

describe('postLlm', () => {
  it('retries transient failures, then returns the body', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(503, { error: 'overloaded', code: 'overloaded' }))
      .mockResolvedValueOnce(jsonResponse(429, { error: 'rate limited' }, { 'Retry-After': '0' }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    await expect(postLlm('/api/x', { a: 1 }, { fetchImpl, baseDelayMs: 1 })).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body).toMatchObject({ a: 1, model: expect.any(String), maxTokens: expect.any(Number) });
  });

  it('retries network errors', async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(jsonResponse(200, { ok: 1 }));
    await expect(postLlm('/api/x', {}, { fetchImpl, baseDelayMs: 1 })).resolves.toEqual({ ok: 1 });
  });

  it('does not retry client errors or route failures, and keeps the route message', async () => {
    for (const [status, body] of [
      [400, { error: 'Invalid request' }],
      [401, { error: 'Missing API key', code: 'missing_api_key', details: 'enter yours in Settings' }],
      [500, { error: 'Failed to generate statements', details: 'Response truncated at max_tokens=2000' }],
    ] as const) {
      const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(status, body));
      const error = await failure(postLlm('/api/x', {}, { fetchImpl, baseDelayMs: 1 }));
      expect(error).toBeInstanceOf(LlmRequestError);
      expect(error.status).toBe(status);
      expect(error.message).toContain(body.error);
      if ('details' in body) expect(error.message).toContain(body.details);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it('gives up after the retry budget', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(503, { error: 'overloaded' }));
    const error = await failure(postLlm('/api/x', {}, { fetchImpl, retries: 2, baseDelayMs: 1 }));
    expect(error.status).toBe(503);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('stops waiting as soon as it is aborted, without another attempt', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(503, { error: 'overloaded' }));
    const pending = postLlm('/api/x', {}, { fetchImpl, baseDelayMs: 10_000, signal: controller.signal });
    await tick();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
