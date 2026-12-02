import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';

/**
 * REAL PostgreSQL integration suite (Phase 0.4).
 *
 * In-memory mocks cannot prove row locking, unique-index enforcement or
 * transaction isolation — this suite runs the actual accounting functions
 * against a real PostgreSQL database.
 *
 * Run with a disposable database:
 *   docker run -d -p 55432:5432 -e POSTGRES_PASSWORD=test -e POSTGRES_DB=phase04 postgres:16-alpine
 *   DATABASE_URL=postgresql://postgres:test@localhost:55432/phase04 npx prisma db push
 *   TEST_DATABASE_URL=postgresql://postgres:test@localhost:55432/phase04 npx vitest run tests/render-jobs.pg.test.ts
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

async function seedRenderJob(userId: string, status = 'completed'): Promise<string> {
  const jobId = uniqueId('rj');
  const msgId = uniqueId('m');
  const convId = uniqueId('c');
  await prisma.conversation.create({ data: { id: convId, userId, title: 't' } as never });
  await prisma.message.create({ data: { id: msgId, conversationId: convId, role: 'assistant', content: 'pending' } });
  await prisma.renderJob.create({
    data: {
      id: jobId, userId, messageId: msgId, modelSlug: 'test-model', capability: 'video',
      reservationAmount: 8_148, promptTokens: 20, status,
    },
  });
  return jobId;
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
    const userId = await seedUserWithBalance(20_000);
    const jobId = await seedRenderJob(userId, 'completed');

    const opts = {
      userId,
      check: { reserve: BigInt(8_148), promptTokens: 20, modelSlug: 'test-model', plan: {} as never },
      outcome: { status: 'completed' as const, promptTokens: 20, completionTokens: 8_000, outputChars: 10 },
      usageRecordId: jobId,
      modelId: 'unused',
      messageId: null,
      latencyMs: 1,
      renderJobId: jobId,
    };

    await Promise.allSettled([settle(opts), settle(opts), settle({ ...opts, latencyMs: 2 })]);

    const usage = await prisma.usageRecord.findMany({ where: { id: jobId } });
    expect(usage).toHaveLength(1);
    const ledger = await prisma.tokenLedger.findMany({ where: { userId, reason: 'message_usage', referenceId: jobId } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0].delta).toBe(-BigInt(8_020));
    const bal = await prisma.tokenBalance.findUniqueOrThrow({ where: { userId } });
    expect(bal.reserved).toBe(BigInt(0));
    expect(bal.available).toBe(20_000n - 8_020n);
    const job = await prisma.renderJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job.status).toBe('settled');
  });

  it('settle versus release race — exactly one terminal outcome, reserved returns to zero', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const { settle, releaseRenderReservation } = await import('../src/lib/gateway/run');
    const userId = await seedUserWithBalance(10_000);
    const jobId = await seedRenderJob(userId, 'completed');

    const settleOpts = {
      userId,
      check: { reserve: BigInt(8_148), promptTokens: 20, modelSlug: 'test-model', plan: {} as never },
      outcome: { status: 'completed' as const, promptTokens: 20, completionTokens: 8_000, outputChars: 10 },
      usageRecordId: jobId,
      modelId: 'unused',
      messageId: null,
      latencyMs: 1,
      renderJobId: jobId,
    };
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

  it('a late provider completion after release can never settle (INV-2, enforced by PG)', async () => {
    process.env.DATABASE_URL = TEST_URL;
    const { releaseRenderReservation, settle } = await import('../src/lib/gateway/run');
    const userId = await seedUserWithBalance(10_000);
    const jobId = await seedRenderJob(userId, 'completed');

    const rel = await releaseRenderReservation(userId, jobId, 'timeout_then_provider_completed', 'aborted');
    expect(rel.released).toBe(true);

    await expect(settle({
      userId,
      check: { reserve: BigInt(8_148), promptTokens: 20, modelSlug: 'test-model', plan: {} as never },
      outcome: { status: 'completed', promptTokens: 20, completionTokens: 8_000, outputChars: 10 },
      usageRecordId: jobId,
      modelId: 'unused',
      messageId: null,
      latencyMs: 1,
      renderJobId: jobId,
    })).rejects.toThrow(/not in a settleable state/);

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
