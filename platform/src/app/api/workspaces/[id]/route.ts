import { prisma } from '@/lib/db';
import { handleError, ok, requireUser, fail, readJson } from '@/lib/api';
import { z } from 'zod';
import { MAX_INSTRUCTION_CHARS } from '@/lib/context';

const patchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  instructions: z.string().max(MAX_INSTRUCTION_CHARS).optional().nullable(),
});

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser();
    const { id } = await ctx.params;
    const existing = await prisma.workspace.findFirst({ where: { id, userId: actor.id } });
    if (!existing) return fail(404, 'Workspace not found.');
    const body = await readJson(req, patchSchema);
    const workspace = await prisma.workspace.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.instructions !== undefined ? { instructions: body.instructions?.trim() || null } : {}),
      },
    });
    return ok({ workspace });
  } catch (err) { return handleError(err); }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser();
    const { id } = await ctx.params;
    const existing = await prisma.workspace.findFirst({ where: { id, userId: actor.id } });
    if (!existing) return fail(404, 'Workspace not found.');
    await prisma.workspace.delete({ where: { id } }); // conversations survive (workspaceId SetNull)
    return ok({ deleted: true });
  } catch (err) { return handleError(err); }
}
