import { prisma } from '@/lib/db';
import { handleError, ok, requireUser, fail, readJson } from '@/lib/api';
import { z } from 'zod';
import { MAX_MEMORY_CHARS } from '@/lib/context';

const patchSchema = z.object({
  content: z.string().trim().min(1).max(MAX_MEMORY_CHARS).optional(),
  pinned: z.boolean().optional(),
});

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser();
    const { id } = await ctx.params;
    const memory = await prisma.userMemory.findFirst({ where: { id, userId: actor.id } });
    if (!memory) return fail(404, 'Memory not found.');
    const body = await readJson(req, patchSchema);
    const updated = await prisma.userMemory.update({
      where: { id },
      data: {
        ...(body.content !== undefined ? { content: body.content } : {}),
        ...(body.pinned !== undefined ? { pinned: body.pinned } : {}),
      },
    });
    return ok({ memory: updated });
  } catch (err) { return handleError(err); }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser();
    const { id } = await ctx.params;
    const memory = await prisma.userMemory.findFirst({ where: { id, userId: actor.id } });
    if (!memory) return fail(404, 'Memory not found.');
    await prisma.userMemory.delete({ where: { id } });
    return ok({ deleted: true });
  } catch (err) { return handleError(err); }
}
