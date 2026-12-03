import { prisma } from '@/lib/db';
import { preflight, settle, releaseRenderReservation, resolvePlan } from '@/lib/gateway/run';
import { adapterForProvider } from '@/lib/gateway/registry';
import { decryptSecret } from '@/lib/crypto';
import { getJobStatus, cancelJob } from '@/lib/gateway/runpod-serverless';
import { cancelFalJob } from '@/lib/gateway/fal';
import { casGuard, parseStorageKey, requestFingerprintOf } from '@/lib/gateway/render-states';
import { GatewayError, type ImageKind } from '@/lib/gateway/types';
import { nowUtcDayStart } from '@/lib/tokens';

import { FLAT_COST, RENDER_PENDING_TEXT, renderCostTokens, videoCapError } from '@/lib/gateway/render-pricing';

// Serverless cold starts (container boot + model load from the network volume)
// can exceed the default 2-minute image window; override in the environment
// (e.g. IMAGE_TIMEOUT_MS=600000) when a provider needs a longer first render.
const IMAGE_TIMEOUT_MS = parseTimeout('IMAGE_TIMEOUT_MS', 120_000);
const VIDEO_TIMEOUT_MS = parseTimeout('VIDEO_TIMEOUT_MS', 1_200_000);

// Provider statuses definitively rejecting a submission (job was NOT accepted).
const SUBMIT_REJECTED_STATUSES = new Set([400, 401, 403, 404, 429]);
// How long a cancel_requested job is polled in-process for a definitive provider outcome.
const CANCEL_POLL_INTERVAL_MS = 5_000;
const CANCEL_POLL_MAX_MS = 25 * 60_000;

/** Thrown INSIDE the reservation transaction so everything rolls back together (defect E). */
class ReservationLostError extends Error {
  constructor() { super('render_reservation_lost'); }
}

function isP2002(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

function parseTimeout(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

export const IMAGE_FLAT_COST = FLAT_COST;

async function countCompletedVideoRenders(userId: string, since: Date): Promise<number> {
  return prisma.usageRecord.count({
    where: { userId, status: 'completed', createdAt: { gte: since }, Model: { capability: 'video' } },
  });
}

async function assertVideoRenderCap(userId: string, isAdmin: boolean): Promise<void> {
  if (isAdmin) return;
  const plan = await resolvePlan(userId);
  if (!plan) return;
  if (plan.dailyVideoRenders <= 0 && plan.monthlyVideoRenders <= 0) return;
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const [completedToday, completedThisMonth] = await Promise.all([
    plan.dailyVideoRenders > 0 ? countCompletedVideoRenders(userId, nowUtcDayStart()) : Promise.resolve(0),
    plan.monthlyVideoRenders > 0 ? countCompletedVideoRenders(userId, monthStart) : Promise.resolve(0),
  ]);
  const violation = videoCapError(
    { name: plan.name, dailyVideoRenders: plan.dailyVideoRenders, monthlyVideoRenders: plan.monthlyVideoRenders },
    completedToday,
    completedThisMonth,
  );
  if (violation) throw new GatewayError(429, violation);
}

export function imageContent(url: string, note: string | null, kind: ImageKind): string {
  return `[[${kind}:${url}]]${note ? `\n\n${note}` : ''}`;
}

/**
 * §4 — replay an existing render for a repeated identical clientRequestId.
 * No new reservation, no new provider job. If the render already completed,
 * the durable URL is re-delivered; an in-flight render reports the duplicate
 * without claiming a fresh outcome (the sweeper owns its completion).
 */
function replayExistingRenderStream(job: {
  id: string;
  modelSlug: string;
  capability: string;
  resultUrl: string | null;
  note: string | null;
  messageDelivered: boolean;
  status: string;
  Message?: { conversationId: string } | null;
}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const kind: ImageKind = job.capability === 'video' ? 'video' : 'image';
  const conversationId = job.Message?.conversationId ?? null;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const sse = (obj: unknown) => encoder.encode(`data: ${JSON.stringify(obj)}\n\n`);
      controller.enqueue(sse({ type: 'meta', conversationId, model: job.modelSlug, usageRecordId: job.id, capability: kind, duplicate: true }));
      if (job.resultUrl) {
        controller.enqueue(sse({ type: 'image', url: job.resultUrl, note: job.note, kind }));
        controller.enqueue(sse({ type: 'done', status: 'completed', usage: null, balance: null, conversationId, renderJobId: job.id }));
      } else {
        controller.enqueue(sse({ type: 'error', message: 'This render is already in progress — the original request is still being processed. No new render was started.' }));
        controller.enqueue(sse({ type: 'done', status: 'error', error: 'duplicate_request_in_progress', usage: null, balance: null, conversationId, renderJobId: job.id }));
      }
      controller.close();
    },
  });
}


/** CAS a RenderJob into the next state; returns false when another actor won the transition. */
async function casRenderJob(id: string, to: string, extra?: { providerJobId?: string; errorReason?: string }): Promise<boolean> {
  const from = casGuard(to as never);
  if (!from) return false;
  const claim = await prisma.renderJob.updateMany({
    where: { id, status: { in: [...from] } },
    data: {
      status: to,
      ...(extra?.providerJobId ? { providerJobId: extra.providerJobId } : {}),
      ...(extra?.errorReason !== undefined ? { errorReason: extra.errorReason } : {}),
    },
  });
  return claim.count === 1;
}

/**
 * Phase 0.4: in-process follow-up for a cancel_requested job. The provider may
 * honour the cancel (CANCELLED/FAILED/TIMED_OUT → reservation released) or
 * complete anyway (COMPLETED → completed_late — no delivery, no charge; owner
 * policy pending). Every failure just stops this loop: the boot sweeper owns
 * the job from there.
 */
async function pollCancelledJob(renderJobId: string, providerJobId: string, baseUrl: string | null, credential: string | null): Promise<void> {
  const deadline = Date.now() + CANCEL_POLL_MAX_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, CANCEL_POLL_INTERVAL_MS));
    const job = await prisma.renderJob.findUnique({ where: { id: renderJobId } }).catch(() => null);
    if (!job || job.status !== 'cancel_requested') return;
    const status = await getJobStatus(baseUrl, credential, providerJobId);
    if (status.state === 'COMPLETED') {
      await casRenderJob(renderJobId, 'completed_late', { errorReason: 'late_completion: provider completed after cancel_requested — policy pending' });
      return;
    }
    if (status.state === 'CANCELLED' || status.state === 'FAILED' || status.state === 'TIMED_OUT') {
      await releaseRenderReservation(job.userId, renderJobId, `provider_${status.state.toLowerCase()}_after_cancel`, 'aborted');
      return;
    }
  }
}

/**
 * Defect E — the reservation, conversation, user message, pending placeholder
 * message and durable RenderJob row are created in ONE transaction. A lost
 * reservation race throws ReservationLostError, rolling back EVERYTHING — a
 * 402 can never leave orphaned pending messages or a dangling conversation.
 */
export async function reserveRenderTransaction(opts: {
  userId: string;
  modelId: string;
  modelSlug: string;
  capability: ImageKind;
  prompt: string;
  promptTokens: number;
  reservationAmount: number;
  conversationId: string | null;
  workspaceId: string | null;
  renderJobId: string;
  requestFingerprint: string | null;
}): Promise<{ conversationId: string; userMessageId: string; assistantMessageId: string }> {
  return prisma.$transaction(async (tx) => {
    const claim = await tx.tokenBalance.updateMany({
      where: { userId: opts.userId, available: { gte: opts.reservationAmount } },
      data: { available: { decrement: opts.reservationAmount }, reserved: { increment: opts.reservationAmount } },
    });
    if (claim.count === 0) throw new ReservationLostError();

    let convId = opts.conversationId;
    if (convId) {
      const owned = await tx.conversation.findFirst({ where: { id: convId, userId: opts.userId }, select: { id: true } });
      if (!owned) convId = null;
    }
    if (!convId) {
      const conv = await tx.conversation.create({ data: { userId: opts.userId, modelId: opts.modelId, title: opts.prompt.slice(0, 80), workspaceId: opts.workspaceId } });
      convId = conv.id;
    }
    const userMsg = await tx.message.create({ data: { conversationId: convId, role: 'user', content: opts.prompt, tokensIn: opts.promptTokens } });
    // The placeholder doubles as the cross-navigation marker: renders outlive
    // the browser request, so a returning user sees this instead of a blank bubble.
    const assistantMsg = await tx.message.create({ data: { conversationId: convId, role: 'assistant', content: RENDER_PENDING_TEXT } });
    await tx.renderJob.create({
      data: {
        id: opts.renderJobId,
        userId: opts.userId,
        messageId: assistantMsg.id,
        modelSlug: opts.modelSlug,
        capability: opts.capability,
        reservationAmount: opts.reservationAmount,
        promptTokens: opts.promptTokens,
        status: 'prepared',
        requestFingerprint: opts.requestFingerprint,
      },
    });
    return { conversationId: convId, userMessageId: userMsg.id, assistantMessageId: assistantMsg.id };
  });
}

/**
 * Best-effort size capture for storage/egress accounting: HEAD the public
 * media URL and read Content-Length. Never fails a render — any error just
 * means the size is unknown (null) for that row.
 */
async function mediaContentLength(url: string): Promise<number | null> {
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5_000) });
    const len = Number(res.headers.get('content-length'));
    return Number.isFinite(len) && len > 0 ? len : null;
  } catch {
    return null;
  }
}

export async function executeImageRun(opts: {
  userId: string;
  isAdmin: boolean;
  modelSlug: string;
  prompt: string;
  kind: ImageKind;
  conversationId?: string | null;
  workspaceId?: string | null;
  clientRequestId?: string | null;
  signal: AbortSignal;
}): Promise<ReadableStream<Uint8Array>> {
  const messages = [{ role: 'user' as const, content: opts.prompt }];

  const model = await prisma.model.findUnique({
    where: { slug: opts.modelSlug },
    include: { Provider: { select: { name: true, kind: true, encryptedKey: true, baseUrl: true, enabled: true } } },
  });
  if (!model) throw new GatewayError(404, 'Model not found.');
  if (model.capability !== 'image' && model.capability !== 'video') {
    throw new GatewayError(400, `"${opts.modelSlug}" is a chat model. Switch to Chat mode to use it.`);
  }
  const kind: ImageKind = model.capability === 'video' ? 'video' : 'image';

  // §4 Request idempotency: an optional clientRequestId is scoped to the
  // authenticated user and bound to a canonical payload fingerprint. A repeat
  // of the SAME request re-uses the existing render (no new reservation, no
  // new provider job); the SAME key with a DIFFERENT payload is rejected;
  // a key owned by ANOTHER user is never replayed and leaks nothing (generic
  // 409). Checked BEFORE preflight so a repeat never trips balance/rate policy.
  let requestFingerprint: string | null = null;
  if (opts.clientRequestId) {
    requestFingerprint = requestFingerprintOf({ userId: opts.userId, modelSlug: model.slug, prompt: opts.prompt, kind });
    const existing = await prisma.renderJob.findUnique({
      where: { id: opts.clientRequestId },
      include: { Message: { select: { conversationId: true } } },
    });
    if (existing) {
      if (existing.userId !== opts.userId) {
        throw new GatewayError(409, 'This render id is already in use. Send a new clientRequestId.');
      }
      if (existing.requestFingerprint !== requestFingerprint) {
        throw new GatewayError(409, 'This render id was already used with a different request. Send a new clientRequestId.');
      }
      return replayExistingRenderStream(existing);
    }
  }

  // Render mode: preflight computes the FULL maximum charge (the exact
  // flat-fee charge: prompt + flat fee) and returns it without reserving —
  // the reservation happens in the same transaction as the conversation,
  // messages and RenderJob insert below, so a crash or a lost reservation
  // race can never strand tokens or leave orphaned pending messages behind.
  const check = await preflight({ userId: opts.userId, isAdmin: opts.isAdmin, modelSlug: opts.modelSlug, messages, render: true });
  await assertVideoRenderCap(opts.userId, opts.isAdmin);

  const encoder = new TextEncoder();
  const sse = (obj: unknown) => encoder.encode(`data: ${JSON.stringify(obj)}\n\n`);

  let conversationId = opts.conversationId ?? null;
  let workspaceId = opts.workspaceId ?? null;
  if (conversationId) {
    const existing = await prisma.conversation.findFirst({ where: { id: conversationId, userId: opts.userId } });
    if (!existing) conversationId = null;
    else workspaceId = existing.workspaceId;
  }
  if (!conversationId && workspaceId) {
    const ws = await prisma.workspace.findFirst({ where: { id: workspaceId, userId: opts.userId }, select: { id: true } });
    if (!ws) workspaceId = null;
  }

  const renderJobId = opts.clientRequestId ?? `ur_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const reservationAmount = Number(check.reserve);
  // Defect E: reservation + conversation + user message + placeholder message
  // + durable job row — ALL in ONE transaction, BEFORE any provider call. A
  // lost reservation race rolls back EVERYTHING, so a 402 can no longer leave
  // orphaned pending messages or a dangling conversation.
  // §4: two concurrent identical requests both pass the pre-check; the loser
  // hits the RenderJob PK (P2002) and its transaction rolls back atomically —
  // no reservation is stranded. It then re-reads the winning job and replays
  // it ONLY for the same user with the identical payload fingerprint;
  // anything else is a key collision → 409.
  let created: { conversationId: string; userMessageId: string; assistantMessageId: string };
  try {
    created = await reserveRenderTransaction({
      userId: opts.userId,
      modelId: model.id,
      modelSlug: model.slug,
      capability: kind,
      prompt: opts.prompt,
      promptTokens: check.promptTokens,
      reservationAmount,
      conversationId,
      workspaceId,
      renderJobId,
      requestFingerprint,
    });
  } catch (err) {
    if (err instanceof ReservationLostError) {
      throw new GatewayError(402, 'Your token balance changed while reserving. Please retry.');
    }
    if (isP2002(err) && opts.clientRequestId) {
      const winner = await prisma.renderJob.findUnique({
        where: { id: opts.clientRequestId },
        include: { Message: { select: { conversationId: true } } },
      });
      if (winner && winner.userId === opts.userId && winner.requestFingerprint === requestFingerprint) {
        return replayExistingRenderStream(winner);
      }
      throw new GatewayError(409, 'This render id was just claimed by another request. Send a new clientRequestId.');
    }
    throw err;
  }
  conversationId = created.conversationId;
  const assistantMsgId = created.assistantMessageId;

  const credential = model.Provider.encryptedKey ? decryptSecret(model.Provider.encryptedKey) : null;
  const adapter = adapterForProvider(model.Provider.kind || model.Provider.name);
  const startedAt = Date.now();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const internal = new AbortController();
      // Deliberately NOT tied to opts.signal (the browser request): switching
      // chats or navigating the site must never cancel GPU work. The render
      // only dies via its own timeout — the outcome is persisted either way.
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; internal.abort(); }, kind === 'video' ? VIDEO_TIMEOUT_MS : IMAGE_TIMEOUT_MS);

      if (!closed) controller.enqueue(sse({ type: 'meta', conversationId, model: model.slug, usageRecordId: renderJobId, capability: kind }));

      let status: 'completed' | 'aborted' | 'error' = 'completed';
      let url: string | null = null;
      let note: string | null = null;
      let errorMessage: string | null = null;
      let outputBytes: number | null = null;
      let submittedJobId: string | null = null;
      let submitError: unknown = null;

      // Claim submitting BEFORE the provider call.
      const submitClaimed = await casRenderJob(renderJobId, 'submitting');

      try {
        if (!submitClaimed) {
          status = 'error';
          errorMessage = 'This render is already being reconciled by the platform. Please check back shortly.';
        } else if (!adapter.generateImage) {
          status = 'error';
          errorMessage = `"${model.Provider.name}" has no image engine connected. Add an image-capable provider key in Admin \u2192 Providers, or use the built-in Mock Image model.`;
          controller.enqueue(sse({ type: 'error', message: errorMessage }));
        } else {
          const result = await adapter.generateImage(
            {
              model: model.slug, prompt: opts.prompt, kind, baseUrl: model.Provider.baseUrl,
              onSubmitted: async (jobId) => {
                submittedJobId = jobId;
                // Defect D: persist providerJobId + accepted state in ONE
                // statement and AWAIT it — the adapter awaits this callback
                // before polling, so completion processing can never outrun
                // the durable id. Failures propagate (never swallowed).
                const claim = await prisma.renderJob.updateMany({
                  where: { id: renderJobId, status: { in: ['submitting', 'prepared'] } },
                  data: { status: 'accepted', providerJobId: jobId },
                });
                if (claim.count === 0) {
                  throw new Error(`[render] could not persist provider job id for ${renderJobId} — job is no longer in a submittable state`);
                }
              },
            },
            credential,
            internal.signal,
          );
          url = result.url;
          note = result.note ?? null;
          outputBytes = await mediaContentLength(url);
        }
      } catch (err) {
        submitError = err;
        if (timedOut) {
          status = 'aborted';
          errorMessage = 'Render timed out — the GPU took longer than the allowed window.';
        } else {
          status = 'error';
          errorMessage = err instanceof Error ? err.message : 'The render failed.';
          if (!closed) controller.enqueue(sse({ type: 'error', message: errorMessage }));
        }
      } finally {
        clearTimeout(timer);
      }

      const completionTokens = status === 'completed' ? renderCostTokens(model.flatCostTokens, kind) : 0;
      const latencyMs = Date.now() - startedAt;

      if (status === 'completed' && url) {
        // Provider COMPLETED → persist the durable storage URL BEFORE settle,
        // then settle exactly-once (CAS), then deliver the message.
        try {
          await casRenderJob(renderJobId, 'completed');
          await prisma.renderJob.update({
            where: { id: renderJobId },
            data: { resultUrl: url, storageKey: parseStorageKey(url), note },
          });
          await settle({
            userId: opts.userId,
            check,
            outcome: { status, promptTokens: check.promptTokens, completionTokens, outputChars: url.length },
            usageRecordId: renderJobId,
            modelId: model.id,
            messageId: assistantMsgId,
            latencyMs,
            renderJobId,
            resultUrl: url,
            outputBytes,
          });
          await prisma.message.update({ where: { id: assistantMsgId }, data: { content: imageContent(url, note, kind), tokensOut: completionTokens } });
          await prisma.renderJob.update({ where: { id: renderJobId }, data: { messageDelivered: true } }).catch(() => undefined);
          await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
        } catch (err) {
          console.error('[image] delivery pipeline incomplete — sweeper will resume', err);
          if (!closed) controller.enqueue(sse({ type: 'image', url, note, prompt: opts.prompt, kind }));
        }
      } else if (submittedJobId && timedOut) {
        // GPU accepted the job but the platform gave up waiting: record
        // cancel_requested, best-effort /cancel, and let the sweeper resolve.
        try {
          await casRenderJob(renderJobId, 'cancel_requested', { errorReason: 'platform_timeout' });
          const providerKind = (model.Provider.kind || model.Provider.name).trim().toLowerCase();
          if (providerKind === 'fal' || providerKind === 'fal.ai') {
            // Best-effort PUT {cancel_url}; the recovery sweep owns follow-up
            // polling via the fal status contract.
            void cancelFalJob(model.Provider.baseUrl, credential, submittedJobId, model.slug);
          } else {
            void cancelJob(model.Provider.baseUrl, credential, submittedJobId).then(() => {
              void pollCancelledJob(renderJobId, submittedJobId!, model.Provider.baseUrl, credential).catch(() => undefined);
            });
          }
          const text = 'Render timed out — the GPU took longer than the allowed window. You have not been charged; the render is being reconciled.';
          await prisma.message.update({ where: { id: assistantMsgId }, data: { content: text } }).catch(() => undefined);
        } catch (err) {
          console.error('[image] cancel_requested bookkeeping failed', err);
        }
      } else if (submittedJobId) {
        // Provider reported a definitive failure for an accepted job.
        try {
          await casRenderJob(renderJobId, 'failed_provider', { errorReason: errorMessage ?? 'provider_failed' });
          await releaseRenderReservation(opts.userId, renderJobId, `provider_failed: ${errorMessage ?? 'unknown'}`, 'error');
          const text = `Render failed: ${errorMessage ?? 'unknown error'} You were not charged for the render.`;
          await prisma.message.update({ where: { id: assistantMsgId }, data: { content: text } });
          await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } }).catch(() => undefined);
        } catch (err) {
          console.error('[image] failure bookkeeping failed', err);
        }
      } else if (status === 'error' && !submitClaimed) {
        // Nothing to reconcile (job already owned elsewhere).
      } else if (status === 'error' || status === 'aborted') {
        // Submission-phase ambiguity: the request may or may not have been
        // accepted. NEVER blind-resubmit; NEVER auto-refund by age. Record
        // submission_unknown and let the sweeper escalate to needs_review.
        const definitive = submitError instanceof GatewayError && SUBMIT_REJECTED_STATUSES.has(submitError.status);
        try {
          if (definitive) {
            await casRenderJob(renderJobId, 'failed_provider', { errorReason: `submit_rejected: ${errorMessage ?? 'provider rejected'}` });
            await releaseRenderReservation(opts.userId, renderJobId, `submit_rejected: ${errorMessage ?? 'provider rejected'}`, 'error');
          } else {
            await casRenderJob(renderJobId, 'submission_unknown', { errorReason: `submission_outcome_unobserved: ${errorMessage ?? 'response lost'}` });
          }
          const text = definitive
            ? `Render failed: ${errorMessage ?? 'the provider rejected the request.'} You were not charged for the render.`
            : 'Render submission is being reconciled — the platform lost the provider response. You have not been charged; check back shortly.';
          await prisma.message.update({ where: { id: assistantMsgId }, data: { content: text } }).catch(() => undefined);
        } catch (err) {
          console.error('[image] submission ambiguity bookkeeping failed', err);
        }
      }

      const bal = await prisma.tokenBalance.findUnique({ where: { userId: opts.userId } }).catch(() => null);
      try {
        if (!closed) {
          if (status === 'completed' && url) {
            controller.enqueue(sse({ type: 'image', url, note, prompt: opts.prompt, kind }));
          }
          controller.enqueue(sse({
            type: 'done',
            status,
            error: errorMessage,
            usage: { promptTokens: check.promptTokens, completionTokens },
            balance: bal ? Number(bal.available) : null,
            conversationId,
            renderJobId,
          }));
          controller.close();
        }
      } catch { /* client went away */ }
    },
    cancel() { /* the pipeline above always drives the job to a durable state */ },
  });
}
