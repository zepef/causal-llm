// DEMOCRITUS - Pipeline Runner Hook
// The run itself lives in stores/pipelineRunnerStore, so it survives
// navigation; this hook only reads it.

import { useShallow } from 'zustand/react/shallow';
import { usePipelineRunnerStore } from '@/stores/pipelineRunnerStore';

export function usePipelineRunner() {
  return usePipelineRunnerStore(
    useShallow((s) => ({
      isRunning: s.isRunning,
      currentStage: s.currentStage,
      progress: s.progress,
      error: s.error,
      errors: s.errors,
      runFullPipeline: s.runFullPipeline,
      stopPipeline: s.stopPipeline,
      clearState: s.clearState,
    }))
  );
}
