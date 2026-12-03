import Link from 'next/link';
import { Nav } from '@/components/nav';
import { SiteFooter } from '@/components/site-footer';
import { GlassCard } from '@/components/ui/glass';
import { LandingMotion } from '@/components/landing-motion';

export const metadata = {
  title: 'Product — IamHujju AI Gateway',
  description: 'One platform for chat, image, and video models across multiple providers: OpenAI-compatible chat API, async media jobs on dedicated GPUs, prepaid billing with exactly-once accounting.',
};

const HOW_IT_WORKS = [
  {
    step: '1',
    title: 'You authenticate once',
    body: 'Create an API key (or use the Playground signed in). Keys are stored SHA-256 hashed; every request carries the same Bearer-token shape, whichever provider serves it.',
  },
  {
    step: '2',
    title: 'You call one interface',
    body: 'Chat: POST /api/v1/chat/completions in OpenAI\u2019s request/response format. Media: the Playground submits an async job against your prepaid balance.',
  },
  {
    step: '3',
    title: 'The gateway routes the request',
    body: 'Your request goes to the provider serving that model. If that provider fails before producing output, the gateway retries with the next best enabled model and tells you when it does.',
  },
  {
    step: '4',
    title: 'Billing settles exactly once',
    body: 'Chat settles per token against your reserved balance. Media renders reserve tokens up front, track durable job state, and settle exactly once — failed renders are released automatically.',
  },
];

const UNDER_THE_HOOD = [
  { title: 'Reservation-based accounting', body: 'Tokens for every request are reserved atomically before a provider is called — a crash mid-request can never strand your balance or let it go negative.' },
  { title: 'Durable render jobs', body: 'Each image/video job is persisted with its provider submission state and settled from the database, not from memory — restarts and provider timeouts can\u2019t lose money or media.' },
  { title: 'Auditable ledger', body: 'Every grant, purchase, and charge is written to an append-only ledger with unique keys — no duplicate settlements, no silent corrections.' },
  { title: 'Plan-aware routing', body: 'Model availability, request rate, and token-per-minute limits come from your plan tier and are enforced server-side at request time.' },
];

const ROADMAP = [
  { title: 'Signed webhooks for media jobs', body: 'Get notified when an async image/video job completes instead of polling.' },
  { title: 'Model aliases', body: 'Stable aliases like chat.best / chat.cheap so you can integrate once while we re-balance providers behind the scenes.' },
  { title: 'Routing modes per key', body: 'Choose lowest-cost, lowest-latency, or best-quality routing behaviour per API key.' },
  { title: 'Upstream provider expansion', body: 'fal.ai is wired into the gateway router first (FLUX Pro, Kling, Minimax/Hailuo, Luma and more), adding high-demand models without touching our GPU infrastructure. Replicate follows.' },
  { title: 'Ecosystem plugins', body: 'An n8n community node for no-code automation and a ComfyUI custom node so AI artists can run our cloud models inside local node graphs.' },
];

export default function ProductPage() {
  return (
    <div className="min-h-screen">
      <Nav />
      <main className="hero-glow px-4 pb-24 pt-16 sm:px-6">
        <div className="mx-auto max-w-6xl">
          <LandingMotion>
            <p className="text-caption text-center">Product</p>
            <h1 className="text-h1 mx-auto mt-3 max-w-3xl text-center sm:text-display sm:!text-[clamp(2.2rem,5vw,3.2rem)]">
              One gateway. Every modality. Multiple providers.
            </h1>
            <p className="text-body-soft mx-auto mt-5 max-w-2xl text-center text-lg">
              IamHujju sits between your application and a roster of AI providers. You integrate once; we handle provider differences, failures, retries, and billing — across chat, image, and video.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link href="/signup" className="btn-leaf px-8 py-3">Get API key — free</Link>
              <Link href="/docs" className="btn-ghost px-8 py-3">Read the docs</Link>
            </div>
          </LandingMotion>

          <section className="mt-20">
            <h2 className="text-h2 text-center">How routing works</h2>
            <div className="mt-10 grid gap-5 sm:grid-cols-2">
              {HOW_IT_WORKS.map((s) => (
                <GlassCard key={s.step} className="h-full p-7">
                  <span className="text-num inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-leaf-deep to-leaf text-lg font-bold text-cream">{s.step}</span>
                  <h3 className="font-display mt-4 text-base font-bold tracking-tight">{s.title}</h3>
                  <p className="text-body-soft mt-2 text-[0.92rem] leading-relaxed">{s.body}</p>
                </GlassCard>
              ))}
            </div>
          </section>

          <section className="mt-20">
            <h2 className="text-h2 text-center">Under the hood</h2>
            <p className="text-body-soft mx-auto mt-3 max-w-2xl text-center">
              Financial integrity isn&rsquo;t a feature we plan to add — it&rsquo;s how the billing core already works.
            </p>
            <div className="mt-10 grid gap-5 sm:grid-cols-2">
              {UNDER_THE_HOOD.map((s) => (
                <GlassCard key={s.title} hover className="h-full p-7">
                  <h3 className="font-display text-base font-bold tracking-tight">{s.title}</h3>
                  <p className="text-body-soft mt-2 text-[0.92rem] leading-relaxed">{s.body}</p>
                </GlassCard>
              ))}
            </div>
          </section>

          <section className="mt-20">
            <h2 className="text-h2 text-center">On the roadmap</h2>
            <p className="text-body-soft mx-auto mt-3 max-w-2xl text-center">
              We only advertise what&rsquo;s live today. Here&rsquo;s what we&rsquo;re building next:
            </p>
            <div className="mt-10 grid gap-5 sm:grid-cols-2">
              {ROADMAP.map((s) => (
                <GlassCard key={s.title} className="h-full p-7 opacity-90">
                  <p className="text-caption mb-2">Planned</p>
                  <h3 className="font-display text-base font-bold tracking-tight">{s.title}</h3>
                  <p className="text-body-soft mt-2 text-[0.92rem] leading-relaxed">{s.body}</p>
                </GlassCard>
              ))}
            </div>
          </section>

          <LandingMotion>
            <GlassCard className="relative mt-20 overflow-hidden p-10 text-center sm:p-14">
              <div className="hero-glow pointer-events-none absolute inset-0" />
              <div className="relative">
                <h2 className="text-h1">Try every modality from one balance</h2>
                <p className="text-body-soft mx-auto mt-4 max-w-xl text-lg">
                  Free daily tokens, no card required. Upgrade when your workload grows.
                </p>
                <Link href="/signup" className="btn-primary mt-9 inline-block px-8 py-3">Start free</Link>
              </div>
            </GlassCard>
          </LandingMotion>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
