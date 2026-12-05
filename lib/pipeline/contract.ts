// DEMOCRITUS - Pipeline persistence contract
// Wire format shared by the /api/projects/[id]/pipeline route and the pipeline store.
// IDs are the frontend store's IDs; the server maps them to its own primary keys,
// so the same payload can be saved into any number of projects.

import { z } from 'zod';
import type {
  CausalQuestion,
  CausalStatement,
  CausalTriple,
  RelationType,
  TopicNode,
} from '@/types/graph';

const MAX_ITEMS = 20_000;
const id = z.string().min(1).max(200);
const text = z.string().max(20_000);
const optionalText = text.nullish();
// Clamped rather than rejected: one odd LLM value must not make the whole save fail.
const confidence = z
  .number()
  .finite()
  .transform((v) => Math.min(1, Math.max(0, v)))
  .nullish();

export const pipelinePayloadSchema = z.object({
  topics: z
    .array(
      z.object({
        id,
        name: text.min(1),
        description: optionalText,
        causalRelevance: optionalText,
        depth: z.number().int().min(0).max(1_000).nullish(),
        parentId: id.nullish(),
      })
    )
    .max(MAX_ITEMS)
    .default([]),
  questions: z
    .array(
      z.object({
        id,
        text: text.min(1),
        type: z.string().max(50).nullish(),
        variables: z.array(z.string().max(1_000)).max(100).nullish(),
        topicId: id.nullish(),
      })
    )
    .max(MAX_ITEMS)
    .default([]),
  statements: z
    .array(
      z.object({
        id,
        text: text.min(1),
        cause: optionalText,
        effect: optionalText,
        mechanism: optionalText,
        confidence,
        questionId: id.nullish(),
      })
    )
    .max(MAX_ITEMS)
    .default([]),
  triples: z
    .array(
      z.object({
        source: text.trim().min(1),
        relation: z.string().trim().min(1).max(50),
        target: text.trim().min(1),
        confidence,
        statementId: id.nullish(),
      })
    )
    .max(MAX_ITEMS)
    .default([]),
});

export type PipelinePayload = z.infer<typeof pipelinePayloadSchema>;
export type PipelinePayloadInput = z.input<typeof pipelinePayloadSchema>;

export interface PipelineData {
  topics: TopicNode[];
  questions: CausalQuestion[];
  statements: CausalStatement[];
  triples: CausalTriple[];
}

const QUESTION_TYPES = ['cause', 'effect', 'mechanism', 'condition'] as const;
type QuestionType = (typeof QUESTION_TYPES)[number];

function orUndefined<T>(value: T | null | undefined): T | undefined {
  return value ?? undefined;
}

/** Store state -> wire payload. Topic children are flattened via parentId. */
export function toPipelinePayload(data: PipelineData): PipelinePayloadInput {
  return {
    topics: data.topics.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      causalRelevance: t.causalRelevance,
      depth: t.depth,
      parentId: t.parentId,
    })),
    questions: data.questions.map((q) => ({
      id: q.id,
      text: q.text,
      type: q.type,
      variables: q.variables,
      topicId: q.topicId,
    })),
    statements: data.statements.map((s) => ({
      id: s.id,
      text: s.text,
      cause: s.cause,
      effect: s.effect,
      mechanism: s.mechanism,
      confidence: s.confidence,
      questionId: s.questionId,
    })),
    triples: data.triples.map((t) => ({
      source: t.source,
      relation: t.relation,
      target: t.target,
      confidence: t.confidence,
      statementId: t.statementId,
    })),
  };
}

/** Wire payload -> store state. Rebuilds topic children and questionCount. */
export function fromPipelinePayload(payload: PipelinePayload): PipelineData {
  const questionCounts = new Map<string, number>();
  for (const q of payload.questions) {
    if (q.topicId) questionCounts.set(q.topicId, (questionCounts.get(q.topicId) ?? 0) + 1);
  }

  const topics: TopicNode[] = payload.topics.map((t) => ({
    id: t.id,
    name: t.name,
    description: orUndefined(t.description),
    causalRelevance: orUndefined(t.causalRelevance),
    depth: t.depth ?? 0,
    parentId: orUndefined(t.parentId),
    children: [],
    expanded: false,
    questionCount: questionCounts.get(t.id) ?? 0,
  }));
  const byId = new Map(topics.map((t) => [t.id, t]));
  for (const t of topics) {
    if (t.parentId) byId.get(t.parentId)?.children.push(t);
  }

  return {
    topics,
    questions: payload.questions.map((q) => ({
      id: q.id,
      text: q.text,
      type: (QUESTION_TYPES as readonly string[]).includes(q.type ?? '')
        ? (q.type as QuestionType)
        : 'cause',
      variables: q.variables ?? [],
      topicId: orUndefined(q.topicId),
    })),
    statements: payload.statements.map((s) => ({
      id: s.id,
      text: s.text,
      cause: orUndefined(s.cause),
      effect: orUndefined(s.effect),
      mechanism: orUndefined(s.mechanism),
      confidence: s.confidence ?? 1,
      questionId: orUndefined(s.questionId),
      triples: [],
    })),
    triples: payload.triples.map((t) => ({
      source: t.source,
      relation: t.relation as RelationType,
      target: t.target,
      confidence: orUndefined(t.confidence),
      statementId: orUndefined(t.statementId),
    })),
  };
}
