// DEMOCRITUS - Validation of model output
// The model's JSON is untrusted: each list item is checked on its own, items
// that do not fit are dropped, and strings are trimmed and capped so the UI and
// the database only ever see well-formed values.

import { z } from 'zod';
import type { RelationType } from '@/types/graph';
import { ALL_RELATIONS } from '@/lib/graph/relations';
import type { TopicExpansionResponse } from './prompts/topic-expansion';
import type { QuestionGenerationResponse } from './prompts/question-generation';
import type { StatementGenerationResponse } from './prompts/statement-generation';
import type {
  TripleExtractionResponse,
  BatchTripleExtractionResponse,
} from './prompts/triple-extraction';

// z.enum needs a non-empty tuple; the list itself comes from lib/graph/relations
const RELATION_TYPES = ALL_RELATIONS as [RelationType, ...RelationType[]];

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z.unknown().transform((v) => (typeof v === 'string' ? v.trim().slice(0, max) : ''));
const confidence = z.unknown().transform((v) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5;
});

/** A list whose invalid items are dropped instead of failing the whole answer. */
function lenientList<T extends z.ZodType>(item: T, max: number) {
  return z.array(z.unknown()).transform((items) =>
    items
      .slice(0, max)
      .flatMap((raw) => {
        const parsed = item.safeParse(raw);
        return parsed.success ? [parsed.data as z.output<T>] : [];
      })
  );
}

const relation = z
  .string()
  .trim()
  .toLowerCase()
  .transform((r) => r.replace(/[\s-]+/g, '_'))
  .pipe(z.enum(RELATION_TYPES));

const tripleItem = z.object({
  source: text(200),
  relation,
  target: text(200),
  confidence,
});

export const topicExpansionSchema: z.ZodType<TopicExpansionResponse> = z.object({
  subtopics: lenientList(
    z.object({
      name: text(200),
      description: optionalText(2000),
      causalRelevance: optionalText(2000),
    }),
    20
  ),
});

export const questionGenerationSchema: z.ZodType<QuestionGenerationResponse> = z.object({
  questions: lenientList(
    z.object({
      text: text(1000),
      type: z.enum(['cause', 'effect', 'mechanism', 'condition']).catch('cause'),
      variables: z.array(z.unknown()).catch([]).transform((vs) =>
        vs.filter((v): v is string => typeof v === 'string' && v.trim() !== '')
          .map((v) => v.trim().slice(0, 200))
          .slice(0, 20)
      ),
    }),
    30
  ),
});

export const statementGenerationSchema: z.ZodType<StatementGenerationResponse> = z.object({
  statements: lenientList(
    z.object({
      text: text(2000),
      cause: optionalText(500),
      effect: optionalText(500),
      mechanism: optionalText(2000),
      confidence,
    }),
    30
  ),
});

export const tripleExtractionSchema: z.ZodType<TripleExtractionResponse> = z.object({
  triples: lenientList(tripleItem, 50),
});

export const batchTripleExtractionSchema: z.ZodType<BatchTripleExtractionResponse> = z.object({
  results: lenientList(
    z.object({
      statementIndex: z.number().int().min(0),
      triples: lenientList(tripleItem, 50),
    }),
    200
  ),
});
