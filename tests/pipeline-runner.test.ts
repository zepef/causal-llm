import { describe, expect, it, vi } from 'vitest';
import { runPipeline, type PipelineSettings } from '@/lib/pipeline/runner';
import { LlmRequestError, type PostOptions } from '@/lib/llm/client';
import * as realApi from '@/lib/llm/api';

const settings: PipelineSettings = {
  maxTopicDepth: 2,
  questionsPerTopic: 2,
  statementsPerQuestion: 2,
  concurrency: 2,
};

const tick = (ms = 2) => new Promise((r) => setTimeout(r, ms));

/** Fake API: 2 subtopics per topic, 2 questions per topic, 2 statements per question, 1 triple each. */
function fakeApi(overrides: Partial<typeof realApi> = {}) {
  let n = 0;
  const id = (p: string) => `${p}${++n}`;
  const api = {
    toTopicNodes: realApi.toTopicNodes,
    expandTopic: vi.fn(async (topic: { name: string }, _max: number, opts?: PostOptions) => {
      await tick();
      opts?.signal?.throwIfAborted();
      return [1, 2].map((i) => ({ id: id('t'), name: `${topic.name}.${i}`, description: '', causalRelevance: '' }));
    }),
    generateQuestions: vi.fn(async (topic: { id: string; name: string }) => {
      await tick();
      return [1, 2, 3].map((i) => ({ id: id('q'), text: `${topic.name}?${i}`, type: 'cause' as const, variables: [], topicId: topic.id }));
    }),
    generateStatements: vi.fn(async (q: { id: string; text: string }) => {
      await tick();
      return [1, 2].map((i) => ({ id: id('s'), text: `${q.text}!${i}`, confidence: 0.9, questionId: q.id, triples: [] }));
    }),
    extractTriples: vi.fn(async (s: { id: string; text: string }) => {
      await tick();
      return {
        triples: [{ id: id('x'), source: s.text, relation: 'causes' as const, target: 'y', confidence: 0.8, statementId: s.id, statementText: s.text }],
        concepts: [],
      };
    }),
    ...overrides,
  };
  return api as unknown as typeof realApi;
}

describe('runPipeline', () => {
  it('runs every stage and reports each one', async () => {
    const stages: string[] = [];
    const result = await runPipeline('Climate', settings, new AbortController().signal, {
      onStageComplete: (stage, items) => stages.push(`${stage}:${items.length}`),
    }, { api: fakeApi() });

    // maxTopicDepth 2: root and its 2 children are expanded, grandchildren are leaves.
    expect(result.topics.length).toBe(7); // root, 2 children, 4 grandchildren
    expect(result.questions.length).toBe(4 * 2); // 4 leaves, capped at 2 questions each
    expect(result.statements.length).toBe(8 * 2);
    expect(result.triples.length).toBe(16);
    expect(result.errors).toEqual([]);
    expect(result.stopped).toBe(false);
    expect(stages).toEqual(['topics:7', 'questions:8', 'statements:16', 'triples:16']);
  });

  it('keeps going past failed items and reports them', async () => {
    const api = fakeApi();
    const generateStatements = api.generateStatements;
    (api as { generateStatements: unknown }).generateStatements = vi.fn(async (q: { id: string; text: string }) => {
      if (q.text.endsWith('?1')) throw new LlmRequestError('Failed to generate statements: truncated', 500);
      return generateStatements(q);
    });
    const result = await runPipeline('Climate', settings, new AbortController().signal, {}, { api });
    expect(result.errors).toHaveLength(4);
    expect(result.errors[0]).toMatchObject({ stage: 'statements', message: expect.stringContaining('truncated') });
    expect(result.statements).toHaveLength(8);
    expect(result.triples).toHaveLength(8);
  });

  it('stops at the first auth error instead of failing every request', async () => {
    const expandTopic = vi.fn(async () => {
      throw new LlmRequestError('Missing API key: enter yours in Settings', 401, 'missing_api_key');
    });
    const stages: string[] = [];
    const result = await runPipeline(
      'Climate',
      settings,
      new AbortController().signal,
      { onStageComplete: (stage) => stages.push(stage) },
      { api: fakeApi({ expandTopic }) }
    );
    expect(result.fatalError).toMatch(/Missing API key/);
    expect(expandTopic).toHaveBeenCalledTimes(1);
    expect(result.questions).toEqual([]);
    expect(stages).toEqual(['topics']);
  });

  it('stops on abort, keeps partial results and does not count aborts as errors', async () => {
    const controller = new AbortController();
    const api = fakeApi();
    const generateStatements = api.generateStatements;
    let calls = 0;
    (api as { generateStatements: unknown }).generateStatements = vi.fn(
      async (q: { id: string; text: string }, opts?: PostOptions) => {
        if (++calls === 3) controller.abort();
        await tick();
        opts?.signal?.throwIfAborted();
        return generateStatements(q);
      }
    );
    const stages: string[] = [];
    const result = await runPipeline(
      'Climate',
      settings,
      controller.signal,
      { onStageComplete: (stage, items) => stages.push(`${stage}:${items.length}`) },
      { api }
    );
    expect(result.stopped).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.questions).toHaveLength(8);
    expect(result.statements.length).toBeLessThan(16);
    expect(result.triples).toEqual([]);
    expect(stages.at(-1)).toMatch(/^statements:/);
    expect(api.extractTriples).not.toHaveBeenCalled();
  });

  it('bounds the requests in flight', async () => {
    let inFlight = 0;
    let peak = 0;
    const api = fakeApi();
    const generateStatements = api.generateStatements;
    (api as { generateStatements: unknown }).generateStatements = vi.fn(async (q: { id: string; text: string }) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      try {
        await tick(5);
        return await generateStatements(q);
      } finally {
        inFlight--;
      }
    });
    await runPipeline('Climate', { ...settings, concurrency: 3 }, new AbortController().signal, {}, { api });
    expect(peak).toBe(3);
  });
});
