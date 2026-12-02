import { prisma } from '@/lib/db';
import { settle, releaseRenderReservation } from '@/lib/gateway/run';
import { getJobStatus } from '@/lib/gateway/runpod-serverless';
import { decryptSecret } from '@/lib/crypto';
import { casGuard, parseStorageKey, POLLABLE_RENDER_STATES, type RenderJobStatus } from '@/lib/gateway/render-states';
import { imageContent } from '@/lib/gateway/run-image';

const SUBMIT_GRACE_MS = 120_000;
const POLL_STALE_MS = 30_000;

async function casRenderJob(id: string, to: RenderJobStatus, extra?: { errorReason?: string }): Promise<boolean> {
  const from = casGuard(to);
  if (!from) return false;
  const claim = await prisma.renderJob.updateMany({
    where: { id, status: { in: [...from] } },
    data: { status: to, ...(extra?.errorReason !== undefined ? { errorReason: extra.errorReason } : {}) },
  });
  return claim.count === 1;
}

/** Best-effort message delivery from the durable storage URL. */
async function deliverMessage(job: { id: string; messageId: string; capability: string; resultUrl: string | null }) {
  if (!job.resultUrl) return false;
  const kind = job.capability === 'video' ? 'video' : 'image';
  await prisma.message.update({
    where: { id: job.messageId },
    data: { content: imageContent(job.resultUrl, null, kind) },
  });
  await prisma.renderJob.update({ where: { id: job.id }, data: { messageDelivered: true } });
  return true;
}

/** Idempotent settlement for a completed render observed by the sweeper. */
async function settleCompletedJob(job: {
  id: string; userId: string; modelSlug: string; capability: string; messageId: string; promptTokens: number; reservationAmount: number; resultUrl: string | null;
}): Promise<'settled' | 'already' | 'error'> {
  const model = await prisma.model.findUnique({ where: { slug: job.modelSlug }, select: { id: true } });
  if (!model) return 'error';
  const kind = job.capability === 'video' ? 'video' : 'image';
  const flat = await prisma.model.findUnique({ where: { slug: job.modelSlug }, select: { flatCostTokens: true, capability: true } });
  const fee = flat && (flat.capability === 'image' || flat.capability === 'video')
    ? (flat.flatCostTokens && flat.flatCostTokens > 0 ? flat.flatCostTokens : kind === 'video' ? 8_000 : 1_000)
    : 0;
  try {
    await settle({
      userId: job.userId,
      check: { reserve: BigInt(job.reservationAmount), promptTokens: job.promptTokens, modelSlug: job.modelSlug, plan: { id: '', slug: '', dailyTokens: 0, monthlyTokens: 0, tokensPerMinute: 0, requestsPerMin: 0, allowedModels: [], isFree: false, name: '', dailyVideoRenders: 0, monthlyVideoRenders: 0 } },
      outcome: { status: 'completed', promptTokens: job.promptTokens, completionTokens: fee, outputChars: job.resultUrl?.length ?? 0 },
      usageRecordId: job.id,
      modelId: model.id,
      messageId: job.messageId,
      latencyMs: 0,
      renderJobId: job.id,
      resultUrl: job.resultUrl,
    });
    return 'settled';
  } catch (err) {
    if (err instanceof Error && err.message.includes('not in a settleable state')) return 'already';
    console.error(`[recovery] settle failed for ${job.id}`, err);
    return 'error';
  }
}

/**
 * Phase 0.4 recovery sweep — idempotent, safe to run concurrently with itself
 * and with live renders (every transition is a CAS; every financial write is
 * exactly-once). Never refunds by age alone: stale submissions escalate to
 * needs_review with the reservation HELD.
 */
export async function reconcileRenderJobs(): Promise<{
  escalated: number; settled: number; released: number; delivered: number; late: number; mismatches: number;
}> {
  const now = Date.now();
  let escalated = 0, settledCount = 0, released = 0, delivered = 0, late = 0, mismatches = 0;

  // 1. Stale submissions → needs_review (reservation held, no auto-refund).
  const staleCutoff = new Date(now - SUBMIT_GRACE_MS);
  const stale = await prisma.renderJob.findMany({
    where: { status: { in: ['prepared', 'submitting', 'submission_unknown'] }, updatedAt: { lt: staleCutoff } },
    select: { id: true, status: true },
    take: 100,
  });
  for (const job of stale) {
    if (await casRenderJob(job.id, 'needs_review', { errorReason: `submission_unresolved_past_grace (was ${job.status})` })) escalated++;
  }

  // 2. Pollable jobs with a provider id → drive to a definitive outcome.
  const pollable = await prisma.renderJob.findMany({
    where: { status: { in: [...POLLABLE_RENDER_STATES] }, providerJobId: { not: null }, updatedAt: { lt: new Date(now - POLL_STALE_MS) } },
    take: 50,
    orderBy: { updatedAt: 'asc' },
  });
  for (const job of pollable) {
    if (!job.providerJobId) continue;
    const model = await prisma.model.findUnique({
      where: { slug: job.modelSlug },
      select: { Provider: { select: { baseUrl: true, encryptedKey: true, enabled: true } } },
    });
    if (!model) continue;
    const credential = model.Provider.encryptedKey ? decryptSecret(model.Provider.encryptedKey) : null;
    const status = await getJobStatus(model.Provider.baseUrl, credential, job.providerJobId);

    if (status.state === 'COMPLETED') {
      if (job.status === 'cancel_requested') {
        if (await casRenderJob(job.id, 'completed_late', { errorReason: 'late_completion: provider completed after cancel_requested — policy pending' })) late++;
        continue;
      }
      if (await casRenderJob(job.id, 'completed')) {
        if (status.url) {
          await prisma.renderJob.update({ where: { id: job.id }, data: { resultUrl: status.url, storageKey: parseStorageKey(status.url) } }).catch(() => undefined);
        }
        const fresh = await prisma.renderJob.findUnique({ where: { id: job.id } });
        if (!fresh) continue;
        if (!fresh.resultUrl) {
          // Output URL expired or absent — never charge for undelivered media.
          if (await releaseRenderReservation(fresh.userId, fresh.id, 'output_unrecoverable_after_completion', 'error')) released++;
          continue;
        }
        const result = await settleCompletedJob(fresh);
        if (result === 'settled') {
          settledCount++;
          if (await deliverMessage({ id: fresh.id, messageId: fresh.messageId, capability: fresh.capability, resultUrl: fresh.resultUrl })) delivered++;
        }
      }
    } else if (status.state === 'FAILED' || status.state === 'CANCELLED' || status.state === 'TIMED_OUT') {
      if (await releaseRenderReservation(job.userId, job.id, `provider_${status.state.toLowerCase()}`, 'aborted')) released++;
    }
    // IN_QUEUE / IN_PROGRESS / UNKNOWN → leave for the next sweep.
  }

  // 3. Settled-but-undelivered → repair the message from the durable URL.
  const undelivered = await prisma.renderJob.findMany({
    where: { status: 'settled', messageDelivered: false, resultUrl: { not: null } },
    take: 50,
  });
  for (const job of undelivered) {
    try {
      if (await deliverMessage({ id: job.id, messageId: job.messageId, capability: job.capability, resultUrl: job.resultUrl })) delivered++;
    } catch (err) {
      console.error(`[recovery] message repair failed for ${job.id}`, err);
    }
  }

  // 4. INV-7 reconciliation: aggregate reserved vs sum of live reservations.
  const live = await prisma.renderJob.groupBy({
    by: ['userId'],
    where: { status: { in: ['prepared', 'submitting', 'submission_unknown', 'accepted', 'running', 'completed', 'cancel_requested', 'failed_provider', 'needs_review'] } },
    _sum: { reservationAmount: true },
  });
  for (const agg of live) {
    const bal = await prisma.tokenBalance.findUnique({ where: { userId: agg.userId } }).catch(() => null);
    const expected = agg._sum.reservationAmount ?? 0;
    if (bal && Number(bal.reserved) !== expected) {
      mismatches++;
      console.error(`[recovery] INV-7 mismatch user=${agg.userId}: reserved=${bal.reserved} live_render_jobs=${expected}`);
    }
  }

  return { escalated, settled: settledCount, released, delivered, late, mismatches };
}
