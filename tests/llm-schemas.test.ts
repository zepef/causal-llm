// Model output is untrusted: malformed items are dropped, not fatal
import { describe, expect, it } from 'vitest';
import {
  batchTripleExtractionSchema,
  questionGenerationSchema,
  tripleExtractionSchema,
} from '@/lib/llm/schemas';
import { parseJsonResponse } from '@/lib/llm/anthropic';

describe('model output schemas', () => {
  it('normalise valid triples and drop malformed ones', () => {
    const triples = tripleExtractionSchema.parse({
      triples: [
        { source: 'Rain', relation: 'Correlates With', target: 'Floods', confidence: 1.7 },
        { source: 'A', relation: 'teleports', target: 'B', confidence: 0.5 },
        { source: '', relation: 'causes', target: 'B' },
        'junk',
        { source: 'X', relation: 'causes', target: 'Y', confidence: 'high' },
      ],
    });
    expect(triples.triples).toEqual([
      { source: 'Rain', relation: 'correlates_with', target: 'Floods', confidence: 1 },
      { source: 'X', relation: 'causes', target: 'Y', confidence: 0.5 },
    ]);
    expect(() => tripleExtractionSchema.parse({ result: [] })).toThrow();
  });

  it('drop negative statement indexes and invalid question fields', () => {
    const batch = batchTripleExtractionSchema.parse({
      results: [{ statementIndex: -1, triples: [] }, { statementIndex: 0, triples: [] }],
    });
    expect(batch.results).toHaveLength(1);
    const q = questionGenerationSchema.parse({ questions: [{ text: 'Why?', type: 'weird', variables: ['a', 3, ''] }] });
    expect(q.questions[0]).toEqual({ text: 'Why?', type: 'cause', variables: ['a'] });
  });
});

describe('parseJsonResponse', () => {
  it('finds the JSON around prose or in a fence, and rejects non-JSON', () => {
    expect(parseJsonResponse('Sure! {"a": 1} Hope this helps.')).toEqual({ a: 1 });
    expect(parseJsonResponse('```json\n{"b": 2}\n```')).toEqual({ b: 2 });
    expect(() => parseJsonResponse('no json here')).toThrow(/not valid JSON/);
  });
});
