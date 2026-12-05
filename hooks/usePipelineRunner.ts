// DEMOCRITUS - Pipeline Runner Hook
// React state, settings and cancellation around lib/pipeline/runner.

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePipelineStore } from '@/stores/pipelineStore';
import { useSettingsStore } from '@/stores/settingsStore';
import {
  runPipeline,
  type PipelineProgress,
  type PipelineStage,
  type StageError,
} from '@/lib/pipeline/runner';
import type { CausalQuestion, CausalStatement, CausalTriple, TopicNode } from '@/types/graph';

const STAGES: PipelineStage[] = ['topics', 'questions', 'statements', 'triples'];

const stageNouns: Record<PipelineStage, string> = {
  topics: 'topics expanded',
  questions: 'topics questioned',
  statements: 'questions answered',
  triples: 'statements analysed',
};

interface PipelineRunnerState {
  isRunning: boolean;
  currentStage: 'idle' | PipelineStage | 'complete' | 'stopped';
  progress: {
    current: number;
    total: number;
    message: string;
  } | null;
  error: string | null;
  /** Items that failed (the run went on without them). */
  errors: StageError[];
}

const idleState: PipelineRunnerState = {
  isRunning: false,
  currentStage: 'idle',
  progress: null,
  error: null,
  errors: [],
};

export function usePipelineRunner() {
  const [state, setState] = useState<PipelineRunnerState>(idleState);
  const controllerRef = useRef<AbortController | null>(null);

  const addTopics = usePipelineStore((s) => s.addTopics);
  const addQuestions = usePipelineStore((s) => s.addQuestions);
  const addStatements = usePipelineStore((s) => s.addStatements);
  const addTriples = usePipelineStore((s) => s.addTriples);
  const resetPipeline = usePipelineStore((s) => s.resetPipeline);
  const startPipeline = usePipelineStore((s) => s.startPipeline);
  const setStage = usePipelineStore((s) => s.setStage);
  const pausePipeline = usePipelineStore((s) => s.pausePipeline);

  // Leaving the page stops the run instead of letting it spend tokens unseen.
  useEffect(() => () => controllerRef.current?.abort(), []);

  const runFullPipeline = useCallback(async (rootTopic: string, projectId?: string) => {
    if (!rootTopic.trim()) {
      setState((s) => ({ ...s, error: 'Please enter a root topic' }));
      return false;
    }
    if (controllerRef.current) return false; // already running

    const controller = new AbortController();
    controllerRef.current = controller;
    const settings = useSettingsStore.getState();

    setState({
      isRunning: true,
      currentStage: 'topics',
      progress: { current: 1, total: 4, message: 'Starting pipeline...' },
      error: null,
      errors: [],
    });
    resetPipeline();
    startPipeline(projectId || `auto-${Date.now()}`, rootTopic);

    let lastStage: PipelineStage | null = null;
    const onProgress = ({ stage, done, total, failed }: PipelineProgress) => {
      if (stage !== lastStage) setStage((lastStage = stage));
      setState((s) => ({
        ...s,
        currentStage: stage,
        progress: {
          current: STAGES.indexOf(stage) + 1,
          total: STAGES.length,
          message: `${done}/${total} ${stageNouns[stage]}${failed ? `, ${failed} failed` : ''}...`,
        },
      }));
    };

    const onStageComplete = (
      stage: PipelineStage,
      items: TopicNode[] | CausalQuestion[] | CausalStatement[] | CausalTriple[]
    ) => {
      if (stage === 'topics') addTopics(items as TopicNode[]);
      else if (stage === 'questions') addQuestions(items as CausalQuestion[]);
      else if (stage === 'statements') addStatements(items as CausalStatement[]);
      else addTriples(items as CausalTriple[]);
    };

    try {
      const result = await runPipeline(
        rootTopic,
        {
          maxTopicDepth: settings.maxTopicDepth,
          questionsPerTopic: settings.questionsPerTopic,
          statementsPerQuestion: settings.statementsPerQuestion,
          concurrency: settings.llmConcurrency,
        },
        controller.signal,
        { onProgress, onStageComplete }
      );

      const counts = `${result.topics.length} topics, ${result.questions.length} questions, ${result.statements.length} statements, ${result.triples.length} triples`;
      const failures = result.errors.length ? ` (${result.errors.length} request(s) failed)` : '';
      const outcome = result.fatalError ? 'stopped' : result.stopped ? 'stopped' : 'complete';
      if (outcome === 'complete') setStage('complete');
      else pausePipeline();

      setState((s) => ({
        isRunning: false,
        currentStage: outcome,
        progress: {
          current: outcome === 'complete' ? STAGES.length : s.progress?.current ?? 0,
          total: STAGES.length,
          message:
            outcome === 'complete'
              ? `Pipeline complete: ${counts}${failures}`
              : `Pipeline stopped, kept ${counts}${failures}`,
        },
        error: result.fatalError ?? null,
        errors: result.errors,
      }));
      return outcome === 'complete';
    } catch (err) {
      pausePipeline();
      setState((s) => ({
        ...s,
        isRunning: false,
        error: err instanceof Error ? err.message : 'Pipeline failed',
      }));
      return false;
    } finally {
      controllerRef.current = null;
    }
  }, [addTopics, addQuestions, addStatements, addTriples, resetPipeline, startPipeline, setStage, pausePipeline]);

  /** Aborts in-flight requests; the run then ends with the results obtained so far. */
  const stopPipeline = useCallback(() => {
    controllerRef.current?.abort();
    setState((s) => ({
      ...s,
      progress: s.progress ? { ...s.progress, message: 'Stopping...' } : null,
    }));
  }, []);

  const clearState = useCallback(() => setState(idleState), []);

  return {
    ...state,
    runFullPipeline,
    stopPipeline,
    clearState,
  };
}
