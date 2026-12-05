// DEMOCRITUS - Pipeline Data API
// Save and load pipeline data (topics, questions, statements, triples) for a project.
// Wire format: lib/pipeline/contract.ts. Persistence: lib/db/pipeline-repository.ts.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db/prisma';
import { loadPipeline, writePipeline, type WriteMode } from '@/lib/db/pipeline-repository';
import { pipelinePayloadSchema } from '@/lib/pipeline/contract';

interface RouteParams {
  params: Promise<{ id: string }>;
}

async function findProject(id: string) {
  return prisma.project.findUnique({ where: { id } });
}

function notFound() {
  return NextResponse.json({ error: 'Project not found' }, { status: 404 });
}

// GET - Load pipeline data for a project
export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const project = await findProject(id);
    if (!project) return notFound();

    const pipeline = await loadPipeline(prisma, id);
    return NextResponse.json({ project, pipeline });
  } catch (error) {
    console.error('Failed to load pipeline:', error);
    return NextResponse.json({ error: 'Failed to load pipeline data' }, { status: 500 });
  }
}

async function write(request: NextRequest, { params }: RouteParams, mode: WriteMode) {
  try {
    const { id } = await params;
    const data = pipelinePayloadSchema.parse(await request.json());

    const project = await findProject(id);
    if (!project) return notFound();

    const result = await writePipeline(prisma, id, data, mode);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid pipeline data', details: error.issues },
        { status: 400 }
      );
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: 'Request body is not valid JSON' }, { status: 400 });
    }
    console.error(`Failed to ${mode} pipeline data:`, error);
    return NextResponse.json(
      { error: mode === 'replace' ? 'Failed to save pipeline data' : 'Failed to append pipeline data' },
      { status: 500 }
    );
  }
}

// PUT - Save pipeline data to a project (replaces existing data)
export function PUT(request: NextRequest, context: RouteParams) {
  return write(request, context, 'replace');
}

// POST - Append pipeline data to a project (adds to existing data)
export function POST(request: NextRequest, context: RouteParams) {
  return write(request, context, 'append');
}
