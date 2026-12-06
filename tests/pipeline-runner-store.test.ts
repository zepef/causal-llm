// The full-pipeline run lives in a store, not in the dashboard component, so
// leaving the page no longer stops it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PipelineCallbacks, PipelineResult } from '@/lib/pipeline/runner';

const runMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/pipeline/runner', () => ({ runPipeline: runMock }));

import { usePipelineRunnerStore } from '@/stores/pipelineRunnerStore';
import { usePipelineStore } from '@/stores/pipelineStore';

const emptyResult = (over: Partial<PipelineResult> = {}): PipelineResult => ({
  topics: [], questions: [], statements: [], triples: [], errors: [], stopped: false, ...over,
} as PipelineResult);

/** A run that waits until release() is called, honouring the abort signal. */
function controllableRun() {
  let release!: () => void;
  let callbacks!: PipelineCallbacks;
  let signal!: AbortSignal;
  const gate = new Promise<void>((r) => (release = r));
  runMock.mockImplementationOnce(async (_root: string, _s: unknown, sig: AbortSignal, cb: PipelineCallbacks) => {
    signal = sig;
    callbacks = cb;
    await Promise.race([gate, new Promise((r) => sig.addEventListener('abort', r))]);
    return emptyResult({ stopped: sig.aborted });
  });
  return { release: () => release(), callbacks: () => callbacks, signal: () => signal };
}

afterEach(() => {
  usePipelineRunnerStore.getState().clearState();
  runMock.mockReset();
});

describe('pipeline runner store', () => {
  it('keeps running without any component and allows one run at a time', async () => {
    const run = controllableRun();
    const done = usePipelineRunnerStore.getState().runFullPipeline('Climate');
    await Promise.resolve();
    expect(usePipelineRunnerStore.getState().isRunning).toBe(true);
    expect(await usePipelineRunnerStore.getState().runFullPipeline('Other')).toBe(false);

    run.release();
    expect(await done).toBe(true);
    expect(usePipelineRunnerStore.getState()).toMatchObject({ isRunning: false, currentStage: 'complete' });
  });

  it('goes on when the running pipeline is saved into a project', async () => {
    const run = controllableRun();
    const done = usePipelineRunnerStore.getState().runFullPipeline('Climate');
    await Promise.resolve();

    // Saving gives the pipeline the project's id but keeps its data
    usePipelineStore.setState({ projectId: 'project-1' });
    run.callbacks().onStageComplete?.('topics', [
      { id: 't1', name: 'x', depth: 0, children: [], expanded: false },
    ]);
    expect(run.signal().aborted).toBe(false);
    expect(usePipelineStore.getState().topics).toHaveLength(1);

    run.release();
    expect(await done).toBe(true);
    expect(usePipelineRunnerStore.getState().currentStage).toBe('complete');
  });

  it('stops instead of mixing results into pipeline data replaced during the run', async () => {
    const run = controllableRun();
    const done = usePipelineRunnerStore.getState().runFullPipeline('Climate');
    await Promise.resolve();

    // Another page loads a project (or resets the pipeline) mid-run
    usePipelineStore.getState().resetPipeline();
    run.callbacks().onStageComplete?.('topics', [
      { id: 't1', name: 'x', depth: 0, children: [], expanded: false },
    ]);
    expect(run.signal().aborted).toBe(true);

    expect(await done).toBe(false);
    expect(usePipelineStore.getState().topics).toEqual([]);
    expect(usePipelineRunnerStore.getState().progress?.message).toMatch(/replaced/);
  });
});
