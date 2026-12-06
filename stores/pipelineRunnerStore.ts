// DEMOCRITUS - Pipeline run state
// The full-pipeline run lives here, outside any component, so it keeps going
// while the user moves between pages of the app. Only an explicit Stop, a
// reload or closing the tab ends it early; the Header shows it from any page.

import { create } from 'zustand';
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

export interface PipelineRunnerState {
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

interface PipelineRunnerActions {
  runFullPipeline: (rootTopic: string, projectId?: string) => Promise<boolean>;
  /** Aborts in-flight requests; the run then ends with the results obtained so far. */
  stopPipeline: () => void;
  clearState: () => void;
}

const idleState: PipelineRunnerState = {
  isRunning: false,
  currentStage: 'idle',
  progress: null,
  error: null,
  errors: [],
};

// One run at a time for the whole page, whichever component started it
let controller: AbortController | null = null;

// Closing or reloading the tab ends the run: ask first, as tokens are spent
function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
}

/** Resolves once no project save is in flight. */
function saveSettled(): Promise<void> {
  if (!usePipelineStore.getState().isSaving) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = usePipelineStore.subscribe((s) => {
      if (!s.isSaving) {
        unsubscribe();
        resolve();
      }
    });
  });
}

/**
 * When the run was saved into a project while it went on, that save holds
 * only the stages finished at the time: save again so the project gets the
 * whole run. Returns null when the pipeline belongs to no project.
 */
async function saveRunToProject(autoProjectId: string | null): Promise<boolean | null> {
  // A save started before the end holds partial data: let it land first, so
  // that it cannot overwrite the complete one
  await saveSettled();
  const { projectId, saveToProject } = usePipelineStore.getState();
  if (!projectId || projectId === autoProjectId) return null;
  return saveToProject(projectId);
}

export const usePipelineRunnerStore = create<PipelineRunnerState & PipelineRunnerActions>()((set) => ({
  ...idleState,

  runFullPipeline: async (rootTopic, projectId) => {
    if (!rootTopic.trim()) {
      set({ error: 'Please enter a root topic' });
      return false;
    }
    if (controller) return false; // already running

    const run = new AbortController();
    controller = run;
    const settings = useSettingsStore.getState();
    const pipeline = usePipelineStore.getState();
    if (typeof window !== 'undefined') window.addEventListener('beforeunload', warnBeforeUnload);

    set({
      isRunning: true,
      currentStage: 'topics',
      progress: { current: 1, total: STAGES.length, message: 'Starting pipeline...' },
      error: null,
      errors: [],
    });
    pipeline.resetPipeline();
    // Without a project the run gets a placeholder id; a real one comes when
    // the run is saved into a project
    const runProjectId = projectId || `auto-${Date.now()}`;
    const autoProjectId = projectId ? null : runProjectId;
    pipeline.startPipeline(runProjectId, rootTopic);

    // The pipeline data can change under the run now that other pages stay
    // usable (a project loaded, the pipeline reset or imported): stop rather
    // than mix this run's results into someone else's data. Saving the run
    // into a project changes its projectId but not its data, so it goes on.
    const runGeneration = usePipelineStore.getState().dataGeneration;
    const stillOurs = () => usePipelineStore.getState().dataGeneration === runGeneration;

    let lastStage: PipelineStage | null = null;
    const onProgress = ({ stage, done, total, failed }: PipelineProgress) => {
      if (!stillOurs()) {
        run.abort();
        return;
      }
      if (stage !== lastStage) usePipelineStore.getState().setStage((lastStage = stage));
      set({
        currentStage: stage,
        progress: {
          current: STAGES.indexOf(stage) + 1,
          total: STAGES.length,
          message: `${done}/${total} ${stageNouns[stage]}${failed ? `, ${failed} failed` : ''}...`,
        },
      });
    };

    const onStageComplete = (
      stage: PipelineStage,
      items: TopicNode[] | CausalQuestion[] | CausalStatement[] | CausalTriple[]
    ) => {
      if (!stillOurs()) {
        run.abort();
        return;
      }
      const store = usePipelineStore.getState();
      if (stage === 'topics') store.addTopics(items as TopicNode[]);
      else if (stage === 'questions') store.addQuestions(items as CausalQuestion[]);
      else if (stage === 'statements') store.addStatements(items as CausalStatement[]);
      else store.addTriples(items as CausalTriple[]);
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
        run.signal,
        { onProgress, onStageComplete }
      );

      const replaced = !stillOurs();
      const counts = `${result.topics.length} topics, ${result.questions.length} questions, ${result.statements.length} statements, ${result.triples.length} triples`;
      const failures = result.errors.length ? ` (${result.errors.length} request(s) failed)` : '';
      const outcome = result.fatalError || result.stopped || replaced ? 'stopped' : 'complete';
      if (!replaced) {
        if (outcome === 'complete') usePipelineStore.getState().setStage('complete');
        else usePipelineStore.getState().pausePipeline();
      }

      let message = `Pipeline complete: ${counts}${failures}`;
      if (replaced) message = 'Pipeline stopped: the pipeline data was replaced during the run';
      else if (outcome === 'stopped') message = `Pipeline stopped, kept ${counts}${failures}`;

      if (!replaced) {
        const saved = await saveRunToProject(autoProjectId);
        if (saved === true) message += ', saved to the project';
        else if (saved === false) message += ', but saving it to the project failed';
      }

      set((s) => ({
        isRunning: false,
        currentStage: outcome,
        progress: {
          current: outcome === 'complete' ? STAGES.length : s.progress?.current ?? 0,
          total: STAGES.length,
          message,
        },
        error: result.fatalError ?? null,
        errors: result.errors,
      }));
      return outcome === 'complete';
    } catch (err) {
      if (stillOurs()) {
        usePipelineStore.getState().pausePipeline();
        await saveRunToProject(autoProjectId);
      }
      set({
        isRunning: false,
        error: err instanceof Error ? err.message : 'Pipeline failed',
      });
      return false;
    } finally {
      controller = null;
      if (typeof window !== 'undefined') window.removeEventListener('beforeunload', warnBeforeUnload);
    }
  },

  stopPipeline: () => {
    controller?.abort();
    set((s) => ({
      progress: s.progress ? { ...s.progress, message: 'Stopping...' } : null,
    }));
  },

  clearState: () => set(idleState),
}));
