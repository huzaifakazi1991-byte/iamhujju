import { prisma } from '@/lib/db';
import { preflight, settle, resolvePlan } from '@/lib/gateway/run';
import { adapterForProvider } from '@/lib/gateway/registry';
import { decryptSecret } from '@/lib/crypto';
import { GatewayError, type ImageKind } from '@/lib/gateway/types';
import { nowUtcDayStart } from '@/lib/tokens';

import { FLAT_COST, RENDER_PENDING_TEXT, renderCostTokens, videoCapError } from '@/lib/gateway/render-pricing';

// Serverless cold starts (container boot + model load from the network volume)
// can exceed the default 2-minute image window; override in the environment
// (e.g. IMAGE_TIMEOUT_MS=600000) when a provider needs a longer first render.
const IMAGE_TIMEOUT_MS = parseTimeout('IMAGE_TIMEOUT_MS', 120_000);
const VIDEO_TIMEOUT_MS = parseTimeout('VIDEO_TIMEOUT_MS', 1_200_000);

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

function imageContent(url: string, note: string | null, kind: ImageKind): string {
  return `[[${kind}:${url}]]${note ? `\n\n${note}` : ''}`;
}

export async function executeImageRun(opts: {
  userId: string;
  isAdmin: boolean;
  modelSlug: string;
  prompt: string;
  kind: ImageKind;
  conversationId?: string | null;
  workspaceId?: string | null;
  signal: AbortSignal;
}): Promise<ReadableStream<Uint8Array>> {
  const messages = [{ role: 'user' as const, content: opts.prompt }];

  const check = await preflight({ userId: opts.userId, isAdmin: opts.isAdmin, modelSlug: opts.modelSlug, messages });
  const model = await prisma.model.findUnique({
    where: { slug: opts.modelSlug },
    include: { Provider: { select: { name: true, kind: true, encryptedKey: true, baseUrl: true, enabled: true } } },
  });
  if (!model) throw new GatewayError(404, 'Model not found.');
  if (model.capability !== 'image' && model.capability !== 'video') {
    throw new GatewayError(400, `"${opts.modelSlug}" is a chat model. Switch to Chat mode to use it.`);
  }
  const kind: ImageKind = model.capability === 'video' ? 'video' : 'image';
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
  if (!conversationId) {
    if (workspaceId) {
      const ws = await prisma.workspace.findFirst({ where: { id: workspaceId, userId: opts.userId }, select: { id: true } });
      if (!ws) workspaceId = null;
    }
    const conv = await prisma.conversation.create({ data: { userId: opts.userId, modelId: model.id, title: opts.prompt.slice(0, 80), workspaceId } });
    conversationId = conv.id;
  }

  const userMsg = await prisma.message.create({ data: { conversationId, role: 'user', content: opts.prompt, tokensIn: check.promptTokens } });
  void userMsg;
  // The placeholder doubles as the cross-navigation marker: renders outlive
  // the browser request, so a returning user sees this instead of a blank bubble.
  const assistantMsg = await prisma.message.create({ data: { conversationId, role: 'assistant', content: RENDER_PENDING_TEXT } });

  const credential = model.Provider.encryptedKey ? decryptSecret(model.Provider.encryptedKey) : null;
  const adapter = adapterForProvider(model.Provider.kind || model.Provider.name);
  const usageRecordId = `ur_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const startedAt = Date.now();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const internal = new AbortController();
      // Deliberately NOT tied to opts.signal (the browser request): switching
      // chats or navigating the site must never cancel GPU work. The render
      // only dies via its own timeout — the result is persisted either way.
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; internal.abort(); }, kind === 'video' ? VIDEO_TIMEOUT_MS : IMAGE_TIMEOUT_MS);

      if (!closed) controller.enqueue(sse({ type: 'meta', conversationId, model: model.slug, usageRecordId, capability: kind }));

      let status: 'completed' | 'aborted' | 'error' = 'completed';
      let url: string | null = null;
      let note: string | null = null;
      let errorMessage: string | null = null;

      try {
        if (!adapter.generateImage) {
          status = 'error';
          errorMessage = `"${model.Provider.name}" has no image engine connected. Add an image-capable provider key in Admin \u2192 Providers, or use the built-in Mock Image model.`;
          controller.enqueue(sse({ type: 'error', message: errorMessage }));
        } else {
          const result = await adapter.generateImage(
            { model: model.slug, prompt: opts.prompt, kind, baseUrl: model.Provider.baseUrl },
            credential,
            internal.signal,
          );
          url = result.url;
          note = result.note ?? null;
        }
      } catch (err) {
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
        try {
          await prisma.message.update({ where: { id: assistantMsg.id }, data: { content: imageContent(url, note, kind), tokensOut: completionTokens } });
          await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
        } catch (err) {
          console.error('[image] persistence skipped', err);
        }
      } else if (status !== 'completed') {
        try {
          const text = status === 'aborted'
            ? 'Render timed out — the GPU took longer than the allowed window. You were not charged for the render.'
            : `Render failed: ${errorMessage ?? 'unknown error'}`;
          await prisma.message.update({ where: { id: assistantMsg.id }, data: { content: text } });
          await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
        } catch (err) {
          console.error('[image] error persistence skipped', err);
        }
      }

      try {
        await settle({
          userId: opts.userId,
          check,
          // Failed/aborted renders are fully refunded: nothing is billed
          // (the flat render fee was never charged, and even the tiny prompt
          // estimate is returned). "You were not charged" is exact.
          outcome: { status, promptTokens: status === 'completed' ? check.promptTokens : 0, completionTokens, outputChars: url?.length ?? 0 },
          usageRecordId,
          modelId: model.id,
          messageId: assistantMsg.id,
          latencyMs,
        });
      } catch (err) {
        console.error('[image] settle failed', err);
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
          }));
          controller.close();
        }
      } catch { /* client went away */ }
    },
    cancel() { /* settle already runs in start() */ },
  });
}
