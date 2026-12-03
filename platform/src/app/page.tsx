'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Nav } from '@/components/nav';
import { LandingMotion } from '@/components/landing-motion';
import { GlassCard } from '@/components/ui/glass';
import { CodeTabs } from '@/components/code-tabs';
import { SiteFooter } from '@/components/site-footer';
import { AboutSection } from '@/components/about-us';
import { GallerySection, VideoShowcaseSection } from '@/components/gallery';
import { api } from '@/lib/client';

const PILLARS = [
  {
    icon: '💬',
    title: 'Chat — OpenAI-compatible',
    points: ['POST /api/v1/chat/completions with your API key', 'Streaming (SSE) or single JSON response', 'Multi-provider fallback when a provider fails', 'Usage + token accounting per request'],
  },
  {
    icon: '🖼️',
    title: 'Image — text-to-image',
    points: ['FLUX.1 Schnell renders on dedicated GPUs', 'Flat 1,000 tokens per successful image', 'Durable storage URLs — download or share', 'Failed renders refunded automatically'],
  },
  {
    icon: '🎬',
    title: 'Video — async jobs',
    points: ['Text/image-to-video with Wan 2.2', 'Async job pipeline with automatic retries', 'Exactly-once token accounting (durable jobs)', 'Flat 8,000 tokens per successful video'],
  },
];

const STEPS = [
  { n: '1', title: 'Create an API key', body: 'Sign up, then generate a key in Dashboard → API Keys. Keys are shown once and stored hashed (SHA-256) on our servers — if you lose one, rotate it: it cannot be recovered.' },
  { n: '2', title: 'Call one endpoint', body: 'Send an OpenAI-style request with a model name — or use the Playground for image and video jobs.' },
  { n: '3', title: 'We route, retry, and bill', body: 'Requests route to the provider, fall back on failure, and settle against your prepaid token balance with an auditable ledger.' },
];

const RELIABILITY = [
  { title: 'Multi-provider fallback', body: 'If the requested chat model\u2019s provider fails before producing output, the gateway automatically retries with the next best enabled model — one dead key never breaks your app.' },
  { title: 'Quotas & rate limits per key', body: 'Every API key is rate-limited (120 req/min) and every plan carries request and token-per-minute quotas, returned with a retry-after hint on 429.' },
  { title: 'Durable jobs, exactly-once billing', body: 'Image and video renders are tracked as durable jobs with reserved tokens, persisted state, and exactly-once settlement — no double charges, no lost refunds.' },
  { title: 'Request IDs & usage logs', body: 'Every API completion returns a request ID, and your dashboard shows per-request usage records for debugging and cost tracking.' },
];

const QUICKSTART_TABS = [
  {
    label: 'Base URL & auth',
    code: `# Base URL
https://iamhujju.com

# Auth header — create your key at iamhujju.com/keys
Authorization: Bearer YOUR_API_KEY`,
  },
  {
    label: 'Chat request',
    code: `curl https://iamhujju.com/api/v1/chat/completions \\
  -H "Authorization: Bearer $IAMHUJJU_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gemini-3.5-flash-lite",
    "messages": [{ "role": "user", "content": "Hello!" }]
  }'`,
  },
  {
    label: 'Streaming (SSE)',
    code: `curl https://iamhujju.com/api/v1/chat/completions \\
  -H "Authorization: Bearer $IAMHUJJU_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gemini-3.5-flash-lite",
    "stream": true,
    "messages": [{ "role": "user", "content": "Write a haiku about GPUs" }]
  }'

# Yields OpenAI-style chunks, then: data: [DONE]`,
  },
  {
    label: 'Async media job',
    code: `# Images & video run as async jobs — create, then poll:
curl -X POST https://iamhujju.com/api/v1/media/jobs \\
  -H "Authorization: Bearer $IAMHUJJU_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"flux-schnell","prompt":"A serene mountain lake at dawn"}'

# → 202 with {"id":"ur_...","poll_url":"/api/v1/media/jobs/ur_..."}
curl https://iamhujju.com/api/v1/media/jobs/ur_YOUR_JOB_ID \\
  -H "Authorization: Bearer $IAMHUJJU_API_KEY"
# Poll until "status":"completed" — includes the durable result URL`,
  },
  {
    label: 'Python (OpenAI SDK)',
    code: `from openai import OpenAI

client = OpenAI(
    base_url="https://iamhujju.com/api/v1",
    api_key="YOUR_IAMHUJJU_KEY",
)

resp = client.chat.completions.create(
    model="gemini-3.5-flash-lite",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(resp.choices[0].message.content)`,
  },
];

const TRUST = ['OpenAI-compatible chat API', 'Multi-provider fallback', 'Streaming (SSE)', 'Own-GPU rendering', 'FLUX.1 Schnell images', 'Wan 2.2 video', 'Razorpay payments in \u20b9', 'Stripe billing in USD', 'Prepaid tokens', 'Failed renders auto-refunded', 'Exactly-once billing'];

const STATS = [
  { value: '3', label: 'modalities — chat, image, video' },
  { value: '1', label: 'API for chat across providers' },
  { value: 'from \u20b92', label: 'per AI image (flat 1,000 tokens)' },
  { value: 'from \u20b911', label: 'per AI video (flat 8,000 tokens)' },
];

const HERO_SNIPPET = `curl https://iamhujju.com/api/v1/chat/completions \\
  -H "Authorization: Bearer $IAMHUJJU_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"gemini-3.5-flash-lite","messages":[{"role":"user","content":"Hello!"}]}'`;

const FAQ = [
  {
    q: 'What is IamHujju?',
    a: 'A unified AI gateway: one account and one prepaid balance for chat with frontier models (via an OpenAI-compatible API), plus image and video generation on our own GPUs. No juggling separate provider accounts.',
  },
  {
    q: 'How does billing work?',
    a: 'Chat is billed per token (input + output) against your balance. Images cost a flat 1,000 tokens and videos a flat 8,000 tokens per successful render. Pay with monthly plans in \u20b9 (Razorpay) or USD (Stripe), or one-time top-up packs from \u20b9499.',
  },
  {
    q: 'What happens if a render or provider fails?',
    a: 'Chat requests automatically fall back to another enabled provider when possible. Failed image/video renders are refunded automatically and in full — enforced in our billing code, not a manual promise.',
  },
  {
    q: 'Who operates IamHujju?',
    a: 'IamHujju is built and operated from India by Huzaifa Kazi. Write to huzaifakazi1991@gmail.com — a real person answers. Terms: /terms \u00b7 Privacy: /privacy \u00b7 Security: /security.',
  },
];

export default function LandingPage() {
  const [authed, setAuthed] = useState(false);
  useEffect(() => {
    api('/api/auth/me').then(() => setAuthed(true)).catch(() => {});
  }, []);

  return (
    <div className="min-h-screen">
      <Nav />
      <main>
        <section className="hero-glow">
          <div className="mx-auto max-w-6xl px-4 pb-24 pt-24 text-center sm:px-6 sm:pt-32">
            <LandingMotion>
              <motion.p
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                className="mb-6 inline-flex items-center gap-2 rounded-full border border-leaf/35 bg-leaf/10 px-4 py-1 text-sm font-medium text-leaf-deep dark:text-leaf-glow"
              >
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-leaf" />
                One API for chat, image, and video models — across multiple providers
              </motion.p>
              <h1 className="text-display mx-auto max-w-5xl">
                <motion.span
                  className="block"
                  initial={{ opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.7, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                >
                  Unified AI gateway for
                  <span className="bg-gradient-to-r from-leaf-deep via-leaf-glow to-amber bg-clip-text text-transparent dark:from-leaf-glow dark:via-leaf dark:to-amber">
                    {' '}chat, image, and video.
                  </span>
                </motion.span>
              </h1>
              <motion.p
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6, delay: 0.36, ease: [0.22, 1, 0.36, 1] }}
                className="text-body-soft mx-auto mt-7 max-w-2xl text-lg leading-relaxed"
              >
                Use one API to access multiple providers. Ship faster with consistent auth, routing, retries, and prepaid billing — without rewriting integrations or juggling provider accounts.
              </motion.p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-xs text-body-soft">
                {['OpenAI-compatible chat', 'Streaming (SSE)', 'Multi-provider fallback', 'Async media jobs'].map((b) => (
                  <span key={b} className="rounded-full border border-black/8 bg-black/4 px-3 py-1 dark:border-white/10 dark:bg-white/5">{b}</span>
                ))}
              </div>
              <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link href={authed ? '/keys' : '/signup'} className="btn-leaf px-8 py-3 text-base">
                  Get API key — free
                </Link>
                <Link href="/playground" className="btn-ghost px-8 py-3 text-base">Open Playground</Link>
                <Link href="/docs" className="btn-ghost px-8 py-3 text-base">Read the docs</Link>
              </div>
              <p className="text-caption mt-3">
                Creators → Playground · Developers → API &amp; docs
              </p>
              <div className="mx-auto mt-8 max-w-2xl">
                <CodeTabs tabs={[{ label: 'One request — try it in seconds', code: HERO_SNIPPET }]} />
              </div>
            </LandingMotion>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
          <div className="trust-mask overflow-hidden py-6">
            <div className="trust-track">
              {[...TRUST, ...TRUST].map((t, i) => (
                <span key={i} className="text-caption whitespace-nowrap opacity-75">{t}</span>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-4xl px-4 pb-24 sm:px-6">
          <LandingMotion>
            <div className="mb-6 text-center">
              <h2 className="text-h2">Up and running in 3 minutes</h2>
              <p className="text-body-soft mx-auto mt-2 max-w-xl">
                Create a key, pick a model, make one request. Full reference in the <Link href="/docs" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">docs</Link>.
              </p>
            </div>
            <CodeTabs tabs={QUICKSTART_TABS} />
            <p className="text-body-soft mt-5 text-center text-sm">
              Browse every model with per-token pricing on the{' '}
              <Link href="/models" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">Models page</Link>.
            </p>
          </LandingMotion>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <LandingMotion>
            <h2 className="text-h2 text-center">One platform, three modalities</h2>
            <p className="text-body-soft mx-auto mt-3 max-w-2xl text-center">
              Chat, image, and video under one account, one balance, and one bill — so &ldquo;both&rdquo; never means two vendors.
            </p>
          </LandingMotion>
          <div className="mt-10 grid gap-5 lg:grid-cols-3">
            {PILLARS.map((p, i) => (
              <LandingMotion key={p.title} delay={i * 0.08}>
                <GlassCard hover className="h-full p-7">
                  <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-leaf/25 bg-leaf/10 text-2xl shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]">{p.icon}</div>
                  <h3 className="font-display mb-3 text-lg font-bold tracking-tight">{p.title}</h3>
                  <ul className="flex flex-col gap-2 text-[0.92rem] leading-relaxed text-body-soft">
                    {p.points.map((pt) => (
                      <li key={pt} className="flex items-start gap-2">
                        <span className="mt-0.5 text-leaf" aria-hidden>✓</span>
                        {pt}
                      </li>
                    ))}
                  </ul>
                </GlassCard>
              </LandingMotion>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <LandingMotion>
            <h2 className="text-h2 text-center">How it works</h2>
          </LandingMotion>
          <div className="mt-10 grid gap-5 sm:grid-cols-3">
            {STEPS.map((s, i) => (
              <LandingMotion key={s.n} delay={i * 0.08}>
                <GlassCard className="h-full p-7">
                  <span className="text-num inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-leaf-deep to-leaf text-lg font-bold text-cream">{s.n}</span>
                  <h3 className="font-display mt-4 text-base font-bold tracking-tight">{s.title}</h3>
                  <p className="text-body-soft mt-2 text-[0.92rem] leading-relaxed">{s.body}</p>
                </GlassCard>
              </LandingMotion>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <LandingMotion>
            <h2 className="text-h2 text-center">Routing &amp; reliability, built in</h2>
            <p className="text-body-soft mx-auto mt-3 max-w-2xl text-center">
              The unglamorous work that keeps production apps alive — already done. Media renders run on
              our own GPUs, not a reseller, so we control the queue and capacity directly. Service is
              best-effort while we grow: per-plan limits apply to every key, and formal SLAs are on the
              roadmap.
            </p>
          </LandingMotion>
          <div className="mt-10 grid gap-5 sm:grid-cols-2">
            {RELIABILITY.map((r, i) => (
              <LandingMotion key={r.title} delay={i * 0.06}>
                <GlassCard hover className="h-full p-7">
                  <h3 className="font-display text-base font-bold tracking-tight">{r.title}</h3>
                  <p className="text-body-soft mt-2 text-[0.92rem] leading-relaxed">{r.body}</p>
                </GlassCard>
              </LandingMotion>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <LandingMotion>
            <div className="glass mx-auto grid max-w-3xl grid-cols-2 gap-6 rounded-[1.5rem] p-8 sm:grid-cols-4">
              {STATS.map((s) => (
                <div key={s.label} className="text-center">
                  <p className="text-num text-h2 text-leaf-deep dark:text-leaf">{s.value}</p>
                  <p className="mt-1 text-xs leading-snug text-body-soft">{s.label}</p>
                </div>
              ))}
            </div>
          </LandingMotion>
        </section>

        <section id="about" className="mx-auto max-w-6xl scroll-mt-24 px-4 pb-24 sm:px-6">
          <AboutSection />
        </section>

        <section id="videos" className="mx-auto max-w-6xl scroll-mt-24 px-4 pb-24 sm:px-6">
          <VideoShowcaseSection />
        </section>

        <section id="gallery" className="mx-auto max-w-6xl scroll-mt-24 px-4 pb-24 sm:px-6">
          <GallerySection />
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <LandingMotion>
            <GlassCard className="relative overflow-hidden p-10 text-center sm:p-14">
              <div className="hero-glow pointer-events-none absolute inset-0" />
              <div className="relative">
                <h2 className="text-h1">Built for production workloads</h2>
                <p className="text-body-soft mx-auto mt-4 max-w-xl text-lg">
                  Encrypted key storage, hashed API keys, exactly-once billing, and a live <Link href="/status" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">status page</Link>. Running something bigger? <a href="mailto:huzaifakazi1991@gmail.com?subject=Enterprise" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">Contact sales</a>.
                </p>
                <Link href="/security" className="btn-ghost mt-9 inline-block px-8 py-3">Read about security</Link>
              </div>
            </GlassCard>
          </LandingMotion>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <LandingMotion>
            <div className="mx-auto max-w-3xl">
              <h2 className="text-h2 text-center">Straight answers</h2>
              <p className="text-body-soft mt-3 text-center">No fine print, no catch. Exactly what IamHujju is and how your money works.</p>
              <div className="mt-8 flex flex-col gap-4">
                {FAQ.map((item) => (
                  <GlassCard key={item.q} className="p-6">
                    <h3 className="font-display text-base font-bold">{item.q}</h3>
                    <p className="text-body-soft mt-1.5 text-[0.95rem] leading-relaxed">{item.a}</p>
                  </GlassCard>
                ))}
              </div>
            </div>
          </LandingMotion>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
