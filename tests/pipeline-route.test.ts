// Integration tests for /api/projects/[id]/pipeline against a real SQLite database
// (created by tests/setup/db.ts).

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { GET, POST, PUT } from '@/app/api/projects/[id]/pipeline/route';
import {
  fromPipelinePayload,
  pipelinePayloadSchema,
  toPipelinePayload,
  type PipelinePayload,
  type PipelinePayloadInput,
} from '@/lib/pipeline/contract';

const url = (id: string) => `http://localhost/api/projects/${id}/pipeline`;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function send(method: 'PUT' | 'POST', id: string, body: unknown) {
  const handler = method === 'PUT' ? PUT : POST;
  return handler(
    new NextRequest(url(id), {
      method,
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
    ctx(id)
  );
}

async function load(id: string): Promise<PipelinePayload> {
  const res = await GET(new NextRequest(url(id)), ctx(id));
  expect(res.status).toBe(200);
  return (await res.json()).pipeline;
}

async function newProject(name = 'test') {
  return prisma.project.create({ data: { name } });
}

/** A small but complete pipeline: hierarchy, provenance, variables, edge values. */
const sample: PipelinePayloadInput = {
  topics: [
    { id: 'root', name: 'Climate', description: 'Root topic', causalRelevance: '', depth: 0, parentId: null },
    { id: 't1', name: 'Oceans', description: 'Sea level', causalRelevance: 'warming drives it', depth: 1, parentId: 'root' },
    { id: 't2', name: 'Ice', depth: 2, parentId: 't1' },
  ],
  questions: [
    { id: 'q1', text: 'What raises sea level?', type: 'cause', variables: ['sea level', 'ice melt'], topicId: 't1' },
  ],
  statements: [
    {
      id: 's1',
      text: 'Ice melt raises sea level.',
      cause: 'ice melt',
      effect: 'sea level rise',
      mechanism: 'added water volume',
      confidence: 0,
      questionId: 'q1',
    },
  ],
  triples: [
    { source: 'Ice Melt', relation: 'causes', target: 'Sea Level Rise', confidence: 0.9, statementId: 's1' },
    { source: 'ice  melt', relation: 'increases', target: 'Sea Level Rise', confidence: 0.4, statementId: 's1' },
  ],
};

beforeEach(async () => {
  await prisma.project.deleteMany();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('PUT then GET', () => {
  it('round-trips hierarchy, provenance and every field without loss', async () => {
    const project = await newProject();
    const res = await send('PUT', project.id, sample);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ topics: 3, questions: 1, statements: 1, triples: 2, concepts: 2 });

    const loaded = await load(project.id);
    expect(loaded).toEqual({
      topics: [
        { id: 'root', name: 'Climate', description: 'Root topic', causalRelevance: '', depth: 0, parentId: null },
        { id: 't1', name: 'Oceans', description: 'Sea level', causalRelevance: 'warming drives it', depth: 1, parentId: 'root' },
        { id: 't2', name: 'Ice', description: null, causalRelevance: null, depth: 2, parentId: 't1' },
      ],
      questions: [
        { id: 'q1', text: 'What raises sea level?', type: 'cause', variables: ['sea level', 'ice melt'], topicId: 't1' },
      ],
      statements: [
        {
          id: 's1',
          text: 'Ice melt raises sea level.',
          cause: 'ice melt',
          effect: 'sea level rise',
          mechanism: 'added water volume',
          confidence: 0, // not coerced to 1
          questionId: 'q1',
        },
      ],
      triples: [
        // "ice  melt" normalizes to the concept first seen as "Ice Melt"
        { source: 'Ice Melt', relation: 'causes', target: 'Sea Level Rise', confidence: 0.9, statementId: 's1' },
        { source: 'Ice Melt', relation: 'increases', target: 'Sea Level Rise', confidence: 0.4, statementId: 's1' },
      ],
    });
  });

  it('accepts a loaded payload (with nulls) back as-is', async () => {
    const project = await newProject();
    await send('PUT', project.id, sample);
    const loaded = await load(project.id);

    const res = await send('PUT', project.id, loaded);
    expect(res.status).toBe(200);
    expect(await load(project.id)).toEqual(loaded);
  });

  it('survives the store round-trip: payload -> store state -> payload', async () => {
    const project = await newProject();
    await send('PUT', project.id, sample);
    const loaded = await load(project.id);

    const state = fromPipelinePayload(pipelinePayloadSchema.parse(loaded));
    expect(state.topics.find((t) => t.id === 't1')?.children.map((c) => c.id)).toEqual(['t2']);
    expect(state.topics.find((t) => t.id === 't1')?.questionCount).toBe(1);

    await send('PUT', project.id, toPipelinePayload(state));
    expect(await load(project.id)).toEqual(loaded);
  });

  it('replaces previous data instead of accumulating it', async () => {
    const project = await newProject();
    await send('PUT', project.id, sample);
    await send('PUT', project.id, {
      topics: [{ id: 'other', name: 'Other' }],
      triples: [{ source: 'x', relation: 'causes', target: 'y' }],
    });

    const loaded = await load(project.id);
    expect(loaded.topics.map((t) => t.id)).toEqual(['other']);
    expect(loaded.questions).toEqual([]);
    expect(loaded.triples).toEqual([
      { source: 'x', relation: 'causes', target: 'y', confidence: 1, statementId: null },
    ]);
    expect(await prisma.concept.count({ where: { projectId: project.id } })).toBe(2);
  });
});

describe('project isolation', () => {
  it('stores the same payload (same client ids, same triples) in two projects', async () => {
    const a = await newProject('A');
    const b = await newProject('B');

    expect((await send('PUT', a.id, sample)).status).toBe(200);
    expect((await send('PUT', b.id, sample)).status).toBe(200);

    const [loadedA, loadedB] = await Promise.all([load(a.id), load(b.id)]);
    expect(loadedB).toEqual(loadedA);
    expect(loadedB.triples).toHaveLength(2);
  });

  it('replacing one project leaves the other untouched', async () => {
    const a = await newProject('A');
    const b = await newProject('B');
    await send('PUT', a.id, sample);
    await send('PUT', b.id, sample);

    await send('PUT', a.id, { topics: [] });
    expect((await load(a.id)).triples).toEqual([]);
    expect((await load(b.id)).triples).toHaveLength(2);
  });

  it('deleting a project cascades to its concepts and triples only', async () => {
    const a = await newProject('A');
    const b = await newProject('B');
    await send('PUT', a.id, sample);
    await send('PUT', b.id, sample);

    await prisma.project.delete({ where: { id: a.id } });
    expect(await prisma.concept.count()).toBe(2);
    expect(await prisma.triple.count()).toBe(2);
    expect((await load(b.id)).triples).toHaveLength(2);
  });
});

describe('references', () => {
  it('stores unknown references as null instead of failing', async () => {
    const project = await newProject();
    const res = await send('PUT', project.id, {
      topics: [{ id: 't', name: 'T', parentId: 'missing-parent' }],
      questions: [{ id: 'q', text: 'Q?', topicId: 'missing-topic' }],
      statements: [{ id: 's', text: 'S.', questionId: 'missing-question' }],
      triples: [{ source: 'a', relation: 'causes', target: 'b', statementId: 'missing-statement' }],
    });
    expect(res.status).toBe(200);

    const loaded = await load(project.id);
    expect(loaded.topics[0].parentId).toBeNull();
    expect(loaded.questions[0].topicId).toBeNull();
    expect(loaded.statements[0].questionId).toBeNull();
    expect(loaded.triples[0].statementId).toBeNull();
  });

  it('accepts children listed before their parent and breaks parent cycles', async () => {
    const project = await newProject();
    const res = await send('PUT', project.id, {
      topics: [
        { id: 'child', name: 'Child', parentId: 'parent' },
        { id: 'parent', name: 'Parent' },
        { id: 'x', name: 'X', parentId: 'y' },
        { id: 'y', name: 'Y', parentId: 'x' },
      ],
    });
    expect(res.status).toBe(200);

    const parents = Object.fromEntries((await load(project.id)).topics.map((t) => [t.id, t.parentId]));
    expect(parents.child).toBe('parent');
    expect([parents.x, parents.y].filter((p) => p === null)).toHaveLength(1);
  });

  it('keeps the first item when a payload repeats an id or an edge', async () => {
    const project = await newProject();
    const res = await send('PUT', project.id, {
      topics: [
        { id: 't', name: 'First' },
        { id: 't', name: 'Second' },
      ],
      triples: [
        { source: 'a', relation: 'causes', target: 'b', confidence: 0.7 },
        { source: 'A', relation: 'causes', target: 'B', confidence: 0.1 },
      ],
    });
    expect(await res.json()).toMatchObject({ topics: 1, triples: 1, duplicateTriples: 1 });

    const loaded = await load(project.id);
    expect(loaded.topics.map((t) => t.name)).toEqual(['First']);
    expect(loaded.triples.map((t) => t.confidence)).toEqual([0.7]);
  });
});

describe('POST (append)', () => {
  it('adds new items, skips known ones, and links to existing rows', async () => {
    const project = await newProject();
    await send('PUT', project.id, sample);

    const res = await send('POST', project.id, {
      topics: [sample.topics![0], { id: 't3', name: 'Glaciers', depth: 2, parentId: 't1' }],
      statements: [{ id: 's2', text: 'Glacier loss raises sea level.', questionId: 'q1' }],
      triples: [
        sample.triples![0], // already stored
        { source: 'glacier loss', relation: 'causes', target: 'sea level rise', statementId: 's2' },
      ],
    });
    expect(await res.json()).toMatchObject({ topics: 1, statements: 1, triples: 1, duplicateTriples: 1, concepts: 1 });

    const loaded = await load(project.id);
    expect(loaded.topics.find((t) => t.id === 't3')?.parentId).toBe('t1');
    expect(loaded.statements.find((s) => s.id === 's2')?.questionId).toBe('q1');
    expect(loaded.triples.at(-1)).toMatchObject({ source: 'glacier loss', target: 'Sea Level Rise', statementId: 's2' });
  });
});

describe('validation and errors', () => {
  it('returns 404 for an unknown project', async () => {
    expect((await send('PUT', 'nope', sample)).status).toBe(404);
    expect((await GET(new NextRequest(url('nope')), ctx('nope'))).status).toBe(404);
  });

  it('returns 400 for malformed JSON and invalid payloads', async () => {
    const project = await newProject();
    expect((await send('PUT', project.id, '{not json')).status).toBe(400);
    expect((await send('PUT', project.id, { triples: [{ source: ' ', relation: 'causes', target: 'b' }] })).status).toBe(400);
    expect((await send('PUT', project.id, { topics: [{ id: 't' }] })).status).toBe(400);
  });

  it('clamps out-of-range confidences instead of rejecting the save', async () => {
    const project = await newProject();
    await send('PUT', project.id, { triples: [{ source: 'a', relation: 'causes', target: 'b', confidence: 95 }] });
    expect((await load(project.id)).triples[0].confidence).toBe(1);
  });
});

describe('scale', () => {
  it('saves a few thousand rows in one request', async () => {
    const project = await newProject();
    const n = 3000;
    const payload: PipelinePayloadInput = {
      topics: Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, name: `Topic ${i}`, parentId: i ? `t${i - 1}` : null })),
      statements: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, text: `Statement ${i}` })),
      triples: Array.from({ length: n }, (_, i) => ({
        source: `concept ${i}`,
        relation: 'causes',
        target: `concept ${i + 1}`,
        statementId: `s${i}`,
      })),
    };

    const started = Date.now();
    const res = await send('PUT', project.id, payload);
    expect(res.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(15_000);

    const loaded = await load(project.id);
    expect(loaded.triples).toHaveLength(n);
    expect(loaded.topics.at(-1)?.parentId).toBe('t298');
  });
});
