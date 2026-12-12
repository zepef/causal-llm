// DEMOCRITUS - Hook for Geometric Transformer refinement
// Trains the transformer on the current graph (server side) and applies the
// refined embeddings only if they predict held-out links better than the
// input embeddings. Refinement always starts from the input (semantic)
// embeddings, never from a previous refinement.

import { useState, useCallback, useEffect, useRef } from 'react';
import { useGraphStore } from '@/stores/graphStore';
import { hasRefinedVectors, useEmbeddingStore } from '@/stores/embeddingStore';
import type { RefinementReport } from '@/lib/embeddings/transformer';

interface ComplexStats {
  numVertices: number;
  numEdges: number;
  numTriangles: number;
  avgDegree: number;
  avgClustering: number;
  density: number;
}

export interface RefinementOutcome {
  report: RefinementReport;
  applied: boolean;
}

interface UseGeometricTransformerResult {
  isProcessing: boolean;
  progress: number;
  message: string;
  complexStats: ComplexStats | null;
  /** Report of the last refinement, while the graph it was trained on is shown. */
  outcome: RefinementOutcome | null;
  /** Refined vectors are in the store, whether or not their report is still available. */
  refinedInUse: boolean;
  error: string | null;
  processEmbeddings: () => Promise<RefinementOutcome | null>;
  revertToInput: () => void;
  reset: () => void;
}

export function useGeometricTransformer(): UseGeometricTransformerResult {
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const [complexStats, setComplexStats] = useState<ComplexStats | null>(null);
  const [outcome, setOutcome] = useState<RefinementOutcome | null>(null);
  // The graph the outcome describes: once the graph changes it no longer applies
  const [outcomeGraph, setOutcomeGraph] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);

  const graph = useGraphStore((state) => state.graph);
  const setEmbeddings = useEmbeddingStore((state) => state.setEmbeddings);
  // Read from the store: the vectors outlive this hook's state when the graph
  // changes or the user leaves the page and comes back
  const refinedInUse = useEmbeddingStore(hasRefinedVectors);
  const controllerRef = useRef<AbortController | null>(null);

  // Leaving the page cancels the request: its result would land in a global
  // store the user may have changed meanwhile
  useEffect(() => () => controllerRef.current?.abort(), []);

  const processEmbeddings = useCallback(async (): Promise<RefinementOutcome | null> => {
    setIsProcessing(true);
    setProgress(10);
    setMessage('Training on this graph (held-out link prediction)...');
    setError(null);
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    try {
      const nodes = graph.getAllNodes();
      const edges = graph.getAllEdges();
      if (nodes.length < 2) throw new Error('Need at least 2 nodes for embedding refinement');

      const current = Array.from(useEmbeddingStore.getState().embeddings.values());
      const inputs: Record<string, number[]> = {};
      for (const emb of current) inputs[emb.conceptId] = emb.sourceVector ?? emb.vector;

      const missing = nodes.filter((n) => !inputs[n.id]);
      if (missing.length > 0) {
        throw new Error(`Missing embeddings for ${missing.length} nodes. Generate embeddings first.`);
      }

      const response = await fetch('/api/embeddings/compute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodes: nodes.map(({ id, label, type, domain }) => ({ id, label, type, domain })),
          edges: edges.map(({ id, source, target, relationType, confidence }) => ({
            id,
            source,
            target,
            relationType,
            confidence,
          })),
          embeddings: inputs,
        }),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (result?.complexStats) setComplexStats(result.complexStats);
      if (!response.ok || !result?.success) {
        throw new Error(result?.error ?? `HTTP ${response.status}`);
      }

      // The graph was replaced or edited (import, pipeline reload) while the
      // server trained: these vectors belong to the old one
      if (useGraphStore.getState().graph !== graph) {
        throw new Error('The graph changed during refinement. Run it again.');
      }

      const report = result.report as RefinementReport;
      const refined = result.refinedEmbeddings as Record<string, number[]>;
      const applied = report.improved;

      setEmbeddings(
        current.map((emb) => {
          const source = emb.sourceVector ?? emb.vector;
          return applied && refined[emb.conceptId]
            ? { ...emb, vector: refined[emb.conceptId], sourceVector: source }
            : { ...emb, vector: source, sourceVector: undefined };
        })
      );

      const next = { report, applied };
      setOutcome(next);
      setOutcomeGraph(graph);
      setProgress(100);
      setMessage(applied ? 'Refined embeddings applied' : 'No improvement: input embeddings kept');
      return next;
    } catch (err) {
      if (controller.signal.aborted) return null;
      setError((err as Error).message);
      setMessage('Failed');
      return null;
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      setIsProcessing(false);
    }
  }, [graph, setEmbeddings]);

  /** Back to the input (semantic) embeddings. */
  const revertToInput = useCallback(() => {
    const current = Array.from(useEmbeddingStore.getState().embeddings.values());
    setEmbeddings(current.map((emb) => ({ ...emb, vector: emb.sourceVector ?? emb.vector, sourceVector: undefined })));
    setOutcome((o) => (o ? { ...o, applied: false } : o));
  }, [setEmbeddings]);

  const reset = useCallback(() => {
    setIsProcessing(false);
    setProgress(0);
    setMessage('');
    setError(null);
    setComplexStats(null);
    setOutcome(null);
    setOutcomeGraph(null);
  }, []);

  return {
    isProcessing,
    progress,
    message,
    complexStats,
    outcome: outcomeGraph === graph ? outcome : null,
    refinedInUse,
    error,
    processEmbeddings,
    revertToInput,
    reset,
  };
}
