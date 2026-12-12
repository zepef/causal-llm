// DEMOCRITUS - Full pipeline orchestration (topics -> questions -> statements -> triples)
//
// Framework-free so it can be tested: the React hook (hooks/usePipelineRunner)
// only wires state, settings and an AbortController around it.
//
// - Stop: the signal aborts in-flight requests (and, through request.signal,
//   the upstream Anthropic calls); results obtained so far are kept.
// - Concurrency: at most `concurrency` requests in flight per stage.
// - Errors: every failed item is reported; an auth error (401/403) stops the
//   run at once, since every further request would fail the same way.
// - Retries: transient failures (429, overload, network) are retried by
//   postLlm with backoff.

import type { CausalQuestion, CausalStatement, CausalTriple, TopicNode } from '@/types/graph';
import { runPool, type PoolOutcome } from '@/lib/async/pool';
import { errorMessage, isAbortError, isFatalError, type PostOptions } from '@/lib/llm/client';
import * as llm from '@/lib/llm/api';

export type PipelineStage = 'topics' | 'questions' | 'statements' | 'triples';

export interface PipelineSettings {
  maxTopicDepth: number;
  questionsPerTopic: number;
  statementsPerQuestion: number;
  concurrency: number;
  /** Children of a topic that are expanded further (breadth limit). */
  childrenExpandedPerTopic?: number;
  maxQuestionTopics?: number;
  maxQuestions?: number;
  maxStatements?: number;
}

export interface StageError {
  stage: PipelineStage;
  item: string;
  message: string;
}

export interface PipelineProgress {
  stage: PipelineStage;
  done: number;
  total: number;
  failed: number;
}

export interface PipelineResult {
  topics: TopicNode[];
  questions: CausalQuestion[];
  statements: CausalStatement[];
  triples: CausalTriple[];
  errors: StageError[];
  /** True when stopped by the signal; results hold what was done until then. */
  stopped: boolean;
  /** Set when an error made every further request pointless (e.g. no API key). */
  fatalError?: string;
}

export interface PipelineCallbacks {
  onProgress?: (progress: PipelineProgress) => void;
  /** Called once per stage with its results (partial if stopped). */
  onStageComplete?: (
    stage: PipelineStage,
    items: TopicNode[] | CausalQuestion[] | CausalStatement[] | CausalTriple[]
  ) => void;
}

export interface PipelineDeps {
  api?: typeof llm;
  /** Extra options for every request (tests use them to shorten backoff). */
  requestOptions?: Omit<PostOptions, 'signal'>;
}

class Halt extends Error {}

export async function runPipeline(
  rootTopic: string,
  settings: PipelineSettings,
  signal: AbortSignal,
  callbacks: PipelineCallbacks = {},
  deps: PipelineDeps = {}
): Promise<PipelineResult> {
  const api = deps.api ?? llm;
  const post: PostOptions = { ...deps.requestOptions, signal };
  const {
    maxTopicDepth,
    questionsPerTopic,
    statementsPerQuestion,
    concurrency,
    childrenExpandedPerTopic = 3,
    maxQuestionTopics = 10,
    maxQuestions = 20,
    maxStatements = 30,
  } = settings;

  const result: PipelineResult = {
    topics: [],
    questions: [],
    statements: [],
    triples: [],
    errors: [],
    stopped: false,
  };

  /** Run one stage's requests; records failures; throws Halt on stop or fatal error. */
  async function stage<T, R>(
    name: PipelineStage,
    items: readonly T[],
    label: (item: T) => string,
    worker: (item: T) => Promise<R>,
    onValue: (item: T, value: R) => void,
    progressBase = { done: 0, total: items.length }
  ): Promise<void> {
    let done = progressBase.done;
    let failed = 0;
    const total = progressBase.total;
    callbacks.onProgress?.({ stage: name, done, total, failed });

    const outcomes = await runPool(items, (item) => worker(item), {
      concurrency,
      signal,
      isFatal: isFatalError,
      onSettled: (o: PoolOutcome<T, R>) => {
        // Skipped and aborted items were not done: they stay out of the count.
        if (o.status === 'skipped' || (o.status === 'rejected' && (isAbortError(o.error) || signal.aborted))) return;
        done++;
        if (o.status === 'fulfilled') onValue(o.item, o.value);
        else {
          failed++;
          result.errors.push({ stage: name, item: label(o.item), message: errorMessage(o.error) });
        }
        callbacks.onProgress?.({ stage: name, done, total, failed });
      },
    });

    const fatal = outcomes.find((o) => o.status === 'rejected' && isFatalError(o.error));
    if (fatal && fatal.status === 'rejected') {
      result.fatalError = errorMessage(fatal.error);
      throw new Halt();
    }
    if (signal.aborted) {
      result.stopped = true;
      throw new Halt();
    }
  }

  let current: PipelineStage = 'topics';
  try {
    // STAGE 1: topic expansion, breadth-first, one level at a time.
    const root: TopicNode = {
      id: `root-${Date.now()}`,
      name: rootTopic,
      description: 'Root topic for causal exploration',
      causalRelevance: '',
      depth: 0,
      parentId: undefined,
      children: [],
      expanded: true,
      questionCount: 0,
    };
    result.topics.push(root);

    let level: TopicNode[] = maxTopicDepth > 0 ? [root] : [];
    let expanded = 0;
    while (level.length > 0) {
      const nextLevel: TopicNode[] = [];
      await stage(
        'topics',
        level,
        (t) => t.name,
        (t) => api.expandTopic(t, maxTopicDepth, post),
        (parent, subtopics) => {
          const children = api.toTopicNodes(subtopics, parent);
          parent.children = children;
          result.topics.push(...children);
          if (parent.depth + 1 < maxTopicDepth) nextLevel.push(...children.slice(0, childrenExpandedPerTopic));
        },
        { done: expanded, total: expanded + level.length }
      );
      expanded += level.length;
      level = nextLevel;
    }
    callbacks.onStageComplete?.('topics', result.topics);

    // STAGE 2: questions for leaf topics (all topics if there are few).
    current = 'questions';
    const questionTopics =
      result.topics.length <= 5
        ? result.topics
        : result.topics.filter((t) => t.children.length === 0).slice(0, maxQuestionTopics);
    await stage(
      'questions',
      questionTopics,
      (t) => t.name,
      // Requests run in parallel, so each only knows the questions settled before it starts.
      (t) => api.generateQuestions(t, result.questions.map((q) => q.text), post),
      (_, questions) => result.questions.push(...questions.slice(0, questionsPerTopic))
    );
    callbacks.onStageComplete?.('questions', result.questions);

    // STAGE 3: statements.
    current = 'statements';
    await stage(
      'statements',
      result.questions.slice(0, maxQuestions),
      (q) => q.text,
      (q) => api.generateStatements(q, post),
      (_, statements) => result.statements.push(...statements.slice(0, statementsPerQuestion))
    );
    callbacks.onStageComplete?.('statements', result.statements);

    // STAGE 4: triples.
    current = 'triples';
    await stage(
      'triples',
      result.statements.slice(0, maxStatements),
      (s) => s.text,
      (s) => api.extractTriples(s, post),
      (_, { triples }) =>
        result.triples.push(
          ...triples.map((t) => ({
            source: t.source,
            relation: t.relation,
            target: t.target,
            confidence: t.confidence,
            statementId: t.statementId,
          }))
        )
    );
    callbacks.onStageComplete?.('triples', result.triples);
  } catch (error) {
    if (!(error instanceof Halt)) throw error;
    // Keep what the interrupted stage produced.
    const partial = {
      topics: result.topics,
      questions: result.questions,
      statements: result.statements,
      triples: result.triples,
    }[current];
    callbacks.onStageComplete?.(current, partial);
  }

  return result;
}
