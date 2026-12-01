import { cookies } from 'next/headers';
import { prisma } from '@/lib/db';
import { handleError, ok, requireUser, fail } from '@/lib/api';
import { refreshCookieName } from '@/lib/auth';
import { sha256 } from '@/lib/crypto';

/**
 * Active-session management for the Settings page.
 * The "current" session is identified by hashing the caller's own refresh
 * cookie, so "sign out other devices" can never lock the caller out.
 */

async function currentSessionHash(): Promise<string | null> {
  const store = await cookies();
  const refresh = store.get(refreshCookieName())?.value;
  return refresh ? sha256(refresh) : null;
}

export async function GET() {
  try {
    const actor = await requireUser();
    const currentHash = await currentSessionHash();
    const sessions = await prisma.session.findMany({
      where: { userId: actor.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true, tokenHash: true, createdAt: true, expiresAt: true },
    });
    return ok({
      sessions: sessions.map((s) => ({
        id: s.id,
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
        current: currentHash !== null && s.tokenHash === currentHash,
      })),
    });
  } catch (err) { return handleError(err); }
}

/** Revoke every other session (this device stays signed in). */
export async function DELETE() {
  try {
    const actor = await requireUser();
    const currentHash = await currentSessionHash();
    if (!currentHash) return fail(400, 'No active refresh session on this device — sign in again first.');
    const res = await prisma.session.deleteMany({
      where: { userId: actor.id, NOT: { tokenHash: currentHash } },
    });
    return ok({ revoked: res.count });
  } catch (err) { return handleError(err); }
}
