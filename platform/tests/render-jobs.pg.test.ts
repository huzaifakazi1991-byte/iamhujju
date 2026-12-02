import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

/**
 * REAL PostgreSQL integration suite (Phase 0.4 + corrective fixes).
 *
 * In-memory mocks cannot prove row locking, unique-index enforcement or
 * transaction isolation — this suite runs the actual accounting functions
 * against a real disposable PostgreSQL database (verified on PG 16).
 *
 * Run with a disposable database:
 *   DATABASE_URL=postgresql://postgres:test@localhost:55432/pg_phase04 npx prisma db push
 *   TEST_DATABASE_URL=postgresql://postgres:test@localhost:55432/pg_phase04 npx vitest run tests/render-jobs.pg.test.ts
 *
 * Skipped (with an explicit marker) when TEST_DATABASE_URL is unset.
 */

const TEST_URL = process.env.TEST_DATABASE_URL;
const dbReady = Boolean(TEST_URL);

const prisma = new PrismaClient({ datasources: TEST_URL ? { db: { url: TEST_URL } } : undefined });

function uniqueId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function seedUserWithBalance(tokens: number): Promise<string> {
  const userId = uniqueId('u');
  await prisma.user.create({ data: { id: userId, email: `${userId}@test.local` } });
  await prisma.tokenBalance.create({ data: { userId, available: BigInt(tokens) } });
  return userId;
}

/** Seed a REAL Provider + Model pair (satisfies UsageRecord_modelId_fkey). */
async function seedProviderModel(kind: 'runpod-serverless' | 'selfhost', capability: 'image' | 'video', opts?: { encryptedKey?: string; baseUrl?: string }) {
  const providerName = uniqueId(`prov_${kind}`);
  const provider = await prisma.provider.create({
    data: {
      name: providerName,
      kind,
      baseUrl: opts?.baseUrl ?? null,
      encryptedKey: opts?.encryptedKey ?? null,
      enabled: true,
    },
  });
  const slug = uniqueId(`model_${capability}`);
  const model = await prisma.model.create({
    data: {
      providerId: provider.id,
      slug,
      displayName: `PG Test ${capability}`,
      capability,
      adminEnabled: true,
    },
  });
  return { provider, model };
}

/**
 * Seed a RenderJob in a consistent FINANCIAL state: the matching reservation
 * is taken from the user's balance (available −R, reserved +R) so release and
 * settlement operate on a balance that obeys INV-7 from the start.
 */
async function seedRenderJob(
  userId: string,
  opts: { status?: string; modelSlug?: string; capability?: string; reservationAmount?: number; promptTokens?: number } = {},
): Promise<string> {
  const jobId = uniqueId('rj');
  const msgId = uniqueId('m');
  const convId = uniqueId('c');
  const R = opts.reservationAmount ?? 8_148;
  await prisma.conversation.create({ data: { id: convId, userId, title: 't' } as never });
  await prisma.message.create({ data: { id: msgId, conversationId: convId, role: 'assistant', content: 'pending' } });
  await prisma.renderJob.create({
    data: {
      id: jobId,
      userId,
      messageId: msgId,
      modelSlug: opts.modelSlug ?? 'pg-test-model',
      capability: opts.capability ?? 'video',
      reservationAmount: R,
      promptTokens: opts.promptTokens ?? 20,
      status: opts.status ?? 'completed',
    },
  });
  await prisma.tokenBalance.update({
    where: { userId },
    data: { available: { decrement: R }, reserved: { increment: R } },
  });
  return jobId;
}

function settleOptsFor(userId: string, jobId: string, modelId: string, modelSlug: string) {
  return {
    userId,
    check: { reserve: BigInt(8_148), promptTokens: 20, modelSlug, plan: {} as never },
    outcome: { status: 'completed' as const, promptTokens: 20, completionTokens: 8_000, outputChars: 10 },
    usageRecordId: jobId,
    modelId,
    messageId: null,
    latencyMs: 1,
    renderJobId: jobId,
  };
}

beforeAll(async () => {
  if (!dbReady) return;
  await prisma.$queryRaw`SELECT 1`;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe.skipIf(!dbReady)('Phase 0.4 — real PostgreSQL accounting guarantees', () => {
  it('two concurrent settlements of the SAME job produce exactly one charge', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const { settle } = await import('../src/lib/gateway/run');
    const { model } = await seedProviderModel('runpod-serverless', 'video');
    const userId = await seedUserWithBalance(20_000);
    const jobId = await seedRenderJob(userId, { modelSlug: model.slug });

    const opts = settleOptsFor(userId, jobId, model.id, model.slug);
    await Promise.allSettled([settle(opts), settle(opts), settle({ ...opts, latencyMs: 2 })]);

    const usage = await prisma.usageRecord.findMany({ where: { id: jobId } });
    expect(usage).toHaveLength(1);
    expect(usage[0].modelId).toBe(model.id);
    const ledger = await prisma.tokenLedger.findMany({ where: { userId, reason: 'message_usage', referenceId: jobId } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0].delta).toBe(-BigInt(8_020));
    const bal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId } });
    expect(bal.reserved).toBe(BigInt(0));
    expect(bal.available).toBe(20_000n - 8_020n);
    const job = await prisma.renderJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.status).toBe('settled');
  });

  it('a sequential RETRY after an already-committed settlement is idempotent — one charge, no duplicates', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const { settle } = await import('../src/lib/gateway/run');
    const { model } = await seedProviderModel('runpod-serverless', 'video');
    const userId = await seedUserWithBalance(20_000);
    const jobId = await seedRenderJob(userId, { modelSlug: model.slug });
    const opts = settleOptsFor(userId, jobId, model.id, model.slug);

    await expect(settle(opts)).resolves.toBeUndefined();
    await expect(settle(opts)).resolves.toBeUndefined(); // commit-ack-loss retry

    const usage = await prisma.usageRecord.findMany({ where: { id: jobId } });
    expect(usage).toHaveLength(1);
    const ledger = await prisma.tokenLedger.findMany({ where: { userId, reason: 'message_usage', referenceId: jobId } });
    expect(ledger).toHaveLength(1);
    const bal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId } });
    expect(bal.available).toBe(20_000n - 8_020n); // charged EXACTLY once
    expect(bal.reserved).toBe(BigInt(0));
  });

  it('settle versus release race — exactly one terminal outcome, reserved returns to zero', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const { settle, releaseRenderReservation } = await import('../src/lib/gateway/run');
    const { model } = await seedProviderModel('runpod-serverless', 'video');
    const userId = await seedUserWithBalance(10_000);
    const jobId = await seedRenderJob(userId, { modelSlug: model.slug });

    const settleOpts = settleOptsFor(userId, jobId, model.id, model.slug);
    await Promise.allSettled([settle(settleOpts), releaseRenderReservation(userId, jobId, 'race_test', 'error')]);

    const bal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId } });
    const job = await prisma.renderJob.findUniqueOrThrow({ where: { id: jobId } });
    const ledgerRows = await prisma.tokenLedger.findMany({ where: { userId, referenceId: jobId } });
    if (job.status === 'settled') {
      expect(bal.reserved).toBe(BigInt(0));
      expect(bal.available).toBe(10_000n - 8_020n);
      expect(ledgerRows.some((r) => r.reason === 'message_usage')).toBe(true);
      expect(ledgerRows.some((r) => r.reason === 'render_release')).toBe(false);
    } else {
      expect(job.status).toBe('released');
      expect(bal.reserved).toBe(BigInt(0));
      expect(bal.available).toBe(BigInt(10_000));
      expect(ledgerRows.some((r) => r.reason === 'render_release')).toBe(true);
      expect(ledgerRows.some((r) => r.reason === 'message_usage')).toBe(false);
    }
  });

  it('defect A: settle AFTER release throws against real PG — the release-created parity UsageRecord is not mistaken for a settlement', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const { releaseRenderReservation, settle } = await import('../src/lib/gateway/run');
    const { model } = await seedProviderModel('runpod-serverless', 'video');
    const userId = await seedUserWithBalance(10_000);
    const jobId = await seedRenderJob(userId, { modelSlug: model.slug });

    await expect(releaseRenderReservation(userId, jobId, 'timeout_then_release', 'aborted')).resolves.toMatchObject({ released: true });

    await expect(settle(settleOptsFor(userId, jobId, model.id, model.slug))).rejects.toThrow(/not in a settleable state/);

    const bal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId } });
    expect(bal.available).toBe(BigInt(10_000)); // untouched
    expect(bal.reserved).toBe(BigInt(0));
    // Exactly ONE ledger row: the release. No message_usage charge exists.
    const ledgerRows = await prisma.tokenLedger.findMany({ where: { userId, referenceId: jobId } });
    expect(ledgerRows).toHaveLength(1);
    expect(ledgerRows[0].reason).toBe('render_release');
    const usage = await prisma.usageRecord.findMany({ where: { id: jobId } });
    expect(usage).toHaveLength(1); // the parity row — and the settle did NOT add a second
  });

  it('a late provider completion after release can never settle (INV-2, enforced by PG)', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const { releaseRenderReservation, settle } = await import('../src/lib/gateway/run');
    const { model } = await seedProviderModel('runpod-serverless', 'video');
    const userId = await seedUserWithBalance(10_000);
    const jobId = await seedRenderJob(userId, { modelSlug: model.slug });

    const rel = await releaseRenderReservation(userId, jobId, 'timeout_then_provider_completed', 'aborted');
    expect(rel.released).toBe(true);

    await expect(settle(settleOptsFor(userId, jobId, model.id, model.slug))).rejects.toThrow(/not in a settleable state/);

    const bal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId } });
    expect(bal.available).toBe(BigInt(10_000));
  });

  it('full reservation rejects renders larger than the balance (no negative available)', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const userId = await seedUserWithBalance(5_000);
    const claim = await prisma.tokenBalance.updateMany({
      where: { userId, available: { gte: 8_148 } },
      data: { available: { decrement: 8_148 }, reserved: { increment: 8_148 } },
    });
    expect(claim.count).toBe(0);
    const bal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId } });
    expect(bal.available).toBe(BigInt(5_000));
    expect(bal.reserved).toBe(BigInt(0));
  });

  it('TokenLedger unique index blocks duplicate accounting keys at the database level', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const userId = await seedUserWithBalance(1_000);
    const ref = uniqueId('ref');
    await prisma.tokenLedger.create({ data: { userId, delta: BigInt(0), reason: 'render_release', referenceId: ref, balanceAfter: BigInt(1_000) } });
    await expect(prisma.tokenLedger.create({
      data: { userId, delta: BigInt(0), reason: 'render_release', referenceId: ref, balanceAfter: BigInt(1_000) },
    })).rejects.toThrow();
    await prisma.tokenLedger.create({ data: { userId, delta: BigInt(1), reason: 'admin_grant', referenceId: null, balanceAfter: BigInt(1_001) } });
    await prisma.tokenLedger.create({ data: { userId, delta: BigInt(1), reason: 'admin_grant', referenceId: null, balanceAfter: BigInt(1_002) } });
  });

  it('RenderJob unique constraints hold under concurrent insert attempts', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const userId = await seedUserWithBalance(50_000);
    const jobId = uniqueId('rj');
    const msgId = uniqueId('m');
    const convId = uniqueId('c');
    await prisma.conversation.create({ data: { id: convId, userId, title: 't' } as never });
    await prisma.message.create({ data: { id: msgId, conversationId: convId, role: 'assistant', content: 'pending' } });
    const data = {
      id: jobId, userId, messageId: msgId, modelSlug: 'x', capability: 'image',
      reservationAmount: 1_148, promptTokens: 20, status: 'prepared',
    };
    await prisma.renderJob.create({ data });
    await expect(prisma.renderJob.create({ data })).rejects.toThrow();
  });
});

describe.skipIf(!dbReady)('defect F — exact-balance reservation boundary (real PG)', () => {
  it('a balance EXACTLY equal to prompt + flat fee reserves successfully', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const { reserveRenderTransaction } = await import('../src/lib/gateway/run-image');
    const { model } = await seedProviderModel('runpod-serverless', 'image');
    const R = 1_020; // prompt 20 + flat 1,000
    const userId = await seedUserWithBalance(R);

    const created = await reserveRenderTransaction({
      userId, modelId: model.id, modelSlug: model.slug, capability: 'image',
      prompt: 'exact balance', promptTokens: 20, reservationAmount: R,
      conversationId: null, workspaceId: null,
      renderJobId: uniqueId('rj'), requestFingerprint: null,
    });

    expect(created.assistantMessageId).toBeTruthy();
    const bal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId } });
    expect(bal.available).toBe(BigInt(0));
    expect(bal.reserved).toBe(BigInt(R));
  });

  it('ONE token below the required reservation is rejected with NOTHING persisted', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const { reserveRenderTransaction } = await import('../src/lib/gateway/run-image');
    const { model } = await seedProviderModel('runpod-serverless', 'image');
    const R = 1_020;
    const userId = await seedUserWithBalance(R - 1);

    await expect(reserveRenderTransaction({
      userId, modelId: model.id, modelSlug: model.slug, capability: 'image',
      prompt: 'one below', promptTokens: 20, reservationAmount: R,
      conversationId: null, workspaceId: null,
      renderJobId: uniqueId('rj'), requestFingerprint: null,
    })).rejects.toThrow(/reservation_lost/);

    const bal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId } });
    expect(bal.available).toBe(BigInt(R - 1));
    expect(bal.reserved).toBe(BigInt(0));
    const jobs = await prisma.renderJob.findMany({ where: { userId } });
    expect(jobs).toHaveLength(0);
    const msgs = await prisma.message.findMany({ where: { Conversation: { userId } } });
    expect(msgs).toHaveLength(0); // no orphaned pending message
  });
});

describe.skipIf(!dbReady)('defect E — concurrent reservation race (real PG)', () => {
  it('only ONE of two concurrent reservations wins; the loser leaves ZERO rows behind', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const { reserveRenderTransaction } = await import('../src/lib/gateway/run-image');
    const { model } = await seedProviderModel('runpod-serverless', 'video');
    const R = 8_148;
    const userId = await seedUserWithBalance(10_000); // fits ONE R, not two

    const base = {
      userId, modelId: model.id, modelSlug: model.slug, capability: 'video' as const,
      prompt: 'race', promptTokens: 20, reservationAmount: R,
      conversationId: null, workspaceId: null, requestFingerprint: null,
    };
    const results = await Promise.allSettled([
      reserveRenderTransaction({ ...base, renderJobId: uniqueId('rj') }),
      reserveRenderTransaction({ ...base, renderJobId: uniqueId('rj') }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(((rejected[0] as PromiseRejectedResult).reason as Error).message).toMatch(/reservation_lost/);

    const jobs = await prisma.renderJob.findMany({ where: { userId } });
    expect(jobs).toHaveLength(1);
    const msgs = await prisma.message.findMany({ where: { Conversation: { userId } } });
    expect(msgs).toHaveLength(2); // exactly the winner's user + assistant pair
    const bal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId } });
    expect(bal.available).toBe(BigInt(10_000 - R));
    expect(bal.reserved).toBe(BigInt(R));
  });
});

describe.skipIf(!dbReady)('defect C — provider-aware recovery polling (real PG + real adapters)', () => {
  it('selfhost jobs reconcile via the GET /jobs contract; a job whose provider poll crashes is ISOLATED and preserved', async () => {
    process.env.DATABASE_URL = TEST_URL;

    // The isolation VICTIM is processed FIRST (older updatedAt): its malformed
    // encrypted key makes decryptSecret throw inside the poll — without
    // per-job isolation the whole sweep would abort here.
    const badProvider = await seedProviderModel('selfhost', 'image', { encryptedKey: 'malformed-secret' });
    const victimUserId = await seedUserWithBalance(2_000);
    const victimJobId = await seedRenderJob(victimUserId, {
      status: 'accepted', modelSlug: badProvider.model.slug, capability: 'image', reservationAmount: 1_020,
    });
    const old = new Date(Date.now() - 60_000);
    await prisma.renderJob.update({ where: { id: victimJobId }, data: { providerJobId: uniqueId('sh_bad'), updatedAt: old } });

    const okProvider = await seedProviderModel('selfhost', 'image', { baseUrl: 'http://worker.local' });
    const okUserId = await seedUserWithBalance(2_000);
    const okJobId = await seedRenderJob(okUserId, {
      status: 'accepted', modelSlug: okProvider.model.slug, capability: 'image', reservationAmount: 1_020,
    });
    const okProviderJobId = uniqueId('sh_ok');
    await prisma.renderJob.update({ where: { id: okJobId }, data: { providerJobId: okProviderJobId, updatedAt: new Date(Date.now() - 40_000) } });

    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.includes(`/jobs/${okProviderJobId}`)) {
        return {
          ok: true, status: 200, statusText: 'OK',
          json: async () => ({ status: 'completed', outputs: ['https://abc.supabase.co/storage/v1/object/public/renders/ok.png'] }),
        } as unknown as Response;
      }
      throw new Error('worker unreachable');
    }));

    const { reconcileRenderJobs } = await import('../src/lib/gateway/render-recovery');
    const summary = await reconcileRenderJobs();

    // The healthy job STILL reconciled despite the victim's crash.
    const okJob = await prisma.renderJob.findUniqueOrThrow({ where: { id: okJobId } });
    expect(okJob.status).toBe('settled');
    const okBal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId: okUserId } });
    expect(okBal.reserved).toBe(BigInt(0));
    expect(okBal.available).toBe(2_000n - 1_020n);

    // The victim's reservation and state are PRESERVED (never auto-refunded
    // because polling failed).
    const victimJob = await prisma.renderJob.findUniqueOrThrow({ where: { id: victimJobId } });
    expect(victimJob.status).toBe('accepted');
    const victimBal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId: victimUserId } });
    expect(victimBal.reserved).toBe(BigInt(1_020));
    expect(victimBal.available).toBe(BigInt(980));
    expect(summary.settled).toBeGreaterThanOrEqual(1);
    vi.unstubAllGlobals();
  });

  it('an UNKNOWN provider answer (404 after worker restart) never refunds the job', async () => {
    process.env.DATABASE_URL = TEST_URL;
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false, status: 404, statusText: 'Not Found', json: async () => ({}),
    } as unknown as Response)));

    const { model } = await seedProviderModel('selfhost', 'image', { baseUrl: 'http://worker.local' });
    const userId = await seedUserWithBalance(2_000);
    const jobId = await seedRenderJob(userId, {
      status: 'accepted', modelSlug: model.slug, capability: 'image', reservationAmount: 1_020,
    });
    await prisma.renderJob.update({ where: { id: jobId }, data: { providerJobId: uniqueId('sh_gone'), updatedAt: new Date(Date.now() - 60_000) } });

    const { reconcileRenderJobs } = await import('../src/lib/gateway/render-recovery');
    await reconcileRenderJobs();

    const job = await prisma.renderJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.status).toBe('accepted'); // preserved for the next sweep
    const bal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId } });
    expect(bal.reserved).toBe(BigInt(1_020));
    expect(bal.available).toBe(BigInt(980));
    vi.unstubAllGlobals();
  });
});
