// Exported pipelines import back without losing provenance
import { describe, expect, it } from 'vitest';
import { parseImportedJson } from '@/lib/export';

const exported = {
  version: '1.0',
  topics: [{ id: 't1', name: 'Climate', depth: 0, children: [], expanded: false }],
  questions: [
    { id: 'q1', text: 'Why?', type: 'cause', variables: [], topicId: 't1' },
    { id: 'q2', text: 'Written by hand', type: 'effect', variables: [] },
  ],
  statements: [{ id: 's1', text: 'CO2 causes warming', confidence: 0.9, questionId: 'q1', triples: [] }],
  triples: [{ source: 'CO2', relation: 'causes', target: 'warming', confidence: 0.8, statementId: 's1' }],
};

describe('pipeline import', () => {
  it('keeps triple provenance and questions without a topic', () => {
    const data = parseImportedJson(JSON.stringify(exported));
    expect(data.triples[0].statementId).toBe('s1');
    expect(data.questions.map((q) => q.topicId)).toEqual(['t1', undefined]);
  });

  it('rejects malformed files with a message instead of returning partial data', () => {
    expect(() => parseImportedJson('{not json')).toThrow(/Invalid JSON/);
    expect(() => parseImportedJson(JSON.stringify({ topics: [] }))).toThrow();
  });
});
