import { env } from '@/lib/env';

export const dynamic = 'force-static';

export function GET() {
  const base = env.appUrl;
  const body = `# IamHujju

> Unified AI gateway for chat, image, and video — one API across multiple providers, operated from India by Huzaifa Kazi. OpenAI-compatible chat API with streaming and multi-provider fallback, plus image and video generation on dedicated GPUs. Prepaid token billing in INR (Razorpay) or USD (Stripe); failed renders are refunded automatically.

## What IamHujju offers
- Chat: OpenAI-compatible ${base}/api/v1/chat/completions with streaming (SSE) and automatic provider fallback.
- Images: text-to-image on own GPUs (e.g. FLUX.1 Schnell) — flat 1,000 tokens per successful render.
- Video: text/image-to-video (e.g. Wan 2.2) — flat 8,000 tokens per successful render.
- Upstream providers: Google Gemini, and upstream inference providers such as fal.ai for additional media models.

## Authentication
- Bearer API keys: create at ${base}/keys. Keys are stored only as SHA-256 hashes and displayed once at creation.

## Pricing
- Chat: per-token (input + output as reported for the request), settled exactly once against a prepaid balance.
- Images: flat 1,000 tokens each. Videos: flat 8,000 tokens each. Failed renders cost nothing.
- Plans (INR): Free ₹0, Pro ₹1,299/month, Business ₹8,999/month; one-time top-up packs from ₹499. USD billing via Stripe.

## Key pages
- Models and live status: ${base}/models
- Pricing: ${base}/pricing
- Documentation: ${base}/docs
- Interactive API reference: ${base}/docs/api
- Product overview: ${base}/product
- System status: ${base}/status
- Security: ${base}/security
- Acceptable use: ${base}/aup
- Terms: ${base}/terms | Privacy: ${base}/privacy

## Contact
- Email: huzaifakazi1991@gmail.com
`;

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
