import { beforeEach, describe, expect, it, vi } from 'vitest';

// In-memory Prisma mock. These tests prove the CALL-ORDER and CAS logic of the
// accounting functions; they do NOT prove PostgreSQL locking behaviour (see
// render-jobs.pg.test.ts for the real-database suite, run when a PG is available).

const tx = {
  renderJob: { updateMany: vi.fn(), findUnique: vi.fn() },
  usageRecord: { create: vi.fn(), findUnique: vi.fn() },
  tokenBalance: { updateMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn() },
  tokenLedger: { create: vi.fn() },
  rateLimit: { upsert: vi.fn().mockResolvedValue({}) },
};
const db = {
  renderJob: { findUnique: vi.fn() },
  usageRecord: { findUnique: vi.fn() },
  model: { findUnique: vi.fn().mockResolvedValue(null) },
  tokenBalance: { findUnique: vi.fn() },
  $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
};

vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn() }));

const JOB_ID = 'ur_test_job_1';
const USER = 'user_1';
const RESERVE = 8_148;

function jobRow(status: string) {
  return {
    id: JOB_ID, userId: USER, messageId: 'msg_1', modelSlug: 'wan-2.2-t2v', capability: 'video',
    providerJobId: 'rp_1', reservationAmount: RESERVE, promptTokens: 20, status,
    resultUrl: null, storageKey: null, messageDelivered: false, errorReason: null,
    settledAt: null, createdAt: new Date(), updatedAt: new Date(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  tx.rateLimit.upsert.mockResolvedValue({});
  tx.tokenLedger.create.mockResolvedValue({});
  tx.usageRecord.create.mockResolvedValue({});
});

describe('settle() render path — exactly-once via terminal CAS', () => {
  it('claims, creates ONE UsageRecord (id = jobId), returns the unused reservation, writes ONE ledger row', async () => {
    const { settle } = await import('../src/lib/gateway/run');
    tx.renderJob.updateMany.mockResolvedValueOnce({ count: 1 });
    tx.tokenBalance.findUnique.mockResolvedValue({ available: BigInt(1_852), reserved: BigInt(RESERVE) });
    db.renderJob.findUnique.mockResolvedValue(jobRow('completed'));

    await settle({
      userId: USER,
      check: { reserve: BigInt(RESERVE), promptTokens: 20, modelSlug: 'wan-2.2-t2v', plan: {} as never },
      outcome: { status: 'completed', promptTokens: 20, completionTokens: 8_000, outputChars: 10 },
      usageRecordId: JOB_ID,
      modelId: 'model_1',
      messageId: 'msg_1',
      latencyMs: 100,
      renderJobId: JOB_ID,
      resultUrl: 'https://x.supabase.co/storage/v1/object/public/b/k.mp4',
    });

    // CAS claim targeted the settleable states
    expect(tx.renderJob.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.renderJob.updateMany.mock.calls[0][0].where.status.in).toContain('completed');
    expect(tx.renderJob.updateMany.mock.calls[0][0].data.status).toBe('settled');
    // UsageRecord created WITH the job id (PK idempotency backstop)
    expect(tx.usageRecord.create.mock.calls[0][0].data.id).toBe(JOB_ID);
    expect(tx.usageRecord.create).toHaveBeenCalledTimes(1);
    // Balance: reserved -= R, available += (R - charge); charge = 8,020 → release 128
    expect(tx.tokenBalance.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.tokenBalance.updateMany.mock.calls[0][0].data).toEqual({
      reserved: { decrement: BigInt(RESERVE) }, available: { increment: BigInt(128) },
    });
    // Ledger exactly once
    expect(tx.tokenLedger.create).toHaveBeenCalledTimes(1);
    expect(tx.tokenLedger.create.mock.calls[0][0].data.delta).toBe(-BigInt(8_020));
  });

  it('a commit-ack-loss retry (CAS matches 0 rows) reads the committed outcome and writes NOTHING', async () => {
    const { settle } = await import('../src/lib/gateway/run');
    tx.renderJob.updateMany.mockResolvedValueOnce({ count: 0 });
    // The CAS had actually COMMITTED before the ack was lost: the durable job
    // status is 'settled' — that is what authorises the idempotent success.
    db.renderJob.findUnique.mockResolvedValueOnce(jobRow('settled'));
    db.usageRecord.findUnique.mockResolvedValueOnce({ id: JOB_ID, totalTokens: 8_020 });

    await settle({
      userId: USER,
      check: { reserve: BigInt(RESERVE), promptTokens: 20, modelSlug: 'wan-2.2-t2v', plan: {} as never },
      outcome: { status: 'completed', promptTokens: 20, completionTokens: 8_000, outputChars: 10 },
      usageRecordId: JOB_ID,
      modelId: 'model_1',
      messageId: 'msg_1',
      latencyMs: 100,
      renderJobId: JOB_ID,
    });

    expect(tx.usageRecord.create).not.toHaveBeenCalled();
    expect(tx.tokenBalance.updateMany).not.toHaveBeenCalled();
    expect(tx.tokenLedger.create).not.toHaveBeenCalled();
  });

  it('a CAS loss with NO committed UsageRecord is a hard error (never silently dropped)', async () => {
    const { settle } = await import('../src/lib/gateway/run');
    tx.renderJob.updateMany.mockResolvedValueOnce({ count: 0 });
    db.usageRecord.findUnique.mockResolvedValueOnce(null);

    await expect(settle({
      userId: USER,
      check: { reserve: BigInt(RESERVE), promptTokens: 20, modelSlug: 'wan-2.2-t2v', plan: {} as never },
      outcome: { status: 'completed', promptTokens: 20, completionTokens: 8_000, outputChars: 10 },
      usageRecordId: JOB_ID,
      modelId: 'model_1',
      messageId: 'msg_1',
      latencyMs: 100,
      renderJobId: JOB_ID,
    })).rejects.toThrow(/not in a settleable state/);
    expect(tx.tokenBalance.updateMany).not.toHaveBeenCalled();
  });

  it('clamps overage to the reservation and flags it — no silent extra charge', async () => {
    const { settle } = await import('../src/lib/gateway/run');
    tx.renderJob.updateMany.mockResolvedValueOnce({ count: 1 });
    tx.tokenBalance.findUnique.mockResolvedValue({ available: BigInt(0), reserved: BigInt(RESERVE) });

    await settle({
      userId: USER,
      check: { reserve: BigInt(RESERVE), promptTokens: 20, modelSlug: 'wan-2.2-t2v', plan: {} as never },
      outcome: { status: 'completed', promptTokens: 20, completionTokens: 8_980, outputChars: 10 },
      usageRecordId: JOB_ID,
      modelId: 'model_1',
      messageId: 'msg_1',
      latencyMs: 100,
      renderJobId: JOB_ID,
    });

    const claimData = tx.renderJob.updateMany.mock.calls[0][0].data;
    expect(claimData.errorReason).toBe('charge_clamped_to_reservation');
    // available increment = R - R = 0; ledger delta = -R (never below reservation)
    expect(tx.tokenBalance.updateMany.mock.calls[0][0].data.available).toEqual({ increment: BigInt(0) });
    expect(tx.tokenLedger.create.mock.calls[0][0].data.delta).toBe(-BigInt(RESERVE));
  });
});

describe('defect A — settle authority is the durable RenderJob status', () => {
  // Hermetic per-test mock state: vitest's clearAllMocks does NOT clear queued
  // Once implementations, so each test resets the mocks it drives explicitly.
  beforeEach(() => {
    db.renderJob.findUnique.mockReset();
    db.usageRecord.findUnique.mockReset();
    tx.renderJob.updateMany.mockReset();
    tx.renderJob.updateMany.mockResolvedValue({ count: 0 });
    tx.tokenBalance.updateMany.mockReset();
    tx.tokenLedger.create.mockReset();
    tx.usageRecord.create.mockReset();
    db.model.findUnique.mockReset();
    db.model.findUnique.mockResolvedValue(null);
  });

  const settleOpts = {
    userId: USER,
    check: { reserve: BigInt(RESERVE), promptTokens: 20, modelSlug: 'wan-2.2-t2v', plan: {} as never },
    outcome: { status: 'completed' as const, promptTokens: 20, completionTokens: 8_000, outputChars: 10 },
    usageRecordId: JOB_ID,
    modelId: 'model_1',
    messageId: 'msg_1',
    latencyMs: 100,
    renderJobId: JOB_ID,
  };

  it('a settle whose CAS lost to a RELEASE throws — the release-created parity UsageRecord is NOT mistaken for a committed settlement', async () => {
    const { settle } = await import('../src/lib/gateway/run');
    tx.renderJob.updateMany.mockResolvedValueOnce({ count: 0 });
    // Exactly the Antigravity reproduction: release ran first, so the parity
    // UsageRecord EXISTS — but the job is 'released', and that is authoritative.
    db.renderJob.findUnique.mockResolvedValueOnce(jobRow('released'));
    db.usageRecord.findUnique.mockResolvedValueOnce({ id: JOB_ID, status: 'error', totalTokens: 0 });

    await expect(settle(settleOpts)).rejects.toThrow(/not in a settleable state/);
    expect(tx.tokenBalance.updateMany).not.toHaveBeenCalled();
    expect(tx.tokenLedger.create).not.toHaveBeenCalled();
  });

  it('a settle whose CAS lost to completed_late / needs_review throws as well', async () => {
    const { settle } = await import('../src/lib/gateway/run');
    for (const status of ['completed_late', 'needs_review', 'failed_provider', 'prepared']) {
      db.renderJob.findUnique.mockReset();
      db.usageRecord.findUnique.mockReset();
      db.renderJob.findUnique.mockResolvedValueOnce(jobRow(status));
      db.usageRecord.findUnique.mockResolvedValue({ id: JOB_ID, status: 'error', totalTokens: 0 });
      await expect(settle(settleOpts)).rejects.toThrow(/not in a settleable state/);
      expect(tx.tokenBalance.updateMany).not.toHaveBeenCalled();
    }
  });

  it('a DUPLICATE settlement (job already settled + committed UsageRecord verified) is an idempotent success with ZERO writes', async () => {
    const { settle } = await import('../src/lib/gateway/run');
    tx.renderJob.updateMany.mockResolvedValueOnce({ count: 0 });
    db.renderJob.findUnique.mockResolvedValueOnce(jobRow('settled'));
    db.usageRecord.findUnique.mockResolvedValueOnce({ id: JOB_ID, status: 'completed', totalTokens: 8_020 });

    await expect(settle(settleOpts)).resolves.toBeUndefined();
    expect(tx.usageRecord.create).not.toHaveBeenCalled();
    expect(tx.tokenBalance.updateMany).not.toHaveBeenCalled();
    expect(tx.tokenLedger.create).not.toHaveBeenCalled();
  });

  it('a commit-ack-loss retry (job settled but UsageRecord missing) is a hard error, never a silent success', async () => {
    const { settle } = await import('../src/lib/gateway/run');
    tx.renderJob.updateMany.mockResolvedValueOnce({ count: 0 });
    db.renderJob.findUnique.mockResolvedValueOnce(jobRow('settled'));
    db.usageRecord.findUnique.mockResolvedValueOnce(null);

    await expect(settle(settleOpts)).rejects.toThrow(/no committed UsageRecord/);
    expect(tx.tokenBalance.updateMany).not.toHaveBeenCalled();
  });

  it('a CAS loss with a missing RenderJob row throws (status=missing)', async () => {
    const { settle } = await import('../src/lib/gateway/run');
    tx.renderJob.updateMany.mockResolvedValueOnce({ count: 0 });
    db.renderJob.findUnique.mockResolvedValueOnce(null);

    await expect(settle(settleOpts)).rejects.toThrow(/status=missing/);
  });
});

describe('releaseRenderReservation — exactly-once refund of the FULL reservation', () => {
  it('releases the full reservation and records one ledger row + parity UsageRecord', async () => {
    const { releaseRenderReservation } = await import('../src/lib/gateway/run');
    db.renderJob.findUnique.mockResolvedValueOnce(jobRow('failed_provider'));
    tx.renderJob.updateMany.mockResolvedValueOnce({ count: 1 });
    tx.usageRecord.findUnique.mockResolvedValueOnce(null);
    tx.tokenBalance.findUnique.mockResolvedValue({ available: BigInt(1_852), reserved: BigInt(RESERVE) });

    const result = await releaseRenderReservation(USER, JOB_ID, 'provider_failed: boom', 'error');

    expect(result).toEqual({ released: true, reason: 'ok' });
    expect(tx.renderJob.updateMany.mock.calls[0][0].data.status).toBe('released');
    expect(tx.usageRecord.create).toHaveBeenCalledTimes(1);
    expect(tx.tokenBalance.updateMany.mock.calls[0][0].data).toEqual({
      reserved: { decrement: BigInt(RESERVE) }, available: { increment: BigInt(RESERVE) },
    });
    expect(tx.tokenLedger.create).toHaveBeenCalledTimes(1);
    expect(tx.tokenLedger.create.mock.calls[0][0].data.reason).toBe('render_release');
  });

  it('a second release (CAS matches 0 rows) mutates NOTHING', async () => {
    const { releaseRenderReservation } = await import('../src/lib/gateway/run');
    db.renderJob.findUnique.mockResolvedValueOnce(jobRow('released'));
    tx.renderJob.updateMany.mockResolvedValueOnce({ count: 0 });

    const result = await releaseRenderReservation(USER, JOB_ID, 'double_release_attempt', 'error');

    expect(result).toEqual({ released: false, reason: 'already_terminal' });
    expect(tx.tokenBalance.updateMany).not.toHaveBeenCalled();
    expect(tx.tokenLedger.create).not.toHaveBeenCalled();
    expect(tx.usageRecord.create).not.toHaveBeenCalled();
  });
});

describe('chat settle — no settlement(null) fallback, floored true-up', () => {
  it('retries with the SAME key; a unique-violation on retry is treated as already-settled', async () => {
    const { settle } = await import('../src/lib/gateway/run');
    let calls = 0;
    const p2002 = Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
    db.$transaction.mockImplementation(async (fn: (t: typeof tx) => Promise<unknown>) => {
      calls++;
      // Attempt 1 "commits" (callback resolved) but the client then observably
      // fails (commit-ack loss). Attempt 2 re-runs identically and fails the
      // same way — the unique violation is absorbed and settle() resolves.
      return fn(tx).then(() => { throw p2002; });
    });
    tx.tokenBalance.findUnique.mockResolvedValue({ available: BigInt(500), reserved: BigInt(148) });

    await expect(settle({
      userId: USER,
      check: { reserve: BigInt(148), promptTokens: 20, modelSlug: 'gemini', plan: {} as never },
      outcome: { status: 'completed', promptTokens: 20, completionTokens: 30, outputChars: 10 },
      usageRecordId: 'ur_chat_1',
      modelId: 'model_1',
      messageId: 'msg_1',
      latencyMs: 10,
    })).resolves.toBeUndefined();

    expect(calls).toBe(2); // retried once with IDENTICAL args — never settlement(null)
  });

  it('floors the completion true-up at zero available — no negative balance', async () => {
    const { settle } = await import('../src/lib/gateway/run');
    db.$transaction.mockImplementation(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx));
    // available at true-up time is 0 → decrement must be skipped
    tx.tokenBalance.findUnique
      .mockResolvedValueOnce({ available: BigInt(0), reserved: BigInt(148) }) // inside true-up read
      .mockResolvedValueOnce({ available: BigInt(0), reserved: BigInt(0) }); // balanceAfter read

    await settle({
      userId: USER,
      check: { reserve: BigInt(148), promptTokens: 20, modelSlug: 'gemini', plan: {} as never },
      outcome: { status: 'completed', promptTokens: 20, completionTokens: 5_000, outputChars: 10 },
      usageRecordId: 'ur_chat_2',
      modelId: 'model_1',
      messageId: 'msg_1',
      latencyMs: 10,
    });

    // no available decrement beyond zero
    const decrements = tx.tokenBalance.updateMany.mock.calls.filter((c) => c[0].data.available?.decrement !== undefined);
    expect(decrements).toHaveLength(0);
  });
});
