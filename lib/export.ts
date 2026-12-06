// DEMOCRITUS - Export/Import Utilities
// Functions for exporting and importing pipeline data

import { z } from 'zod';
import type { TopicNode, CausalQuestion, CausalStatement, CausalTriple, RelationType } from '@/types/graph';

export interface ExportData {
  version: string;
  exportedAt: string;
  rootTopic?: string;
  topics: TopicNode[];
  questions: CausalQuestion[];
  statements: CausalStatement[];
  triples: CausalTriple[];
}

/**
 * Export pipeline data to JSON format
 */
export function exportToJson(data: ExportData): string {
  return JSON.stringify(data, null, 2);
}

/**
 * Export triples to CSV format
 */
export function exportTriplesToCsv(triples: CausalTriple[]): string {
  const headers = ['source', 'relation', 'target', 'confidence'];
  const rows = triples.map((t) => [
    escapeCSV(t.source),
    escapeCSV(t.relation),
    escapeCSV(t.target),
    t.confidence?.toString() || '',
  ]);

  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

/**
 * Export topics to CSV format
 */
export function exportTopicsToCsv(topics: TopicNode[]): string {
  const headers = ['id', 'name', 'description', 'causalRelevance', 'depth', 'parentId'];
  const rows = topics.map((t) => [
    escapeCSV(t.id),
    escapeCSV(t.name),
    escapeCSV(t.description || ''),
    escapeCSV(t.causalRelevance || ''),
    t.depth.toString(),
    escapeCSV(t.parentId || ''),
  ]);

  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

/**
 * Export questions to CSV format
 */
export function exportQuestionsToCsv(questions: CausalQuestion[]): string {
  const headers = ['id', 'text', 'type', 'topicId', 'variables'];
  const rows = questions.map((q) => [
    escapeCSV(q.id),
    escapeCSV(q.text),
    escapeCSV(q.type),
    escapeCSV(q.topicId || ''),
    escapeCSV(q.variables.join('; ')),
  ]);

  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

/**
 * Export statements to CSV format
 */
export function exportStatementsToCsv(statements: CausalStatement[]): string {
  const headers = ['id', 'text', 'cause', 'effect', 'mechanism', 'confidence', 'questionId'];
  const rows = statements.map((s) => [
    escapeCSV(s.id),
    escapeCSV(s.text),
    escapeCSV(s.cause || ''),
    escapeCSV(s.effect || ''),
    escapeCSV(s.mechanism || ''),
    s.confidence.toString(),
    escapeCSV(s.questionId || ''),
  ]);

  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

// Imported files are untrusted: validate every element so a malformed file is
// rejected before the current pipeline is replaced. Fields the app can derive
// get a default; required content (ids, texts, names) must be present.
const tripleSchema = z.object({
  source: z.string().min(1),
  // Kept as written: earlier versions stored relation types the model invented
  relation: z.string().min(1).transform((r) => r as RelationType),
  target: z.string().min(1),
  confidence: z.number().optional(),
  // Provenance: statement the triple was extracted from
  statementId: z.string().optional(),
});

const importSchema = z.object({
  version: z.string().optional(),
  exportedAt: z.string().optional(),
  rootTopic: z.string().optional(),
  topics: z.array(z.object({
    id: z.string().min(1),
    name: z.string(),
    description: z.string().optional(),
    causalRelevance: z.string().optional(),
    depth: z.number().int().nonnegative().catch(0),
    parentId: z.string().optional(),
    // The tree is rebuilt from parentId; nested children are kept as exported
    children: z.array(z.unknown()).catch([]).transform((c) => c as TopicNode[]),
    expanded: z.boolean().catch(false),
    questionCount: z.number().optional(),
  })),
  questions: z.array(z.object({
    id: z.string().min(1),
    text: z.string(),
    type: z.enum(['cause', 'effect', 'mechanism', 'condition']).catch('cause'),
    variables: z.array(z.string()).catch([]),
    // Absent for questions written by hand, outside the topic tree
    topicId: z.string().optional(),
  })),
  statements: z.array(z.object({
    id: z.string().min(1),
    text: z.string(),
    cause: z.string().optional(),
    effect: z.string().optional(),
    mechanism: z.string().optional(),
    confidence: z.number().min(0).max(1).catch(1),
    questionId: z.string().optional(),
    triples: z.array(tripleSchema).catch([]),
  })),
  triples: z.array(tripleSchema),
});

/**
 * Parse and validate imported JSON data.
 * Throws an Error describing the first problem found.
 */
export function parseImportedJson(jsonString: string): ExportData {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonString);
  } catch {
    throw new Error('Invalid JSON: the file could not be parsed');
  }

  const result = importSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue.path.length > 0 ? ` at ${issue.path.join('.')}` : '';
    throw new Error(`Invalid export format${where}: ${issue.message}`);
  }

  const data = result.data;
  return {
    version: data.version || '1.0',
    exportedAt: data.exportedAt || new Date().toISOString(),
    rootTopic: data.rootTopic,
    topics: data.topics,
    questions: data.questions,
    statements: data.statements,
    triples: data.triples,
  };
}

/**
 * Parse triples from CSV format
 */
export function parseTriplesCsv(csvString: string): CausalTriple[] {
  const lines = csvString.trim().split('\n');
  if (lines.length < 2) return [];

  const headers = lines[0].toLowerCase().split(',').map((h) => h.trim());
  const sourceIdx = headers.indexOf('source');
  const relationIdx = headers.indexOf('relation');
  const targetIdx = headers.indexOf('target');
  const confidenceIdx = headers.indexOf('confidence');

  if (sourceIdx === -1 || relationIdx === -1 || targetIdx === -1) {
    throw new Error('CSV must have source, relation, and target columns');
  }

  return lines.slice(1).map((line) => {
    const values = parseCSVLine(line);
    return {
      source: values[sourceIdx] || '',
      relation: values[relationIdx] as CausalTriple['relation'],
      target: values[targetIdx] || '',
      confidence: confidenceIdx !== -1 ? parseFloat(values[confidenceIdx]) || undefined : undefined,
    };
  });
}

/**
 * Escape a value for CSV
 */
function escapeCSV(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Parse a CSV line handling quoted values
 */
function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }

  result.push(current.trim());
  return result;
}

/**
 * Download content as a file
 */
export function downloadFile(content: string, filename: string, mimeType: string = 'text/plain'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
