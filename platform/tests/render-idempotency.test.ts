import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestFingerprintOf } from '../src/lib/gateway/render-states';

/**
 * §4 request-idempotency hardening for clientRequestId:
 *  1. identical replay → the existing render is re-served, no new reservation
 *     or provider job is created;
 *  2. same key + different payload → 409;
 *  3. concurrent same-key race → the P2002 loser re-reads the winning job and
 *     replays it (its own transaction rolled back, so no reservation strands);
 *  4. a key owned by ANOTHER user → 409, never a replay of their render.
 */

const prismaMock = vi.hoisted(() => ({
  $transaction: vi.fn(),
  model: { findUnique: vi.fn() },
  renderJob: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  tokenBalance: { findUnique: vi.fn(), updateMany: vi.fn() },
  conversation: { findFirst: vi.fn(), update: vi.fn() },
  workspace: { findFirst: vi.fn() },
  message: { update: vi.fn() },
}));

const runMock = vi.hoisted(() => ({
  preflight: vi.fn(async () => ({ reserve: BigInt(1120), promptTokens: 20 })),
  settle: vi.fn(async () => undefined),
  releaseRenderReservation: vi.fn(async () => undefined),
  resolvePlan: vi.fn(async () => null),
}));

const generateImage = vi.hoisted(() => vi.fn(async (req: { onSubmitted?: (id: string) => Promise<void> }) => {
  await req.onSubmitted?.('rp_job_x');
  return { url: 'https://storage.test/never-rendered.png' };
}));

vi.mock('@/lib/db', () => ({ prisma: prismaMock }));
vi.mock('@/lib/gateway/run', () => runMock);
vi.mock('@/lib/gateway/registry', () => ({ adapterForProvider: () => ({ generateImage }) }));
vi.mock('@/lib/crypto', () => ({ decryptSecret: () => 'decrypted' }));
vi.mock('@/lib/gateway/runpod-serverless', () => ({ getJobStatus: vi.fn(), cancelJob: vi.fn() }));

const USER = 'user_a';
const KEY = 'req-key-0001';
const MODEL = {
  id: 'model-1',
  slug: 'flux-schnell',
  capability: 'image',
  flatCostTokens: 1000,
  Provider: { name: 'RunPod', kind: 'runpod-serverless', encryptedKey: null, baseUrl: 'https://api.runpod.ai/v2/epx', enabled: true },
};

function fingerprintOf(prompt: string): string {
  return requestFingerprintOf({ userId: USER, modelSlug: MODEL.slug, prompt, kind: 'image' });
}

function existingJob(overrides: Record<string, unknown> = {}) {
  return {
    id: KEY,
    userId: USER,
    modelSlug: MODEL.slug,
    capability: 'image',
    status: 'settled',
    resultUrl: 'https://storage.test/original.png',
    note: 'original note',
    messageDelivered: true,
    requestFingerprint: fingerprintOf('a mountain at dusk'),
    Message: { conversationId: 'conv_1' },
    ...overrides,
  };
}

function runOpts(prompt = 'a mountain at dusk') {
  return {
    userId: USER,
    isAdmin: false,
    modelSlug: MODEL.slug,
    prompt,
    kind: 'image' as const,
    conversationId: null,
    workspaceId: null,
    clientRequestId: KEY,
    signal: new AbortController().signal,
  };
}

async function readEvents(stream: ReadableStream<Uint8Array>): Promise<Array<Record<string, unknown>>> {
  const text = await new Response(stream).text();
  return text
    .trim()
    .split('\n\n')
    .map((chunk) => JSON.parse(chunk.replace(/^data: /, '')));
}

beforeEach(() => {
  for (const fn of [prismaMock.$transaction, prismaMock.model.findUnique, prismaMock.renderJob.findUnique, prismaMock.renderJob.create, prismaMock.renderJob.update, prismaMock.renderJob.updateMany, prismaMock.tokenBalance.findUnique, prismaMock.tokenBalance.updateMany, prismaMock.conversation.findFirst, prismaMock.conversation.update, prismaMock.workspace.findFirst, prismaMock.message.update, generateImage, runMock.preflight, runMock.settle, runMock.releaseRenderReservation, runMock.resolvePlan]) {
    fn.mockReset();
  }
  prismaMock.model.findUnique.mockResolvedValue(MODEL);
  prismaMock.tokenBalance.findUnique.mockResolvedValue({ userId: USER, available: 100n, reserved: 0n });
});

describe('executeImageRun — clientRequestId idempotency', () => {
  it('replays an identical request without a second reservation or render', async () => {
    const existing = existingJob();
    prismaMock.renderJob.findUnique.mockResolvedValue(existing);

    const { executeImageRun } = await import('../src/lib/gateway/run-image');
    const events = await readEvents(await executeImageRun(runOpts()));

    expect(events[0]).toMatchObject({ type: 'meta', duplicate: true, conversationId: 'conv_1', usageRecordId: KEY });
    expect(events[1]).toMatchObject({ type: 'image', url: 'https://storage.test/original.png', note: 'original note' });
    expect(events[2]).toMatchObject({ type: 'done', status: 'completed', renderJobId: KEY });

    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(prismaMock.renderJob.create).not.toHaveBeenCalled();
    expect(prismaMock.renderJob.updateMany).not.toHaveBeenCalled();
    expect(generateImage).not.toHaveBeenCalled();
    expect(runMock.preflight).not.toHaveBeenCalled();
  });

  it('rejects the same key with a different payload (409)', async () => {
    prismaMock.renderJob.findUnique.mockResolvedValue(existingJob());

    const { executeImageRun } = await import('../src/lib/gateway/run-image');

    await expect(executeImageRun(runOpts('a COMPLETELY different prompt'))).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('different request'),
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(generateImage).not.toHaveBeenCalled();
  });

  it('concurrent same-key race: the P2002 loser re-reads the winner and replays it', async () => {
    const winner = existingJob();
    prismaMock.renderJob.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(winner);
    prismaMock.$transaction.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));

    const { executeImageRun } = await import('../src/lib/gateway/run-image');
    const events = await readEvents(await executeImageRun(runOpts()));

    expect(events[0]).toMatchObject({ type: 'meta', duplicate: true });
    expect(events[2]).toMatchObject({ type: 'done', status: 'completed', renderJobId: KEY });
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.renderJob.findUnique).toHaveBeenCalledTimes(2);
    expect(generateImage).not.toHaveBeenCalled();
  });

  it('never replays a clientRequestId owned by another user (409, no data leak)', async () => {
    const attackerFp = requestFingerprintOf({ userId: 'user_b', modelSlug: MODEL.slug, prompt: 'a mountain at dusk', kind: 'image' });
    prismaMock.renderJob.findUnique.mockResolvedValue(existingJob({ userId: 'user_b', requestFingerprint: attackerFp, resultUrl: 'https://storage.test/user_b_private.png' }));

    const { executeImageRun } = await import('../src/lib/gateway/run-image');

    await expect(executeImageRun(runOpts())).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('already in use'),
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(generateImage).not.toHaveBeenCalled();
    expect(runMock.preflight).not.toHaveBeenCalled();
  });
});
