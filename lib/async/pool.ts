// DEMOCRITUS - Bounded-concurrency map with cancellation

export type PoolOutcome<T, R> =
  | { item: T; index: number; status: 'fulfilled'; value: R }
  | { item: T; index: number; status: 'rejected'; error: unknown }
  | { item: T; index: number; status: 'skipped' };

export interface PoolOptions<T, R> {
  concurrency: number;
  signal?: AbortSignal;
  /** An error after which no new item is started (e.g. a missing API key). */
  isFatal?: (error: unknown) => boolean;
  onSettled?: (outcome: PoolOutcome<T, R>) => void;
}

/**
 * Run worker over items with at most `concurrency` in flight. Never throws:
 * every item ends fulfilled, rejected, or skipped (not started because the
 * signal fired or a fatal error occurred). Outcomes are in input order.
 */
export async function runPool<T, R>(
  items: readonly T[],
  worker: (item: T, index: number) => Promise<R>,
  { concurrency, signal, isFatal, onSettled }: PoolOptions<T, R>
): Promise<PoolOutcome<T, R>[]> {
  const outcomes = new Array<PoolOutcome<T, R>>(items.length);
  let next = 0;
  let halted = false;

  const settle = (outcome: PoolOutcome<T, R>) => {
    outcomes[outcome.index] = outcome;
    onSettled?.(outcome);
  };

  const lane = async () => {
    while (next < items.length) {
      const index = next++;
      const item = items[index];
      if (halted || signal?.aborted) {
        settle({ item, index, status: 'skipped' });
        continue;
      }
      try {
        settle({ item, index, status: 'fulfilled', value: await worker(item, index) });
      } catch (error) {
        if (isFatal?.(error)) halted = true;
        settle({ item, index, status: 'rejected', error });
      }
    }
  };

  const lanes = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  await Promise.all(Array.from({ length: lanes }, lane));
  return outcomes;
}
