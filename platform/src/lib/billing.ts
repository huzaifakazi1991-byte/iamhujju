import { prisma } from '@/lib/db';
import { fail, ok } from '@/lib/api';
import { creditTokensInTx } from '@/lib/gateway/run';
import { sendMail } from '@/lib/mail';
import { findTopupPack } from '@/lib/topup';

function isP2002(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

/**
 * Defect G: resolve a P2002 unique-constraint race (concurrent client verify
 * and webhook processing) idempotently. The loser re-reads the durable state:
 * the operation counts as already processed ONLY when the committed Payment
 * AND its matching TokenLedger credit (reason 'purchase', referenceId =
 * payment.id) are both present. Unrelated errors are rethrown.
 */
async function resolveCreditRace(userId: string, paymentId: string): Promise<Response | null> {
  const existing = await prisma.payment.findUnique({ where: { razorpayPaymentId: paymentId } });
  if (!existing) return null;
  const credited = await prisma.tokenLedger.findUnique({
    where: { userId_reason_referenceId: { userId, reason: 'purchase', referenceId: existing.id } },
  }).catch(() => null);
  if (!credited) return null;
  return ok({ ok: true, alreadyProcessed: true });
}

async function applyUpgrade(opts: {
  userId: string;
  planSlug: string;
  interval: 'monthly' | 'yearly';
  orderId: string;
  paymentId: string;
  amountPaise?: number;
}) {
  const { userId, planSlug, interval, orderId, paymentId, amountPaise } = opts;
  const already = await prisma.payment.findUnique({ where: { razorpayPaymentId: paymentId } });
  if (already) return ok({ ok: true, alreadyProcessed: true });

  const plan = await prisma.plan.findUnique({ where: { slug: planSlug } });
  if (!plan) return fail(404, 'Plan not available.');

  const tokens = interval === 'yearly' ? plan.monthlyTokens * 12 : plan.monthlyTokens;
  const now = new Date();
  const periodDays = interval === 'yearly' ? 365 : 30;
  const periodEnd = new Date(now.getTime() + periodDays * 24 * 3600 * 1000);

  // Defense-in-depth: the order was created server-side, but if a paid amount
  // was supplied, verify it matches the plan price before granting anything.
  if (amountPaise !== undefined) {
    const expectedInrPaise =
      interval === 'yearly'
        ? plan.priceYearlyInrPaise
        : plan.priceMonthlyInrPaise;
    if (expectedInrPaise !== null && expectedInrPaise !== undefined && amountPaise !== expectedInrPaise) {
      return fail(400, 'Payment amount does not match the plan price. No tokens were granted.');
    }
  }

  let payment;
  try {
    payment = await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          userId,
          amount: interval === 'yearly' ? (plan.priceYearlyInrPaise ?? plan.priceYearly ?? plan.priceMonthly) : (plan.priceMonthlyInrPaise ?? plan.priceMonthly),
          currency: 'inr',
          status: 'succeeded',
          stripePaymentId: `razorpay_${paymentId}`,
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
          tokensGranted: tokens,
        },
      });
      await tx.subscription.updateMany({
        where: { userId, status: { in: ['active', 'trialing'] }, Plan: { isFree: false } },
        data: { status: 'canceled' },
      });
      await tx.subscription.create({
        data: {
          userId,
          planId: plan.id,
          status: 'active',
          stripeSubscriptionId: `razorpay_sub_${orderId}`,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        },
      });
      // Phase 0.4: payment, entitlement and token credit are now ONE atomic
      // transaction — a payment can never be recorded as succeeded without its
      // tokens being credited (and vice versa).
      await creditTokensInTx(tx, userId, tokens, 'purchase', payment.id);
      return payment;
    });
  } catch (err) {
    // Defect G: concurrent verify + webhook both passed the findUnique check;
    // the unique constraint made one of them fail. Resolve idempotently.
    if (isP2002(err)) {
      const raced = await resolveCreditRace(userId, paymentId);
      if (raced) return raced;
    }
    throw err;
  }

  await sendMail({
    to: (await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }))?.email ?? '',
    subject: `Receipt — ${plan.name} plan`,
    text: `Thanks for upgrading to the ${plan.name} plan! ${tokens.toLocaleString()} tokens granted. Payment ref: ${paymentId}`,
  });
  return ok({ ok: true, granted: tokens, plan: plan.slug });
}

async function applyTopup(opts: { userId: string; packId: string; orderId: string; paymentId: string; amountPaise?: number }) {
  const { userId, packId, orderId, paymentId, amountPaise } = opts;
  const pack = findTopupPack(packId);
  if (!pack) return fail(404, 'Top-up pack not found.');

  // Defense-in-depth: verify the paid amount matches the pack price.
  if (amountPaise !== undefined && amountPaise !== pack.inrPaise) {
    return fail(400, 'Payment amount does not match the pack price. No tokens were granted.');
  }

  const already = await prisma.payment.findUnique({ where: { razorpayPaymentId: paymentId } });
  if (already) return ok({ ok: true, alreadyProcessed: true });

  // Phase 0.4: payment record + token credit are now ONE atomic transaction.
  let payment;
  try {
    payment = await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          userId,
          amount: pack.inrPaise,
          currency: 'inr',
          status: 'succeeded',
          stripePaymentId: `razorpay_${paymentId}`,
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
          tokensGranted: pack.tokens,
        },
      });
      await creditTokensInTx(tx, userId, pack.tokens, 'purchase', payment.id);
      return payment;
    });
  } catch (err) {
    // Defect G: same unique-race resolution as applyUpgrade.
    if (isP2002(err)) {
      const raced = await resolveCreditRace(userId, paymentId);
      if (raced) return raced;
    }
    throw err;
  }
  await sendMail({
    to: (await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }))?.email ?? '',
    subject: `Receipt — ${pack.name} token pack`,
    text: `Thanks for your purchase! ${pack.tokens.toLocaleString()} tokens were added to your balance. Payment ref: ${paymentId}`,
  });
  return ok({ ok: true, granted: pack.tokens, topup: pack.id });
}

export function completeFromOrderNotes(notes: Record<string, string>, orderId: string, paymentId: string, actorId: string, amountPaise?: number) {
  if (notes.userId !== actorId) return fail(403, 'This order belongs to a different account.');
  if (notes.topup) return applyTopup({ userId: actorId, packId: notes.topup, orderId, paymentId, amountPaise });
  if (!notes.planSlug) return ok({ ok: true, skipped: 'missing plan metadata' });
  const interval = notes.interval === 'yearly' ? 'yearly' : 'monthly';
  return applyUpgrade({ userId: actorId, planSlug: notes.planSlug, interval, orderId, paymentId, amountPaise });
}

export function completeFromWebhook(notes: Record<string, string>, orderId: string, paymentId: string, amountPaise?: number) {
  if (!notes.userId || (!notes.planSlug && !notes.topup)) return ok({ ok: true, skipped: 'missing metadata' });
  if (notes.topup) return applyTopup({ userId: notes.userId, packId: notes.topup, orderId, paymentId, amountPaise });
  const interval = notes.interval === 'yearly' ? 'yearly' : 'monthly';
  return applyUpgrade({ userId: notes.userId, planSlug: notes.planSlug, interval, orderId, paymentId, amountPaise });
}

/**
 * Handle a Razorpay `payment.refunded` webhook: mark the payment refunded,
 * cancel the subscription it created (plan purchases), and claw back the
 * granted tokens (floored at zero) with an append-only ledger entry.
 */
export async function refundFromWebhook(paymentId: string) {
  const payment = await prisma.payment.findUnique({ where: { razorpayPaymentId: paymentId } });
  if (!payment) return ok({ ok: true, skipped: 'unknown payment' });
  if (payment.status === 'refunded') return ok({ ok: true, alreadyProcessed: true });

  const granted = BigInt(Math.max(0, payment.tokensGranted ?? 0));

  await prisma.$transaction(async (tx) => {
    await tx.payment.update({ where: { id: payment.id }, data: { status: 'refunded' } });

    if (payment.razorpayOrderId) {
      await tx.subscription.updateMany({
        where: { userId: payment.userId, stripeSubscriptionId: `razorpay_sub_${payment.razorpayOrderId}`, status: 'active' },
        data: { status: 'canceled' },
      });
    }

    if (granted > 0) {
      const bal = await tx.tokenBalance.findUnique({ where: { userId: payment.userId } });
      if (bal) {
        const deduction = bal.available < granted ? bal.available : granted; // floor at zero
        if (deduction > 0) {
          const updated = await tx.tokenBalance.update({
            where: { userId: payment.userId },
            data: { available: { decrement: deduction } },
          });
          await tx.tokenLedger.create({
            data: {
              userId: payment.userId,
              delta: -deduction,
              reason: 'refund',
              referenceId: payment.id,
              balanceAfter: updated.available,
            },
          });
        }
      }
    }
  });

  await sendMail({
    to: (await prisma.user.findUnique({ where: { id: payment.userId }, select: { email: true } }))?.email ?? '',
    subject: 'Refund processed',
    text: `Your payment ${paymentId} has been refunded. Any unused tokens from that purchase (up to ${granted.toLocaleString()}) have been removed from your balance.`,
  });
  return ok({ ok: true, refunded: true, tokensClawedBack: Number(granted) });
}
