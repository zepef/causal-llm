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
  vi.unstubAllGlobals();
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

  it('goes on when the running pipeline is saved into a project, and saves it again at the end', async () => {
    const puts: Array<{ url: string; topics: number }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      puts.push({ url, topics: JSON.parse(String(init?.body)).topics.length });
      return new Response('{}', { status: 200 });
    }));
    const run = controllableRun();
    const done = usePipelineRunnerStore.getState().runFullPipeline('Climate');
    await Promise.resolve();

    // Saved mid-run, before any topic: the project gets the pipeline's id
    expect(await usePipelineStore.getState().saveToProject('project-1')).toBe(true);
    run.callbacks().onStageComplete?.('topics', [
      { id: 't1', name: 'x', depth: 0, children: [], expanded: false },
    ]);
    expect(run.signal().aborted).toBe(false);
    expect(usePipelineStore.getState().topics).toHaveLength(1);

    run.release();
    expect(await done).toBe(true);
    expect(usePipelineRunnerStore.getState()).toMatchObject({ currentStage: 'complete' });
    expect(usePipelineRunnerStore.getState().progress?.message).toMatch(/saved to the project/);
    // The partial save, then the whole run
    expect(puts).toEqual([
      { url: '/api/projects/project-1/pipeline', topics: 0 },
      { url: '/api/projects/project-1/pipeline', topics: 1 },
    ]);
  });

  it('saves the whole run only after a save still in flight at the end has landed', async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>((r) => (releaseFirst = r));
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      const n = ++calls;
      order.push(`start ${n}`);
      if (n === 1) await firstHeld;
      order.push(`end ${n}`);
      return new Response('{}', { status: 200 });
    }));
    const run = controllableRun();
    const done = usePipelineRunnerStore.getState().runFullPipeline('Climate');
    await Promise.resolve();

    const firstSave = usePipelineStore.getState().saveToProject('project-1');
    run.release();
    await new Promise((r) => setTimeout(r, 10));
    expect(order).toEqual(['start 1']); // the end-of-run save waits
    releaseFirst();
    await firstSave;
    expect(await done).toBe(true);
    expect(order).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
  });

  it('does not save a run that belongs to no project', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const run = controllableRun();
    const done = usePipelineRunnerStore.getState().runFullPipeline('Climate');
    await Promise.resolve();
    run.release();
    expect(await done).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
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
