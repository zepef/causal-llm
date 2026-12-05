'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { usePipelineRunnerStore } from '@/stores/pipelineRunnerStore';

const pageTitles: Record<string, { title: string; description: string }> = {
  '/': {
    title: 'Dashboard',
    description: 'Overview of your causal models',
  },
  '/topics': {
    title: 'Topic Graph',
    description: 'Module 1: BFS expansion of topics via LLM prompts',
  },
  '/questions': {
    title: 'Causal Questions',
    description: 'Module 2: Generate targeted causal queries',
  },
  '/statements': {
    title: 'Causal Statements',
    description: 'Module 3: Generate isolated causal claims',
  },
  '/triples': {
    title: 'Relational Triples',
    description: 'Module 4: Extract structured (source, relation, target) triples',
  },
  '/manifold': {
    title: 'Relational Manifold',
    description: 'Module 5: Geometric Transformer embeddings with UMAP visualization',
  },
  '/topos': {
    title: 'Topos Slices',
    description: 'Module 6: Domain organization and cross-domain integration',
  },
};

// A pipeline run keeps going on every page: show it, with a way to stop it
function PipelineRunIndicator() {
  const isRunning = usePipelineRunnerStore((s) => s.isRunning);
  const message = usePipelineRunnerStore((s) => s.progress?.message);
  const stopPipeline = usePipelineRunnerStore((s) => s.stopPipeline);
  if (!isRunning) return null;
  return (
    <div className="flex items-center gap-2 text-xs text-gray-300">
      <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" aria-hidden="true" />
      <Link href="/" className="max-w-xs truncate hover:underline" title={message}>
        Pipeline: {message ?? 'running...'}
      </Link>
      <button
        onClick={stopPipeline}
        className="px-2 py-1 bg-gray-800 hover:bg-red-700 rounded text-gray-300"
      >
        Stop
      </button>
    </div>
  );
}

export function Header() {
  const pathname = usePathname();
  const pageInfo = pageTitles[pathname] || { title: 'DEMOCRITUS', description: '' };

  return (
    <header className="h-16 bg-gray-900 border-b border-gray-800 flex items-center justify-between px-6">
      <div>
        <h2 className="text-lg font-semibold text-white">{pageInfo.title}</h2>
        <p className="text-xs text-gray-500">{pageInfo.description}</p>
      </div>

      <div className="flex items-center gap-4">
        <PipelineRunIndicator />
        {/* Actions */}
        <Link
          href="/#projects"
          className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
        >
          Projects
        </Link>
        <Link
          href="/settings"
          className="px-3 py-1.5 text-sm bg-gray-800 text-gray-300 rounded-lg hover:bg-gray-700 transition-colors"
        >
          Settings
        </Link>
      </div>
    </header>
  );
}
