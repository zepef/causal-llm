import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const post = (body: unknown) =>
  new NextRequest('http://localhost/api/embeddings/generate', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });

const dot = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0);

describe('POST /api/embeddings/generate (embedder mocked)', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('@/lib/embeddings/text-embedder');
  });

  it('returns one vector per concept, in order, with model metadata', async () => {
    vi.doMock('@/lib/embeddings/text-embedder', () => ({
      embedTexts: vi.fn(async (texts: string[]) => ({
        vectors: texts.map((_, i) => [i, 0, 0]),
        model: 'mock-model',
        dimension: 3,
      })),
    }));
    const { POST } = await import('@/app/api/embeddings/generate/route');

    const res = await POST(post({ concepts: [{ id: 'a', label: ' Ice melt ' }, { id: 'b', label: 'Sea level', domain: 'climate' }] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      model: 'mock-model',
      dimension: 3,
      embeddings: [
        { conceptId: 'a', label: 'Ice melt', domain: 'default', vector: [0, 0, 0] },
        { conceptId: 'b', label: 'Sea level', domain: 'climate', vector: [1, 0, 0] },
      ],
    });
  });

  it('reports a model failure as 503 instead of returning placeholder vectors', async () => {
    vi.doMock('@/lib/embeddings/text-embedder', () => ({
      embedTexts: vi.fn(async () => {
        throw new Error('fetch failed');
      }),
    }));
    const { POST } = await import('@/app/api/embeddings/generate/route');

    const res = await POST(post({ concepts: [{ id: 'a', label: 'x' }] }));
    expect(res.status).toBe(503);
    // The error text stays in the server log
    expect(await res.json()).toEqual({ error: 'Embedding model unavailable' });
  });

  it('validates the request', async () => {
    const { POST } = await import('@/app/api/embeddings/generate/route');
    expect((await POST(post({ concepts: [] }))).status).toBe(400);
    expect((await POST(post({ concepts: [{ id: 'a', label: '   ' }] }))).status).toBe(400);
    expect((await POST(post('{oops'))).status).toBe(400);
  });
});

// Downloads the model (~23 MB) on first run: opt in with RUN_MODEL_TESTS=1.
describe.runIf(process.env.RUN_MODEL_TESTS === '1')('embedTexts (real model)', () => {
  it('produces normalized vectors whose neighbourhoods are semantic', { timeout: 180_000 }, async () => {
    const { embedTexts } = await import('@/lib/embeddings/text-embedder');
    const { vectors, dimension } = await embedTexts([
      'sea level rise',
      'rising ocean levels',
      'melting glaciers',
      'consumer price inflation',
      'interest rate increase',
    ]);
    const [sea, ocean, glacier, inflation, rates] = vectors;

    expect(dimension).toBe(384);
    for (const v of vectors) expect(dot(v, v)).toBeCloseTo(1, 4);

    expect(dot(sea, ocean)).toBeGreaterThan(dot(sea, inflation) + 0.2);
    expect(dot(glacier, sea)).toBeGreaterThan(dot(glacier, rates));
    expect(dot(inflation, rates)).toBeGreaterThan(dot(inflation, ocean));
  });
});
