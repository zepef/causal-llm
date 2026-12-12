// DEMOCRITUS - Why Generate All is disabled during a pipeline run
// Shown as visible text rather than a title tooltip: browsers such as Firefox
// show no tooltip on a disabled button.

export const PIPELINE_RUNNING_NOTE_ID = 'pipeline-running-note';

export function PipelineRunningNote({ className = '' }: { className?: string }) {
  return (
    <p id={PIPELINE_RUNNING_NOTE_ID} role="status" className={`text-xs text-gray-400 ${className}`}>
      Generate All is disabled while the pipeline is running.
    </p>
  );
}
