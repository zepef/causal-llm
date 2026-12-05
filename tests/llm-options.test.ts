import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  DEFAULT_MAX_TOKENS,
  DEFAULT_MODEL,
  FAST_MODEL,
  LLM_MODELS,
  isLlmModelId,
  llmRequestOptionsSchema,
} from '@/lib/llm/models';
import { migrateSettings } from '@/stores/settingsStore';

const createMock = vi.hoisted(() => vi.fn());
vi.mock('@anthropic-ai/sdk', async () =>
  (await import('./setup/anthropic-sdk-mock')).createSdkMock(createMock)
);

function post(path: string, body: unknown) {
  return new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
    // The user's key travels in its httpOnly cookie, never in the body
    headers: { 'Content-Type': 'application/json', Cookie: 'democritus_api_key=sk-test' },
  });
}

function textResponse(text: string) {
  return { stop_reason: 'end_turn', content: [{ type: 'text', text }] };
}

describe('model catalogue', () => {
  it('lists only current models and the defaults are in it', () => {
    const ids = LLM_MODELS.map((m) => m.id);
    expect(ids).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    expect(isLlmModelId(DEFAULT_MODEL)).toBe(true);
    expect(isLlmModelId(FAST_MODEL)).toBe(true);
  });

  it('rejects retired or unknown model ids and out-of-range budgets', () => {
    for (const model of ['claude-3-opus-20240229', 'claude-haiku-4-20250514', 'gpt-4']) {
      expect(llmRequestOptionsSchema.safeParse({ model }).success).toBe(false);
    }
    expect(llmRequestOptionsSchema.safeParse({ maxTokens: 100 }).success).toBe(false);
    expect(llmRequestOptionsSchema.safeParse({ maxTokens: 1_000_000 }).success).toBe(false);
    expect(llmRequestOptionsSchema.safeParse({ model: 'claude-sonnet-5-5', maxTokens: 8000 }).success).toBe(true);
  });
});

describe('settings migration (persisted v0 -> v3)', () => {
  it('replaces retired models, drops temperature and the stored key, and lifts too-small budgets', () => {
    const migrated = migrateSettings({
      anthropicApiKey: 'sk-test',
      llmModel: 'claude-sonnet-4-20250514',
      maxTokens: 4096,
      temperature: 0.7,
      maxTopicDepth: 4,
    });
    // The key leaves the persisted settings (it moves to the httpOnly cookie)
    expect(migrated).toEqual({
      llmModel: DEFAULT_MODEL,
      maxTokens: DEFAULT_MAX_TOKENS,
      llmConcurrency: 3,
      maxTopicDepth: 4,
    });
  });

  it('keeps a valid model, and a v1 budget clamped to range', () => {
    expect(migrateSettings({ llmModel: 'claude-haiku-5-5', maxTokens: 8000 }, 1)).toEqual({
      llmModel: 'claude-haiku-5-5',
      maxTokens: 8000,
      llmConcurrency: 3,
    });
    expect(migrateSettings({ maxTokens: 999_999 }, 1).maxTokens).toBe(32000);
  });
});

describe('LLM routes forward the selected model and budget', () => {
  it('sends the requested model and max_tokens, and no sampling parameters', async () => {
    createMock.mockResolvedValueOnce(
      textResponse('{"subtopics":[{"name":"Oceans","description":"d","causalRelevance":"r"}]}')
    );
    const { POST } = await import('@/app/api/llm/topics/route');

    const res = await POST(
      post('/api/llm/topics', { topic: 'Climate', depth: 0, maxDepth: 2, model: 'claude-haiku-5-5', maxTokens: 8000 })
    );
    expect(res.status).toBe(200);
    const request = createMock.mock.calls.at(-1)![0];
    expect(request).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: 8000 });
    expect(request).not.toHaveProperty('temperature');
    expect(request).not.toHaveProperty('top_p');
  });

  it('falls back to the default model and budget', async () => {
    createMock.mockResolvedValueOnce(textResponse('{"statements":[]}'));
    const { POST } = await import('@/app/api/llm/statements/route');

    const res = await POST(post('/api/llm/statements', { question: 'Why?' }));
    expect(res.status).toBe(200);
    expect(createMock.mock.calls.at(-1)![0]).toMatchObject({ model: DEFAULT_MODEL, max_tokens: DEFAULT_MAX_TOKENS });
  });

  it('rejects a retired model before calling the API', async () => {
    createMock.mockClear();
    const { POST } = await import('@/app/api/llm/triples/route');

    const res = await POST(post('/api/llm/triples', { statement: 'A causes B.', model: 'claude-3-opus-20240229' }));
    expect(res.status).toBe(400);
    expect(createMock).not.toHaveBeenCalled();
  });

  it('reports truncation and refusals instead of failing on JSON parsing', async () => {
    const { POST } = await import('@/app/api/llm/questions/route');

    createMock.mockResolvedValueOnce({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"quest' }] });
    let res = await POST(post('/api/llm/questions', { topic: 'Climate' }));
    expect(res.status).toBe(500);
    expect((await res.clone().json()).code).toBe('bad_model_output');
    expect((await res.json()).details).toMatch(/max_tokens/);

    createMock.mockResolvedValueOnce({ stop_reason: 'refusal', content: [] });
    res = await POST(post('/api/llm/questions', { topic: 'Climate' }));
    expect((await res.json()).details).toMatch(/refusal/);
  });

  it('tests the saved key with a model listing, without generating tokens', async () => {
    createMock.mockClear();
    const { POST } = await import('@/app/api/settings/test-api-key/route');

    const res = await POST(post('/api/settings/test-api-key', {}));
    expect(res.status).toBe(200);
    expect(createMock).not.toHaveBeenCalled();
  });
});
