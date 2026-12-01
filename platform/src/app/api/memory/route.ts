import { prisma } from '@/lib/db';
import { handleError, ok, requireUser, fail, readJson } from '@/lib/api';
import { z } from 'zod';
import { MAX_MEMORIES_PER_USER, MAX_MEMORY_CHARS } from '@/lib/context';

const createSchema = z.object({
  content: z.string().trim().min(1).max(MAX_MEMORY_CHARS),
});

export async function GET() {
  try {
    const actor = await requireUser();
    const memories = await prisma.userMemory.findMany({
      where: { userId: actor.id },
      orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }],
    });
    return ok({ memories });
  } catch (err) { return handleError(err); }
}

export async function POST(req: Request) {
  try {
    const actor = await requireUser();
    const body = await readJson(req, createSchema);
    const count = await prisma.userMemory.count({ where: { userId: actor.id } });
    if (count >= MAX_MEMORIES_PER_USER) return fail(429, `Memory limit reached (${MAX_MEMORIES_PER_USER}). Remove an old memory first.`);
    const memory = await prisma.userMemory.create({
      data: { userId: actor.id, content: body.content },
    });
    return ok({ memory });
  } catch (err) { return handleError(err); }
}
