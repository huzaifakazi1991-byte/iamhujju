import { prisma } from '@/lib/db';
import { hashPassword, verifyPassword, revokeAllSessions } from '@/lib/auth';
import { getActor } from '@/lib/session';
import { passwordSchema } from '@/lib/validation';
import { handleError, ok, fail, readJson } from '@/lib/api';
import { checkIpLimit } from '@/lib/rate-limit';
import { z } from 'zod';

const bodySchema = z.object({
  // Required only when the account already has a password; Google-only users
  // may set their first password (they are already authenticated + verified).
  currentPassword: z.string().optional(),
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
    if (!user) return fail(401, 'Account not found.');
    if (user.passwordHash) {
      if (!currentPassword || !(await verifyPassword(currentPassword, user.passwordHash))) {
        return fail(401, 'Current password is incorrect.');
      }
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
