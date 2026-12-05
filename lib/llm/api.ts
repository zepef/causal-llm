// DEMOCRITUS - Typed calls to the LLM routes, shared by the pages and the
// pipeline runner. Each maps the route's JSON onto the domain types.

import type { CausalQuestion, CausalStatement, RelationType, TopicNode } from '@/types/graph';
import { postLlm, type PostOptions } from './client';

export interface Subtopic {
  id: string;
  name: string;
  description: string;
  causalRelevance: string;
}

export async function expandTopic(
  topic: { name: string; depth: number },
  maxDepth: number,
  options?: PostOptions
): Promise<Subtopic[]> {
  const data = await postLlm<{ subtopics?: Subtopic[] }>(
    '/api/llm/topics',
    { topic: topic.name, depth: topic.depth, maxDepth },
    options
  );
  return data.subtopics ?? [];
}

export function toTopicNodes(subtopics: Subtopic[], parent: Pick<TopicNode, 'id' | 'depth'>): TopicNode[] {
  return subtopics.map((st) => ({
    id: st.id,
    name: st.name,
    description: st.description,
    causalRelevance: st.causalRelevance,
    depth: parent.depth + 1,
    parentId: parent.id,
    children: [],
    expanded: false,
    questionCount: 0,
  }));
}

export async function generateQuestions(
  topic: Pick<TopicNode, 'id' | 'name'>,
  existingQuestions: string[],
  options?: PostOptions
): Promise<CausalQuestion[]> {
  const data = await postLlm<{ questions?: Array<Omit<CausalQuestion, 'topicId'>> }>(
    '/api/llm/questions',
    // The route takes the 100 most recent: enough to avoid repeats
    { topic: topic.name, topicId: topic.id, existingQuestions: existingQuestions.slice(-100) },
    options
  );
  return (data.questions ?? []).map((q) => ({
    id: q.id,
    text: q.text,
    type: q.type,
    variables: q.variables,
    topicId: topic.id,
  }));
}

export async function generateStatements(
  question: Pick<CausalQuestion, 'id' | 'text'>,
  options?: PostOptions
): Promise<CausalStatement[]> {
  const data = await postLlm<{ statements?: Array<Omit<CausalStatement, 'questionId' | 'triples'>> }>(
    '/api/llm/statements',
    { question: question.text, questionId: question.id },
    options
  );
  return (data.statements ?? []).map((s) => ({
    id: s.id,
    text: s.text,
    cause: s.cause,
    effect: s.effect,
    mechanism: s.mechanism,
    confidence: s.confidence,
    questionId: question.id,
    triples: [],
  }));
}

export interface ExtractedTriple {
  id: string;
  source: string;
  relation: RelationType;
  target: string;
  confidence: number;
  statementId: string;
  statementText: string;
}

export interface ExtractedConcept {
  name: string;
  normalized: string;
}

export async function extractTriples(
  statement: { id: string; text: string },
  options?: PostOptions
): Promise<{ triples: ExtractedTriple[]; concepts: ExtractedConcept[] }> {
  const data = await postLlm<{
    triples?: Array<{ id: string; source: string; relation: RelationType; target: string; confidence: number }>;
    concepts?: ExtractedConcept[];
  }>('/api/llm/triples', { statement: statement.text, statementId: statement.id }, options);
  return {
    triples: (data.triples ?? []).map((t) => ({
      id: t.id,
      source: t.source,
      relation: t.relation,
      target: t.target,
      confidence: t.confidence,
      statementId: statement.id,
      statementText: statement.text,
    })),
    concepts: data.concepts ?? [],
  };
}
