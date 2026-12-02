import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { fail, ok } from '@/lib/api';
import { fetchOrder, verifyWebhookSignature } from '@/lib/razorpay';
import { completeFromWebhook, refundFromWebhook } from '@/lib/billing';

type RazorpayWebhook = {
  event: string;
  payload?: {
    payment?: { entity?: { id?: string; order_id?: string; payment_id?: string } };
    refund?: { entity?: { id?: string; payment_id?: string; amount?: number } };
  };
};

export async function POST(req: Request) {
  const signature = req.headers.get('x-razorpay-signature');
  const raw = await req.text();
  if (!env.razorpayWebhookSecret || !signature) return fail(400, 'Webhook not configured.');
  if (!verifyWebhookSignature(raw, signature)) return fail(400, 'Webhook signature verification failed.');

  let event: RazorpayWebhook;
  try {
    event = JSON.parse(raw) as RazorpayWebhook;
  } catch {
    return fail(400, 'Invalid webhook payload.');
  }
  const eventId = req.headers.get('x-razorpay-event-id') ?? `${event.event}:${event.payload?.payment?.entity?.payment_id ?? ''}`;
  // Phase 0.4: the event row is created with processedAt NULL and only marked
  // processed AFTER the business operation durably completes. A replay of an
  // unprocessed event re-runs the operation (idempotent via the Payment
  // unique constraint) instead of being dropped as "already seen" — this is
  // the recovery path when crediting previously failed mid-webhook.
  const already = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
  if (already && already.processedAt) return ok({ ok: true, replay: true });
  if (!already) {
    await prisma.webhookEvent.create({ data: { id: eventId, type: event.event, processedAt: null } }).catch(() => undefined);
  }

  const markProcessed = async () => {
    await prisma.webhookEvent.updateMany({ where: { id: eventId, processedAt: null }, data: { processedAt: new Date() } }).catch(() => undefined);
  };

  if (event.event === 'payment.captured') {
    const payment = event.payload?.payment?.entity;
    if (!payment?.order_id || !payment.id) return ok({ ok: true, skipped: 'missing payment reference' });
    try {
      const order = await fetchOrder(payment.order_id);
      const result = await completeFromWebhook(order.notes ?? {}, payment.order_id, payment.id, order.amount);
      await markProcessed();
      return result;
    } catch (err) {
      // Do NOT swallow: return 5xx so Razorpay retries and the unprocessed
      // event row lets the retry (or the client verify call) complete the
      // credit. Previously this returned 200 and the payment was lost.
      console.error('[razorpay-webhook] payment.captured processing failed — leaving event unprocessed for retry', err);
      return fail(500, 'Payment captured but crediting failed; the event will be retried.');
    }
  }

  // Razorpay's refund events live under the `refund.*` family (Stripe-style
  // `payment.refunded` does not exist in Razorpay). `refund.processed` fires
  // when the money has actually gone back to the customer — that is the safe
  // point to claw back tokens (a merely-created refund can still fail).
  if (event.event === 'refund.processed') {
    const refund = event.payload?.refund?.entity;
    if (!refund?.payment_id) return ok({ ok: true, skipped: 'missing refund payment reference' });
    const result = await refundFromWebhook(refund.payment_id);
    await markProcessed();
    return result;
  }

  // Defensive: in case Razorpay ever emits a payment-level refund event.
  if (event.event === 'payment.refunded') {
    const payment = event.payload?.payment?.entity;
    if (!payment?.id) return ok({ ok: true, skipped: 'missing payment reference' });
    // Defect G: the refund business operation must complete before the event
    // is marked processed — a replay then re-runs the idempotent clawback
    // instead of being dropped while the clawback never happened.
    const result = await refundFromWebhook(payment.id);
    await markProcessed();
    return result;
  }
  return ok({ ok: true, ignored: event.event });
}
