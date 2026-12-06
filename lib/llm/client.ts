// DEMOCRITUS - Browser-side client for the /api/llm/* routes
//
// One place for what every caller needs: cancellation (AbortSignal), retries
// with exponential backoff for transient failures, and errors that carry the
// route's message instead of a generic "Failed to ...".

import { getLlmRequestOptions } from '@/stores/settingsStore';

/** Statuses worth retrying: rate limits, overload, gateway timeouts. */
const RETRYABLE_STATUS = new Set([408, 429, 502, 503, 504]);

export class LlmRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = 'LlmRequestError';
  }

  get retryable(): boolean {
    return this.status === 0 || RETRYABLE_STATUS.has(this.status);
  }

  /** Every further request would fail the same way: stop the batch. */
  get fatal(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException
    ? error.name === 'AbortError'
    : (error as { name?: string } | null)?.name === 'AbortError';
}

export function isFatalError(error: unknown): boolean {
  return error instanceof LlmRequestError && error.fatal;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface PostOptions {
  signal?: AbortSignal;
  /** Retries after the first attempt (default 2). */
  retries?: number;
  /** First backoff delay; doubles each retry, with jitter (default 1000 ms). */
  baseDelayMs?: number;
  fetchImpl?: typeof fetch;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function retryDelay(attempt: number, baseDelayMs: number, retryAfter: string | null): number {
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60_000);
  const exp = baseDelayMs * 2 ** attempt;
  return exp / 2 + Math.random() * (exp / 2);
}

async function readError(response: Response): Promise<LlmRequestError> {
  const data = (await response.json().catch(() => null)) as
    | { error?: string; details?: unknown; code?: string }
    | null;
  const details = typeof data?.details === 'string' ? data.details : undefined;
  const message = [data?.error ?? `HTTP ${response.status}`, details].filter(Boolean).join(': ');
  return new LlmRequestError(message, response.status, data?.code);
}

/**
 * POST JSON to an LLM route, with the user's model / budget / key added.
 * Throws LlmRequestError (or an AbortError when the signal fires).
 */
export async function postLlm<T>(path: string, body: object, options: PostOptions = {}): Promise<T> {
  const { signal, retries = 2, baseDelayMs = 1000, fetchImpl = fetch } = options;

  for (let attempt = 0; ; attempt++) {
    let error: LlmRequestError;
    let retryAfter: string | null = null;
    try {
      const response = await fetchImpl(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, ...getLlmRequestOptions() }),
        signal,
      });
      if (response.ok) return (await response.json()) as T;
      error = await readError(response);
      retryAfter = response.headers.get('retry-after');
    } catch (cause) {
      if (isAbortError(cause) || signal?.aborted) throw cause;
      error = new LlmRequestError(`Network error: ${errorMessage(cause)}`, 0, 'network');
    }

    if (!error.retryable || attempt >= retries) throw error;
    await sleep(retryDelay(attempt, baseDelayMs, retryAfter), signal);
  }
}
