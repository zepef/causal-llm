// DEMOCRITUS - Concept embedding API
// Embeds concept labels with a local sentence-embedding model (lib/embeddings/text-embedder.ts).
//
// This replaces an earlier version that asked an LLM to invent numeric vectors,
// padded them with sin/cos and silently fell back to hash vectors on failure:
// those positions carried no semantic information. Failures are now reported,
// and the caller decides whether to use placeholder vectors (and says so).

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { embedTexts } from '@/lib/embeddings/text-embedder';

export const runtime = 'nodejs';

const requestSchema = z.object({
  concepts: z
    .array(
      z.object({
        id: z.string().min(1).max(500),
        label: z.string().trim().min(1).max(500),
        domain: z.string().max(100).optional(),
      })
    )
    .min(1, 'No concepts provided')
    .max(5_000),
});

export async function POST(request: NextRequest) {
  let concepts: z.infer<typeof requestSchema>['concepts'];
  try {
    ({ concepts } = requestSchema.parse(await request.json()));
  } catch (error) {
    const details = error instanceof z.ZodError ? error.issues : 'Request body is not valid JSON';
    return NextResponse.json({ error: 'Invalid request', details }, { status: 400 });
  }

  try {
    const { vectors, model, dimension } = await embedTexts(concepts.map((c) => c.label));
    return NextResponse.json({
      model,
      dimension,
      embeddings: concepts.map((c, i) => ({
        conceptId: c.id,
        label: c.label,
        domain: c.domain ?? 'default',
        vector: vectors[i],
      })),
    });
  } catch (error) {
    console.error('Embedding generation failed:', error);
    return NextResponse.json(
      // The error itself is only logged: its text can carry server paths
      { error: 'Embedding model unavailable' },
      { status: 503 }
    );
  }
}
