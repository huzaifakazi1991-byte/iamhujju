import { prisma } from '@/lib/db';
import { hashPassword, verifyPassword, revokeAllSessions } from '@/lib/auth';
import { getActor } from '@/lib/session';
import { passwordSchema } from '@/lib/validation';
import { handleError, ok, fail, readJson } from '@/lib/api';
import { checkIpLimit } from '@/lib/rate-limit';
import { z } from 'zod';

const bodySchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.'),
  newPassword: passwordSchema,
});

export async function POST(req: Request) {
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    const ipLimit = await checkIpLimit(`change-password:${ip}`, 10);
    if (!ipLimit.allowed) return fail(429, 'Too many attempts. Please retry shortly.');

    const actor = await getActor();
    if (!actor) return fail(401, 'Sign in first.');

    const { currentPassword, newPassword } = await readJson(req, bodySchema);
    const user = await prisma.user.findUnique({
      where: { id: actor.id },
      select: { id: true, passwordHash: true },
    });
    if (!user?.passwordHash || !(await verifyPassword(currentPassword, user.passwordHash))) {
      return fail(401, 'Current password is incorrect.');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(newPassword) },
    });
    await revokeAllSessions(user.id);
    return ok({ changed: true });
  } catch (err) {
    return handleError(err);
  }
}
