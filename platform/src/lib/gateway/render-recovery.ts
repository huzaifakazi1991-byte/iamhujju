import { prisma } from '@/lib/db';
import { settle, releaseRenderReservation } from '@/lib/gateway/run';
import { getJobStatus, type RunpodStatusResult } from '@/lib/gateway/runpod-serverless';
import { getFalJobStatus } from '@/lib/gateway/fal';
import { getSelfhostJobStatus, type SelfhostStatusResult } from '@/lib/gateway/selfhost';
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
export async function deliverMessage(job: {
  id: string;
  messageId: string;
  capability: string;
  resultUrl: string | null;
  note?: string | null;
}) {
  if (!job.resultUrl) return false;
  const kind = job.capability === 'video' ? 'video' : 'image';
  await prisma.message.update({
    where: { id: job.messageId },
    data: { content: imageContent(job.resultUrl, job.note ?? null, kind) },
  });
  await prisma.renderJob.update({ where: { id: job.id }, data: { messageDelivered: true } });
  return true;
}

/**
 * Provider-aware status dispatch (defect C): polls using the adapter contract
 * of the PERSISTED provider kind — RunPod Serverless /status/{id} for
 * runpod-serverless, the established GET /jobs/{id} worker contract for
 * selfhost. Unknown kinds yield UNKNOWN (job preserved, never refunded).
 */
async function getProviderJobStatus(
  providerKind: string,
  baseUrl: string | null,
  credential: string | null,
  jobId: string,
  modelSlug: string,
): Promise<RunpodStatusResult | SelfhostStatusResult> {
  const kind = providerKind.trim().toLowerCase();
  if (kind === 'runpod-serverless' || kind === 'serverless') {
    return getJobStatus(baseUrl, credential, jobId);
  }
  if (kind === 'selfhost' || kind === 'self-hosted' || kind === 'gpu-worker') {
    return getSelfhostJobStatus(baseUrl, credential, jobId);
  }
  if (kind === 'fal' || kind === 'fal.ai') {
    // fal request URLs are scoped to {base}/{owner}/{app} — the first two
    // segments of the model id — so the sweep reconstructs them from the
    // persisted model slug. Uncertainty maps to UNKNOWN (never a refund).
    return getFalJobStatus(baseUrl, credential, jobId, modelSlug);
  }
  return { state: 'UNKNOWN', url: null, error: `provider kind "${providerKind}" has no polling contract` };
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
    // Defect C: per-job isolation — one unavailable or malformed provider job
    // must never abort the whole sweep. Failures are logged with structured
    // context and the job's reservation and state are preserved (never
    // refunded on polling failure).
    try {
      const outcome = await reconcilePollableJob({ ...job, providerJobId: job.providerJobId });
      if (outcome === 'settled') { settledCount++; delivered++; }
      else if (outcome === 'released') released++;
      else if (outcome === 'late') late++;
    } catch (err) {
      console.error(
        `[recovery] poll failed job=${job.id} providerJobId=${job.providerJobId} status=${job.status}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  // 3. Settled-but-undelivered → repair the message from the durable URL.
  const undelivered = await prisma.renderJob.findMany({
    where: { status: 'settled', messageDelivered: false, resultUrl: { not: null } },
    take: 50,
  });
  for (const job of undelivered) {
    try {
      if (await deliverMessage({ id: job.id, messageId: job.messageId, capability: job.capability, resultUrl: job.resultUrl, note: job.note })) delivered++;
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

/** Drive ONE pollable job to a definitive outcome via its provider contract. */
async function reconcilePollableJob(job: {
  id: string;
  userId: string;
  modelSlug: string;
  capability: string;
  status: string;
  providerJobId: string;
}): Promise<'settled' | 'released' | 'late' | 'pending'> {
  const model = await prisma.model.findUnique({
    where: { slug: job.modelSlug },
    select: { Provider: { select: { name: true, kind: true, baseUrl: true, encryptedKey: true, enabled: true } } },
  });
  if (!model) {
    console.error(`[recovery] poll skipped job=${job.id}: model ${job.modelSlug} not found`);
    return 'pending';
  }
  const credential = model.Provider.encryptedKey ? decryptSecret(model.Provider.encryptedKey) : null;
  const status = await getProviderJobStatus(
    model.Provider.kind || model.Provider.name,
    model.Provider.baseUrl,
    credential,
    job.providerJobId,
    job.modelSlug,
  );

  if (status.state === 'COMPLETED') {
    if (job.status === 'cancel_requested') {
      const claimed = await casRenderJob(job.id, 'completed_late', {
        errorReason: 'late_completion: provider completed after cancel_requested — policy pending',
      });
      return claimed ? 'late' : 'pending';
    }
    if (await casRenderJob(job.id, 'completed')) {
      if (status.url) {
        await prisma.renderJob.update({ where: { id: job.id }, data: { resultUrl: status.url, storageKey: parseStorageKey(status.url) } }).catch(() => undefined);
      }
      const fresh = await prisma.renderJob.findUnique({ where: { id: job.id } });
      if (!fresh) return 'pending';
      if (!fresh.resultUrl) {
        // Output URL expired or absent — never charge for undelivered media.
        if (await releaseRenderReservation(fresh.userId, fresh.id, 'output_unrecoverable_after_completion', 'error')) return 'released';
        return 'pending';
      }
      const result = await settleCompletedJob(fresh);
      if (result === 'settled') {
        await deliverMessage({ id: fresh.id, messageId: fresh.messageId, capability: fresh.capability, resultUrl: fresh.resultUrl, note: fresh.note });
        return 'settled';
      }
    }
    return 'pending';
  }

  if (status.state === 'FAILED' || status.state === 'CANCELLED' || status.state === 'TIMED_OUT') {
    return (await releaseRenderReservation(job.userId, job.id, `provider_${status.state.toLowerCase()}`, 'aborted')).released
      ? 'released'
      : 'pending';
  }

  // IN_QUEUE / IN_PROGRESS / UNKNOWN → leave for the next sweep. Polling
  // failures NEVER refund: the reservation and state are preserved.
  return 'pending';
}
