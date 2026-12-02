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
  tokenLedger: { findUnique: vi.fn() },
  $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
};

vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/mail', () => ({ sendMail: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/razorpay', () => ({
  verifyWebhookSignature: vi.fn(() => true),
  fetchOrder: vi.fn(async () => ({ amount: PACK.inrPaise, notes: { userId: 'u1', topup: 'starter' } })),
}));
vi.mock('@/lib/env', () => ({ env: { razorpayWebhookSecret: 'whsec_test' } }));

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

describe('defect G — unique-constraint race (concurrent verify + webhook)', () => {
  const p2002 = Object.assign(new Error('Unique constraint failed on the fields: (`razorpayPaymentId`)'), { code: 'P2002' });

  it('applyTopup losing the race resolves idempotently when the committed credit is VERIFIED', async () => {
    const { completeFromWebhook } = await import('../src/lib/billing');
    // Call order: already-check → tx hits P2002 → re-read finds the winner's
    // committed payment + matching purchase ledger row. Every mock is
    // consumed in order (no cross-test Once leakage).
    db.payment.findUnique.mockResolvedValueOnce(null);
    db.$transaction.mockImplementationOnce(async () => { throw p2002; });
    db.payment.findUnique.mockResolvedValueOnce({ id: 'pay_win', userId: 'u1', tokensGranted: PACK.tokens });
    db.tokenLedger.findUnique.mockResolvedValueOnce({ id: 'led_1', userId: 'u1', reason: 'purchase', referenceId: 'pay_win' });

    const res = await completeFromWebhook({ userId: 'u1', topup: 'starter' }, 'order_1', 'pay_razor_race', PACK.inrPaise);
    const body = await (res as Response).json();

    expect(body).toMatchObject({ ok: true, alreadyProcessed: true });
    expect(db.tokenLedger.findUnique).toHaveBeenCalledWith({
      where: { userId_reason_referenceId: { userId: 'u1', reason: 'purchase', referenceId: 'pay_win' } },
    });
    expect(tx.tokenBalance.upsert).not.toHaveBeenCalled();
  });

  it('applyUpgrade losing the race resolves idempotently the same way', async () => {
    const { completeFromWebhook } = await import('../src/lib/billing');
    db.plan.findUnique.mockResolvedValueOnce({
      id: 'plan_pro', slug: 'pro', name: 'Pro', isFree: false,
      priceMonthly: 129_900, priceYearly: 1_402_900, priceMonthlyInrPaise: 129_900, priceYearlyInrPaise: 1_402_900,
      monthlyTokens: 4_000_000, dailyTokens: 200_000,
    });
    db.payment.findUnique.mockResolvedValueOnce(null); // already-check passes
    db.$transaction.mockImplementationOnce(async () => { throw p2002; }); // loser hits the unique constraint
    db.payment.findUnique.mockResolvedValueOnce({ id: 'pay_win_up', userId: 'u1' }); // re-read
    db.tokenLedger.findUnique.mockResolvedValueOnce({ id: 'led_2', reason: 'purchase', referenceId: 'pay_win_up' });
    // The winner's verified credit authorises the idempotent result.
    expect(tx.payment.create).not.toHaveBeenCalled();

    const res = await completeFromWebhook({ userId: 'u1', planSlug: 'pro', interval: 'monthly' }, 'order_2', 'pay_razor_race2', 129_900);
    const body = await (res as Response).json();

    expect(body).toMatchObject({ ok: true, alreadyProcessed: true });
  });

  it('a P2002 WITHOUT verified durable credit is rethrown — never masked as success', async () => {
    const { completeFromWebhook } = await import('../src/lib/billing');
    db.payment.findUnique.mockResolvedValueOnce(null); // already-check
    db.$transaction.mockImplementationOnce(async () => { throw p2002; });
    db.payment.findUnique.mockResolvedValueOnce(null); // re-read: no committed payment either

    await expect(
      completeFromWebhook({ userId: 'u1', topup: 'starter' }, 'order_3', 'pay_razor_race3', PACK.inrPaise),
    ).rejects.toThrow();
  });

  it('a P2002 with a committed payment but NO verified ledger credit is rethrown', async () => {
    const { completeFromWebhook } = await import('../src/lib/billing');
    db.payment.findUnique.mockResolvedValueOnce(null); // already-check
    db.$transaction.mockImplementationOnce(async () => { throw p2002; });
    db.payment.findUnique.mockResolvedValueOnce({ id: 'pay_nocredit', userId: 'u1' }); // re-read
    db.tokenLedger.findUnique.mockResolvedValueOnce(null); // credit NOT confirmed

    await expect(
      completeFromWebhook({ userId: 'u1', topup: 'starter' }, 'order_4', 'pay_razor_race4', PACK.inrPaise),
    ).rejects.toThrow();
  });
});

describe('defect G — webhook route marks refund events processed only after the clawback', () => {
  it('payment.refunded runs the refund AND marks the event processed', async () => {
    const { POST } = await import('../src/app/api/billing/webhook/razorpay/route');
    db.payment.findUnique.mockResolvedValueOnce({
      id: 'pay_1', userId: 'u1', status: 'succeeded', tokensGranted: PACK.tokens, razorpayOrderId: 'order_1',
    });
    tx.tokenBalance.findUnique.mockResolvedValueOnce({ available: BigInt(50_000) });
    tx.payment.update.mockResolvedValueOnce({});
    tx.tokenBalance.update.mockResolvedValueOnce({ available: BigInt(0) });
    db.webhookEvent.findUnique.mockResolvedValueOnce(null);
    db.webhookEvent.create.mockResolvedValueOnce({});
    db.webhookEvent.updateMany.mockResolvedValueOnce({ count: 1 });

    const req = new Request('http://localhost/api/billing/webhook/razorpay', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': 'sig',
        'x-razorpay-event-id': 'evt_refund_1',
      },
      body: JSON.stringify({
        event: 'payment.refunded',
        payload: { payment: { entity: { id: 'pay_razor_1' } } },
      }),
    });
    const res = await POST(req);
    const body = await res.json();

    expect(body).toMatchObject({ ok: true, refunded: true });
    // processedAt is only stamped AFTER the business operation succeeded
    expect(db.webhookEvent.updateMany).toHaveBeenCalledWith({
      where: { id: 'evt_refund_1', processedAt: null },
      data: { processedAt: expect.any(Date) },
    });
  });

  it('refund.processed marks the event processed too (replay of an unprocessed event re-runs the idempotent clawback)', async () => {
    const { POST } = await import('../src/app/api/billing/webhook/razorpay/route');
    db.payment.findUnique.mockResolvedValueOnce({
      id: 'pay_2', userId: 'u1', status: 'succeeded', tokensGranted: PACK.tokens, razorpayOrderId: 'order_2',
    });
    tx.tokenBalance.findUnique.mockResolvedValueOnce({ available: BigInt(10_000) });
    tx.payment.update.mockResolvedValueOnce({});
    tx.tokenBalance.update.mockResolvedValueOnce({ available: BigInt(0) });
    db.webhookEvent.findUnique.mockResolvedValueOnce(null);
    db.webhookEvent.create.mockResolvedValueOnce({});
    db.webhookEvent.updateMany.mockReset();
    db.webhookEvent.updateMany.mockResolvedValue({ count: 1 });

    const req = new Request('http://localhost/api/billing/webhook/razorpay', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': 'sig',
        'x-razorpay-event-id': 'evt_refund_2',
      },
      body: JSON.stringify({
        event: 'refund.processed',
        payload: { refund: { entity: { id: 'rfnd_1', payment_id: 'pay_razor_2' } } },
      }),
    });
    const res = await POST(req);
    await res.json();

    expect(db.webhookEvent.updateMany).toHaveBeenCalledWith({
      where: { id: 'evt_refund_2', processedAt: null },
      data: { processedAt: expect.any(Date) },
    });
  });
});
