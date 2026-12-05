// DEMOCRITUS - Pipeline Data API
// Save and load pipeline data (topics, questions, statements, triples) for a project

import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db/prisma';
import { z } from 'zod';

interface RouteParams {
  params: Promise<{ id: string }>;
}

// Schema for pipeline data - matches frontend types
const pipelineSchema = z.object({
  topics: z.array(z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().optional(),
  })).optional(),
  questions: z.array(z.object({
    id: z.string(),
    topicId: z.string().optional(),
    text: z.string(),
    questionType: z.string().optional(),
  })).optional(),
  statements: z.array(z.object({
    id: z.string(),
    questionId: z.string().optional(),
    text: z.string(),
    confidence: z.number().optional(),
    source: z.string().optional(),
  })).optional(),
  triples: z.array(z.object({
    id: z.string().optional(), // ignored: the server assigns triple IDs
    statementId: z.string().optional(),
    subject: z.string(),
    predicate: z.string(),
    object: z.string(),
    relationType: z.string().optional(),
    confidence: z.number().optional(),
  })).optional(),
});

// GET - Load pipeline data for a project
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;

    // Verify project exists
    const project = await prisma.project.findUnique({
      where: { id },
    });

    if (!project) {
      return NextResponse.json(
        { error: 'Project not found' },
        { status: 404 }
      );
    }

    // Load all pipeline data
    const [topics, questions, statements, dbTriples] = await Promise.all([
      prisma.topic.findMany({
        where: { projectId: id },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.question.findMany({
        where: { projectId: id },
        orderBy: { createdAt: 'asc' },
        include: { topic: true },
      }),
      prisma.statement.findMany({
        where: { projectId: id },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.triple.findMany({
        where: { projectId: id },
        orderBy: { createdAt: 'asc' },
        include: { source: true, target: true },
      }),
    ]);

    // Transform to frontend format
    const transformedTriples = dbTriples.map((t) => ({
      id: t.id,
      statementId: t.statementId,
      subject: t.source.name,
      predicate: t.relationType,
      object: t.target.name,
      relationType: t.relationType,
      confidence: t.confidence,
    }));

    const transformedQuestions = questions.map((q) => ({
      id: q.id,
      topicId: q.topicId,
      text: q.text,
      questionType: q.type,
    }));

    return NextResponse.json({
      project,
      pipeline: {
        topics: topics.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
        })),
        questions: transformedQuestions,
        statements: statements.map((s) => ({
          id: s.id,
          questionId: s.questionId,
          text: s.text,
          confidence: s.confidence,
          source: s.mechanism, // Map mechanism to source
        })),
        triples: transformedTriples,
      },
    });
  } catch (error) {
    console.error('Failed to load pipeline:', error);
    return NextResponse.json(
      { error: 'Failed to load pipeline data' },
      { status: 500 }
    );
  }
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type PipelineData = z.infer<typeof pipelineSchema>;

// Interactive transactions default to a 5 s timeout; a large pipeline needs more
const TRANSACTION_OPTIONS = { timeout: 60_000, maxWait: 10_000 };

// Helper to get or create a concept. Concepts are a vocabulary shared by all
// projects; triples, which link them, belong to one project.
async function getOrCreateConcept(tx: Tx, name: string) {
  const normalizedName = name.toLowerCase().trim();

  let concept = await tx.concept.findFirst({
    where: { normalizedName },
  });

  if (!concept) {
    concept = await tx.concept.create({
      data: {
        name,
        normalizedName,
      },
    });
  }

  return concept;
}

/**
 * Insert pipeline data into a project.
 *
 * Row IDs are generated here, never taken from the client: primary keys are
 * global, so reusing client IDs made a pipeline impossible to save into a
 * second project. Client IDs are only used to wire parents to children.
 * An ID that already names a row of this project (append mode) reuses it.
 */
async function insertPipeline(
  tx: Tx,
  projectId: string,
  data: PipelineData,
  existing: { topicIds: Set<string>; questionIds: Set<string>; statementIds: Set<string> }
) {
  const topicIds = new Map<string, string>();
  const questionIds = new Map<string, string>();
  const statementIds = new Map<string, string>();
  for (const topicId of existing.topicIds) topicIds.set(topicId, topicId);
  for (const questionId of existing.questionIds) questionIds.set(questionId, questionId);
  for (const statementId of existing.statementIds) statementIds.set(statementId, statementId);

  // Topics
  const newTopics = (data.topics ?? []).filter((t) => !topicIds.has(t.id));
  const topicRows = newTopics.map((t) => {
    const rowId = randomUUID();
    topicIds.set(t.id, rowId);
    return { id: rowId, projectId, name: t.name, description: t.description };
  });
  if (topicRows.length > 0) {
    await tx.topic.createMany({ data: topicRows });
  }

  // Questions: an unknown topic falls back to the first topic of the project
  const fallbackTopicId = topicIds.values().next().value ?? null;
  const questionRows = [];
  for (const q of data.questions ?? []) {
    if (questionIds.has(q.id)) continue;
    const topicId = (q.topicId && topicIds.get(q.topicId)) || fallbackTopicId;
    if (!topicId) continue;
    const rowId = randomUUID();
    questionIds.set(q.id, rowId);
    questionRows.push({
      id: rowId,
      projectId,
      topicId,
      text: q.text,
      type: q.questionType || 'general',
      variables: '[]', // Default empty variables
    });
  }
  if (questionRows.length > 0) {
    await tx.question.createMany({ data: questionRows });
  }

  // Statements: the question link is optional, an unknown question becomes null
  const statementRows = (data.statements ?? [])
    .filter((s) => !statementIds.has(s.id))
    .map((s) => {
      const rowId = randomUUID();
      statementIds.set(s.id, rowId);
      return {
        id: rowId,
        projectId,
        questionId: (s.questionId && questionIds.get(s.questionId)) || null,
        text: s.text,
        confidence: s.confidence ?? 1.0,
        mechanism: s.source, // Map source to mechanism
      };
    });
  if (statementRows.length > 0) {
    await tx.statement.createMany({ data: statementRows });
  }

  // Triples: deduplicated within this project only
  const seen = new Set<string>();
  for (const t of data.triples ?? []) {
    const relationType = t.relationType || t.predicate;
    const sourceConcept = await getOrCreateConcept(tx, t.subject);
    const targetConcept = await getOrCreateConcept(tx, t.object);

    const key = `${sourceConcept.id}|${targetConcept.id}|${relationType}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const existingTriple = await tx.triple.findFirst({
      where: {
        projectId,
        sourceId: sourceConcept.id,
        targetId: targetConcept.id,
        relationType,
      },
    });
    if (existingTriple) continue;

    await tx.triple.create({
      data: {
        projectId,
        sourceId: sourceConcept.id,
        targetId: targetConcept.id,
        relationType,
        confidence: t.confidence ?? 1.0,
        statementId: (t.statementId && statementIds.get(t.statementId)) || null,
      },
    });
  }

  // Update project timestamp
  await tx.project.update({
    where: { id: projectId },
    data: { updatedAt: new Date() },
  });
}

// PUT - Save pipeline data to a project (replaces existing data)
export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const pipelineData = pipelineSchema.parse(body);

    // Verify project exists
    const project = await prisma.project.findUnique({
      where: { id },
    });

    if (!project) {
      return NextResponse.json(
        { error: 'Project not found' },
        { status: 404 }
      );
    }

    // Use a transaction to replace all pipeline data
    await prisma.$transaction(async (tx) => {
      // Delete existing data in reverse order (due to foreign keys)
      await tx.triple.deleteMany({ where: { projectId: id } });
      await tx.statement.deleteMany({ where: { projectId: id } });
      await tx.question.deleteMany({ where: { projectId: id } });
      await tx.topic.deleteMany({ where: { projectId: id } });

      await insertPipeline(tx, id, pipelineData, {
        topicIds: new Set(),
        questionIds: new Set(),
        statementIds: new Set(),
      });
    }, TRANSACTION_OPTIONS);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Failed to save pipeline:', error);

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid pipeline data', details: error.issues },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: 'Failed to save pipeline data' },
      { status: 500 }
    );
  }
}

// POST - Append pipeline data to a project (adds to existing data)
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const pipelineData = pipelineSchema.parse(body);

    // Verify project exists
    const project = await prisma.project.findUnique({
      where: { id },
    });

    if (!project) {
      return NextResponse.json(
        { error: 'Project not found' },
        { status: 404 }
      );
    }

    // Use a transaction to add new pipeline data
    await prisma.$transaction(async (tx) => {
      const [topics, questions, statements] = await Promise.all([
        tx.topic.findMany({ where: { projectId: id }, select: { id: true } }),
        tx.question.findMany({ where: { projectId: id }, select: { id: true } }),
        tx.statement.findMany({ where: { projectId: id }, select: { id: true } }),
      ]);

      await insertPipeline(tx, id, pipelineData, {
        topicIds: new Set(topics.map((t) => t.id)),
        questionIds: new Set(questions.map((q) => q.id)),
        statementIds: new Set(statements.map((s) => s.id)),
      });
    }, TRANSACTION_OPTIONS);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Failed to append pipeline data:', error);

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid pipeline data', details: error.issues },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: 'Failed to append pipeline data' },
      { status: 500 }
    );
  }
}
