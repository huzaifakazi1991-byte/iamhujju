import { beforeEach, describe, expect, it, vi } from 'vitest';

// In-memory Prisma mock: proves call-order and idempotency logic of payment
// completion. Database-level uniqueness is additionally covered by the
// unique constraints in the schema (verified in the PG suite where available).

const tx = {
  payment: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  subscription: { updateMany: vi.fn(), create: vi.fn() },
  tokenBalance: { upsert: vi.fn(), findUniqueOrThrow: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  tokenLedger: { create: vi.fn() },
};
const db = {
  payment: { findUnique: vi.fn(), findFirst: vi.fn() },
  plan: { findUnique: vi.fn() },
  user: { findUnique: vi.fn().mockResolvedValue({ email: 'x@y.z' }) },
  webhookEvent: { findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  tokenBalance: { findUnique: vi.fn() },
  subscription: { findFirst: vi.fn() },
  $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
};

vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/mail', () => ({ sendMail: vi.fn().mockResolvedValue(undefined) }));

const PACK = { id: 'starter', name: 'Starter', inrPaise: 49_900, tokens: 200_000 };

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ email: 'x@y.z' });
  tx.tokenBalance.findUniqueOrThrow.mockResolvedValue({ available: BigInt(PACK.tokens) });
});

describe('applyTopup (via completeFromOrderNotes) — exactly-once credit', () => {
  it('credits tokens INSIDE the same transaction that records the payment', async () => {
    const { completeFromOrderNotes } = await import('../src/lib/billing');
    db.payment.findUnique.mockResolvedValueOnce(null);
    tx.payment.create.mockResolvedValueOnce({ id: 'pay_1', id2: undefined });
    tx.payment.create.mockImplementationOnce(async (args: { data: Record<string, unknown> }) => {
      return { id: 'pay_1', ...args.data };
    });

    const result = await completeFromOrderNotes(
      { userId: 'u1', topup: 'starter' }, 'order_1', 'pay_razor_1', 'u1', PACK.inrPaise,
    );

    expect(result.ok).toBe(true);
    // payment.create and tokenBalance.upsert ran against the SAME tx client
    expect(tx.payment.create).toHaveBeenCalledTimes(1);
    expect(tx.tokenBalance.upsert).toHaveBeenCalledTimes(1);
    expect(tx.tokenLedger.create).toHaveBeenCalledTimes(1);
    expect(tx.tokenLedger.create.mock.calls[0][0].data.reason).toBe('purchase');
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it('a duplicate payment id is a no-op (alreadyProcessed), no second credit', async () => {
    const { completeFromOrderNotes } = await import('../src/lib/billing');
    db.payment.findUnique.mockResolvedValueOnce({ id: 'pay_1' });

    const res = await completeFromOrderNotes(
      { userId: 'u1', topup: 'starter' }, 'order_1', 'pay_razor_1', 'u1', PACK.inrPaise,
    );
    const body = await (res as Response).json();

    expect(body).toMatchObject({ ok: true, alreadyProcessed: true });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(tx.tokenBalance.upsert).not.toHaveBeenCalled();
  });

  it('an amount mismatch grants NOTHING', async () => {
    const { completeFromOrderNotes } = await import('../src/lib/billing');

    const result = await completeFromOrderNotes(
      { userId: 'u1', topup: 'starter' }, 'order_1', 'pay_razor_2', 'u1', PACK.inrPaise - 1,
    );

    expect(result.ok).toBe(false);
    expect(tx.payment.create).not.toHaveBeenCalled();
    expect(tx.tokenBalance.upsert).not.toHaveBeenCalled();
  });
});

describe('applyUpgrade — payment, entitlement and credit are atomic', () => {
  it('subscription activation and token credit happen in one transaction', async () => {
    const { completeFromOrderNotes } = await import('../src/lib/billing');
    db.plan.findUnique.mockResolvedValueOnce({
      id: 'plan_pro', slug: 'pro', name: 'Pro', isFree: false,
      priceMonthly: 129_900, priceYearly: 1_402_900, priceMonthlyInrPaise: 129_900, priceYearlyInrPaise: 1_402_900,
      monthlyTokens: 4_000_000, dailyTokens: 200_000,
    });
    db.payment.findUnique.mockResolvedValueOnce(null);
    tx.payment.create.mockResolvedValueOnce({ id: 'pay_2' });

    const result = await completeFromOrderNotes(
      { userId: 'u1', planSlug: 'pro', interval: 'monthly' }, 'order_2', 'pay_razor_3', 'u1', 129_900,
    );

    expect(result.ok).toBe(true);
    expect(tx.subscription.create).toHaveBeenCalledTimes(1);
    expect(tx.tokenBalance.upsert).toHaveBeenCalledTimes(1);
    expect(tx.tokenLedger.create.mock.calls[0][0].data.delta).toBe(BigInt(4_000_000));
    expect(tx.payment.create).toHaveBeenCalledTimes(1);
  });
});

describe('refundFromWebhook — idempotent clawback', () => {
  it('a second refund event is a no-op', async () => {
    const { refundFromWebhook } = await import('../src/lib/billing');
    // First call: payment exists, not yet refunded, balance available
    db.payment.findUnique.mockResolvedValueOnce({
      id: 'pay_1', userId: 'u1', status: 'succeeded', tokensGranted: PACK.tokens, razorpayOrderId: 'order_1',
    });
    tx.tokenBalance.findUnique.mockResolvedValueOnce({ available: BigInt(50_000) });
    tx.payment.update.mockResolvedValueOnce({});
    tx.tokenBalance.update.mockResolvedValueOnce({ available: BigInt(0) });

    const first = await (await refundFromWebhook('pay_razor_1')) as Response;
    expect((await first.json())).toMatchObject({ ok: true, refunded: true });
    expect(tx.tokenBalance.update).toHaveBeenCalledTimes(1);

    // Second event for the same payment
    db.payment.findUnique.mockResolvedValueOnce({
      id: 'pay_1', userId: 'u1', status: 'refunded', tokensGranted: PACK.tokens, razorpayOrderId: 'order_1',
    });
    const second = await (await refundFromWebhook('pay_razor_1')) as Response;
    expect((await second.json())).toMatchObject({ ok: true, alreadyProcessed: true });
  });
});
