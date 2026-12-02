import { prisma } from '@/lib/db';
import { fail, ok } from '@/lib/api';

export const dynamic = 'force-dynamic';

// Phase 0.4: Render Free restarts this process on every deploy, crash and
// wake-from-sleep, and Render's configured health check hits this route on
// every boot — so this is the reliable boot-recovery trigger (an in-process
// timer cannot survive sleeps). Runs at most once per process; always
// fire-and-forget so health checks stay fast and never fail because of it.
let bootRecoveryStarted = false;

function runBootRecovery(): void {
  if (bootRecoveryStarted) return;
  bootRecoveryStarted = true;
  void (async () => {
    try {
      const { reconcileRenderJobs } = await import('@/lib/gateway/render-recovery');
      const result = await reconcileRenderJobs();
      console.log('[recovery] boot reconciliation complete', JSON.stringify(result));
    } catch (err) {
      console.error('[recovery] boot reconciliation failed (next trigger: health check boot or POST /api/internal/reconcile)', err);
      bootRecoveryStarted = false;
    }
  })();
}

export async function GET() {
  runBootRecovery();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return ok({ status: 'ok', db: 'up', time: new Date().toISOString() });
  } catch (err) {
    console.error('[health]', err);
    return fail(503, 'Database unavailable');
  }
}
