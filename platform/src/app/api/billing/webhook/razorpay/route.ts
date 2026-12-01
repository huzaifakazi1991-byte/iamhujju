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
  const already = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
  if (already) return ok({ ok: true, replay: true });
  await prisma.webhookEvent.create({ data: { id: eventId, type: event.event } }).catch(() => undefined);

  if (event.event === 'payment.captured') {
    const payment = event.payload?.payment?.entity;
    if (!payment?.order_id || !payment.id) return ok({ ok: true, skipped: 'missing payment reference' });
    try {
      const order = await fetchOrder(payment.order_id);
      return await completeFromWebhook(order.notes ?? {}, payment.order_id, payment.id, order.amount);
    } catch {
      return ok({ ok: true, skipped: 'order lookup failed' });
    }
  }

  // Razorpay's refund events live under the `refund.*` family (Stripe-style
  // `payment.refunded` does not exist in Razorpay). `refund.processed` fires
  // when the money has actually gone back to the customer — that is the safe
  // point to claw back tokens (a merely-created refund can still fail).
  if (event.event === 'refund.processed') {
    const refund = event.payload?.refund?.entity;
    if (!refund?.payment_id) return ok({ ok: true, skipped: 'missing refund payment reference' });
    return await refundFromWebhook(refund.payment_id);
  }

  // Defensive: in case Razorpay ever emits a payment-level refund event.
  if (event.event === 'payment.refunded') {
    const payment = event.payload?.payment?.entity;
    if (!payment?.id) return ok({ ok: true, skipped: 'missing payment reference' });
    return await refundFromWebhook(payment.id);
  }
  return ok({ ok: true, ignored: event.event });
}
