// DEMOCRITUS - Batch Processing Hook
// Run an LLM operation over many items: bounded concurrency (Settings),
// real cancellation (in-flight requests are aborted), per-item errors, and a
// stop on authentication errors, which every further item would repeat.
// The batch is aborted when the pipeline data it works on is replaced (new
// run, reset or project load), so its results never land in other data.

import { useState, useCallback, useEffect, useRef } from 'react';
import { useSettingsStore } from '@/stores/settingsStore';
import { captureDataGeneration, usePipelineStore } from '@/stores/pipelineStore';
import { runPool } from '@/lib/async/pool';
import { errorMessage, isAbortError, isFatalError } from '@/lib/llm/client';

export interface BatchProgress {
  total: number;
  completed: number;
  current: string;
  isRunning: boolean;
  errors: string[];
}

interface BatchProcessorOptions<T, R> {
  items: T[];
  /** Pass the signal on to the request (e.g. the PostOptions of lib/llm/api). */
  processor: (item: T, signal: AbortSignal) => Promise<R>;
  onItemComplete?: (item: T, result: R, index: number) => void;
  onComplete?: (results: R[]) => void;
  onError?: (item: T, error: Error, index: number) => void;
  getItemLabel?: (item: T) => string;
}

const idle: BatchProgress = { total: 0, completed: 0, current: '', isRunning: false, errors: [] };

export function useBatchProcessor<T, R>() {
  const [progress, setProgress] = useState<BatchProgress>(idle);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const processBatch = useCallback(async (options: BatchProcessorOptions<T, R>) => {
    const { items, processor, onItemComplete, onComplete, onError, getItemLabel = () => 'item' } = options;
    if (items.length === 0 || controllerRef.current) return [];

    const controller = new AbortController();
    controllerRef.current = controller;
    const sameData = captureDataGeneration();
    const stopWatching = usePipelineStore.subscribe(() => {
      if (!sameData()) controller.abort();
    });
    const concurrency = useSettingsStore.getState().llmConcurrency;
    const inFlight = new Set<string>();
    const errors: string[] = [];
    let completed = 0;

    setProgress({ total: items.length, completed: 0, current: '', isRunning: true, errors: [] });

    const outcomes = await runPool(
      items,
      async (item) => {
        const label = getItemLabel(item);
        inFlight.add(label);
        setProgress((p) => ({ ...p, current: [...inFlight].join(' · ') }));
        try {
          return await processor(item, controller.signal);
        } finally {
          inFlight.delete(label);
        }
      },
      {
        concurrency,
        signal: controller.signal,
        isFatal: isFatalError,
        onSettled: (o) => {
          // Skipped and aborted items were not done: they stay out of the count.
          if (o.status === 'skipped' || (o.status === 'rejected' && isAbortError(o.error))) return;
          if (!sameData()) return;
          completed++;
          if (o.status === 'fulfilled') {
            onItemComplete?.(o.item, o.value, o.index);
          } else {
            errors.push(`${getItemLabel(o.item)}: ${errorMessage(o.error)}`);
            onError?.(o.item, o.error instanceof Error ? o.error : new Error(String(o.error)), o.index);
          }
          setProgress((p) => ({
            ...p,
            completed,
            current: [...inFlight].join(' · '),
            errors: [...errors],
          }));
        },
      }
    );

    stopWatching();

    const fatal = outcomes.find((o) => o.status === 'rejected' && isFatalError(o.error));
    const skipped = outcomes.filter((o) => o.status === 'skipped').length;
    const current = controller.signal.aborted
      ? `Cancelled (${completed}/${items.length} done)`
      : fatal
        ? `Stopped: ${errorMessage((fatal as { error: unknown }).error)}`
        : skipped
          ? `Stopped with ${skipped} item(s) not processed`
          : 'Complete';
    setProgress((p) => ({ ...p, isRunning: false, current }));
    controllerRef.current = null;

    const results = outcomes.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : []));
    onComplete?.(results);
    return results;
  }, []);

  /** Aborts in-flight requests and starts no new item. */
  const abort = useCallback(() => {
    controllerRef.current?.abort();
  }, []);

  const reset = useCallback(() => setProgress(idle), []);

  return {
    progress,
    processBatch,
    abort,
    reset,
    isRunning: progress.isRunning,
  };
}
