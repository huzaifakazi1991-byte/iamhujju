import { env } from '@/lib/env';
import { fail, ok } from '@/lib/api';
import { reconcileRenderJobs } from '@/lib/gateway/render-recovery';

/**
 * Phase 0.4: authenticated scheduled recovery trigger. Render Free sleeps the
 * process, so in-process timers cannot be relied on; an external scheduler
 * (e.g. GitHub Actions cron, free tier) can call this endpoint to run the
 * same idempotent sweep that runs at boot. Set RECONCILE_SECRET to enable.
 */
export async function POST(req: Request) {
  if (!env.reconcileSecret) return fail(503, 'Scheduled recovery is not configured (RECONCILE_SECRET unset).');
  const provided = req.headers.get('x-reconcile-secret');
  if (!provided || provided !== env.reconcileSecret) return fail(401, 'Invalid reconciliation secret.');
  try {
    const result = await reconcileRenderJobs();
    return ok({ ok: true, ...result });
  } catch (err) {
    return fail(500, `Reconciliation failed: ${(err as Error).message}`);
  }
}
