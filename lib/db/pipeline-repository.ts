// DEMOCRITUS - Pipeline persistence
// Saves and loads a project's topics, questions, statements and triples.
//
// - Every row is scoped to its project: concepts and triples are unique per
//   project, and frontend IDs are stored as `clientId` (unique per project),
//   so identical data can live in several projects.
// - Writes are batched (a fixed number of queries whatever the payload size)
//   inside one transaction, so large pipelines do not hit the transaction timeout.
// - References that cannot be resolved (unknown topic, question or statement)
//   are stored as NULL instead of failing the whole save.

import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { normalizeConceptName } from '@/lib/graph/CausalGraph';
import type { PipelinePayload } from '@/lib/pipeline/contract';

type Tx = Prisma.TransactionClient;

export type WriteMode = 'replace' | 'append';

export interface WriteResult {
  topics: number;
  questions: number;
  statements: number;
  concepts: number;
  triples: number;
  /** Triples not inserted because the same edge already exists in the project. */
  duplicateTriples: number;
}

const TRANSACTION_TIMEOUT_MS = 60_000;

/** Keep the first item for each id. */
function uniqueById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

/**
 * Order topics so that every parent precedes its children (the self-referencing
 * foreign key is checked as rows are inserted). A parentId that is unknown or
 * would create a cycle is dropped.
 */
function orderTopics(
  topics: PipelinePayload['topics'],
  knownParents: Set<string>
): PipelinePayload['topics'] {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const ordered: PipelinePayload['topics'] = [];
  const state = new Map<string, 'visiting' | 'done'>();

  const visit = (topic: PipelinePayload['topics'][number]) => {
    if (state.get(topic.id) === 'done') return;
    state.set(topic.id, 'visiting');
    let parentId = topic.parentId ?? null;
    if (parentId !== null) {
      const parent = byId.get(parentId);
      if (parent && state.get(parentId) !== 'visiting') {
        visit(parent);
      } else if (!parent && !knownParents.has(parentId)) {
        parentId = null; // unknown parent
      } else if (parent) {
        parentId = null; // cycle
      }
    }
    state.set(topic.id, 'done');
    ordered.push({ ...topic, parentId });
  };

  for (const topic of topics) visit(topic);
  return ordered;
}

async function clientIdMap(
  rows: Promise<Array<{ id: string; clientId: string }>>
): Promise<Map<string, string>> {
  return new Map((await rows).map((r) => [r.clientId, r.id]));
}

async function writeInTransaction(
  tx: Tx,
  projectId: string,
  data: PipelinePayload,
  mode: WriteMode
): Promise<WriteResult> {
  const where = { projectId };

  if (mode === 'replace') {
    // Children before parents; concepts cascade to the project's triples and embeddings.
    await tx.triple.deleteMany({ where });
    await tx.concept.deleteMany({ where });
    await tx.statement.deleteMany({ where });
    await tx.question.deleteMany({ where });
    await tx.topic.deleteMany({ where });
  }

  const select = { id: true, clientId: true } as const;
  const [topicIds, questionIds, statementIds] = await Promise.all([
    clientIdMap(tx.topic.findMany({ where, select })),
    clientIdMap(tx.question.findMany({ where, select })),
    clientIdMap(tx.statement.findMany({ where, select })),
  ]);

  // ---- Topics ----
  const newTopics = orderTopics(
    uniqueById(data.topics).filter((t) => !topicIds.has(t.id)),
    new Set(topicIds.keys())
  );
  for (const t of newTopics) topicIds.set(t.id, randomUUID());
  if (newTopics.length > 0) {
    await tx.topic.createMany({
      data: newTopics.map((t) => ({
        id: topicIds.get(t.id)!,
        clientId: t.id,
        projectId,
        name: t.name,
        description: t.description ?? null,
        causalRelevance: t.causalRelevance ?? null,
        depth: t.depth ?? 0,
        parentId: t.parentId ? topicIds.get(t.parentId) ?? null : null,
      })),
    });
  }

  // ---- Questions ----
  const newQuestions = uniqueById(data.questions).filter((q) => !questionIds.has(q.id));
  for (const q of newQuestions) questionIds.set(q.id, randomUUID());
  if (newQuestions.length > 0) {
    await tx.question.createMany({
      data: newQuestions.map((q) => ({
        id: questionIds.get(q.id)!,
        clientId: q.id,
        projectId,
        text: q.text,
        type: q.type ?? 'cause',
        variables: JSON.stringify(q.variables ?? []),
        topicId: q.topicId ? topicIds.get(q.topicId) ?? null : null,
      })),
    });
  }

  // ---- Statements ----
  const newStatements = uniqueById(data.statements).filter((s) => !statementIds.has(s.id));
  for (const s of newStatements) statementIds.set(s.id, randomUUID());
  if (newStatements.length > 0) {
    await tx.statement.createMany({
      data: newStatements.map((s) => ({
        id: statementIds.get(s.id)!,
        clientId: s.id,
        projectId,
        text: s.text,
        cause: s.cause ?? null,
        effect: s.effect ?? null,
        mechanism: s.mechanism ?? null,
        confidence: s.confidence ?? 1,
        questionId: s.questionId ? questionIds.get(s.questionId) ?? null : null,
      })),
    });
  }

  // ---- Concepts ----
  const conceptIds = new Map(
    (await tx.concept.findMany({ where, select: { id: true, normalizedName: true } })).map(
      (c) => [c.normalizedName, c.id]
    )
  );
  const newConcepts: Prisma.ConceptCreateManyInput[] = [];
  for (const t of data.triples) {
    for (const name of [t.source, t.target]) {
      const normalizedName = normalizeConceptName(name);
      if (!conceptIds.has(normalizedName)) {
        const id = randomUUID();
        conceptIds.set(normalizedName, id);
        newConcepts.push({ id, projectId, name: name.trim(), normalizedName });
      }
    }
  }
  if (newConcepts.length > 0) {
    await tx.concept.createMany({ data: newConcepts });
  }

  // ---- Triples ----
  const edgeKey = (sourceId: string, targetId: string, relation: string) =>
    `${sourceId}\u0000${targetId}\u0000${relation}`;
  const existingEdges = new Set(
    (
      await tx.triple.findMany({
        where,
        select: { sourceId: true, targetId: true, relationType: true },
      })
    ).map((e) => edgeKey(e.sourceId, e.targetId, e.relationType))
  );
  const newTriples: Prisma.TripleCreateManyInput[] = [];
  let duplicateTriples = 0;
  for (const t of data.triples) {
    const sourceId = conceptIds.get(normalizeConceptName(t.source))!;
    const targetId = conceptIds.get(normalizeConceptName(t.target))!;
    const key = edgeKey(sourceId, targetId, t.relation);
    if (existingEdges.has(key)) {
      duplicateTriples++;
      continue;
    }
    existingEdges.add(key);
    newTriples.push({
      projectId,
      sourceId,
      targetId,
      relationType: t.relation,
      confidence: t.confidence ?? 1,
      statementId: t.statementId ? statementIds.get(t.statementId) ?? null : null,
    });
  }
  if (newTriples.length > 0) {
    await tx.triple.createMany({ data: newTriples });
  }

  await tx.project.update({ where: { id: projectId }, data: { updatedAt: new Date() } });

  return {
    topics: newTopics.length,
    questions: newQuestions.length,
    statements: newStatements.length,
    concepts: newConcepts.length,
    triples: newTriples.length,
    duplicateTriples,
  };
}

/** Save pipeline data. `replace` overwrites the project's data, `append` adds to it. */
export function writePipeline(
  db: PrismaClient,
  projectId: string,
  data: PipelinePayload,
  mode: WriteMode
): Promise<WriteResult> {
  return db.$transaction((tx) => writeInTransaction(tx, projectId, data, mode), {
    timeout: TRANSACTION_TIMEOUT_MS,
  });
}

function parseVariables(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** Load a project's pipeline data in wire format (frontend IDs). */
export async function loadPipeline(db: PrismaClient, projectId: string): Promise<PipelinePayload> {
  const where = { projectId };
  const orderBy = { createdAt: 'asc' } as const;
  const [topics, questions, statements, triples] = await Promise.all([
    db.topic.findMany({ where, orderBy }),
    db.question.findMany({ where, orderBy }),
    db.statement.findMany({ where, orderBy }),
    db.triple.findMany({
      where,
      orderBy,
      include: { source: { select: { name: true } }, target: { select: { name: true } } },
    }),
  ]);

  const topicClient = new Map(topics.map((t) => [t.id, t.clientId]));
  const questionClient = new Map(questions.map((q) => [q.id, q.clientId]));
  const statementClient = new Map(statements.map((s) => [s.id, s.clientId]));
  const lookup = (map: Map<string, string>, id: string | null) =>
    id === null ? null : map.get(id) ?? null;

  return {
    topics: topics.map((t) => ({
      id: t.clientId,
      name: t.name,
      description: t.description,
      causalRelevance: t.causalRelevance,
      depth: t.depth,
      parentId: lookup(topicClient, t.parentId),
    })),
    questions: questions.map((q) => ({
      id: q.clientId,
      text: q.text,
      type: q.type,
      variables: parseVariables(q.variables),
      topicId: lookup(topicClient, q.topicId),
    })),
    statements: statements.map((s) => ({
      id: s.clientId,
      text: s.text,
      cause: s.cause,
      effect: s.effect,
      mechanism: s.mechanism,
      confidence: s.confidence,
      questionId: lookup(questionClient, s.questionId),
    })),
    triples: triples.map((t) => ({
      source: t.source.name,
      relation: t.relationType,
      target: t.target.name,
      confidence: t.confidence,
      statementId: lookup(statementClient, t.statementId),
    })),
  };
}
