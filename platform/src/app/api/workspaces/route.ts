import { prisma } from '@/lib/db';
import { handleError, ok, requireUser, fail, readJson } from '@/lib/api';
import { z } from 'zod';
import { MAX_WORKSPACES_PER_USER, MAX_INSTRUCTION_CHARS } from '@/lib/context';

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  instructions: z.string().max(MAX_INSTRUCTION_CHARS).optional().nullable(),
});

export async function GET() {
  try {
    const actor = await requireUser();
    const workspaces = await prisma.workspace.findMany({
      where: { userId: actor.id },
      orderBy: { updatedAt: 'desc' },
      include: { _count: { select: { conversations: true } } },
    });
    return ok({ workspaces: workspaces.map((w) => ({ id: w.id, name: w.name, instructions: w.instructions, conversations: w._count.conversations, updatedAt: w.updatedAt })) });
  } catch (err) { return handleError(err); }
}

export async function POST(req: Request) {
  try {
    const actor = await requireUser();
    const body = await readJson(req, createSchema);
    const count = await prisma.workspace.count({ where: { userId: actor.id } });
    if (count >= MAX_WORKSPACES_PER_USER) return fail(429, `Workspace limit reached (${MAX_WORKSPACES_PER_USER}). Delete one first.`);
    const workspace = await prisma.workspace.create({
      data: { userId: actor.id, name: body.name, instructions: body.instructions?.trim() || null },
    });
    return ok({ workspace });
  } catch (err) { return handleError(err); }
}
