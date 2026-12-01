'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Nav } from '@/components/nav';
import { LandingMotion } from '@/components/landing-motion';
import { GlassCard } from '@/components/ui/glass';
import { AboutSection } from '@/components/about-us';
import { GallerySection, VideoShowcaseSection } from '@/components/gallery';
import { api } from '@/lib/client';

const FEATURES = [
  { icon: '🎬', title: 'AI video generation', body: 'Text-to-video with Wan 2.2, rendered on our own GPUs. Flat 8,000 tokens per video — watch it in-chat, download it, or publish it to your public gallery.' },
  { icon: '🖼️', title: 'AI image generation', body: 'FLUX.1 Schnell renders in seconds for a flat 1,000 tokens. Every image is saved to your account and can be shared to your public gallery.' },
  { icon: '💬', title: 'Frontier chat models', body: 'Chat with leading AI models in one place, with workspaces and persistent memory to keep long projects organised.' },
  { icon: '🇮🇳', title: 'Honest, prepaid billing', body: 'Buy token packs in Indian rupees through Razorpay — one-time top-ups, never a recurring charge. If a render fails, your tokens are refunded automatically.' },
];

const STATS = [
  { value: '1/day', label: 'free AI video on the Free tier' },
  { value: 'from ₹2', label: 'per AI image (flat 1,000 tokens)' },
  { value: 'from ₹11', label: 'per AI video (flat 8,000 tokens)' },
  { value: '0', label: 'subscriptions — prepaid packs only' },
];

const TRUST = ['Razorpay payments in ₹', 'Prepaid token packs', 'No subscription', 'Failed renders auto-refunded', 'Own-GPU rendering', 'Wan 2.2 video', 'FLUX.1 Schnell images', 'OpenAI-compatible API'];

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
                Built in India 🇮🇳 · Prepaid tokens · No subscription
              </motion.p>
              <h1 className="text-display mx-auto max-w-5xl">
                <motion.span
                  className="block"
                  initial={{ opacity: 0, y: 24 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.7, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                >
                  Generate AI images & video.
                  <span className="bg-gradient-to-r from-leaf-deep via-leaf-glow to-amber bg-clip-text text-transparent dark:from-leaf-glow dark:via-leaf dark:to-amber">
                    {' '}Pay in ₹, not subscriptions.
                  </span>
                </motion.span>
              </h1>
              <motion.p
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6, delay: 0.36, ease: [0.22, 1, 0.36, 1] }}
                className="text-body-soft mx-auto mt-7 max-w-2xl text-lg leading-relaxed"
              >
                IamHujju (iamhujju.com) is an AI generation service: create images and videos on our own GPUs and chat with frontier AI models — all from one account. Buy prepaid token packs in Indian rupees via Razorpay. Free tier included, no card required to try, and failed renders are refunded automatically.
              </motion.p>
              <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
                {authed ? (
                  <Link href="/playground" className="btn-leaf px-8 py-3 text-base">Open your playground</Link>
                ) : (
                  <Link href="/signup" className="btn-leaf px-8 py-3 text-base">Start free</Link>
                )}
                <Link href={authed ? '/pricing' : '/playground'} className="btn-ghost px-8 py-3 text-base">
                  {authed ? 'See pricing' : 'Open playground →'}
                </Link>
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

        <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <div className="grid gap-5 sm:grid-cols-2">
            {FEATURES.map((f, i) => (
              <LandingMotion key={f.title} delay={i * 0.08}>
                <GlassCard hover className="h-full p-7">
                  <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-leaf/25 bg-leaf/10 text-2xl shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]">{f.icon}</div>
                  <h3 className="font-display mb-2 text-lg font-bold tracking-tight">{f.title}</h3>
                  <p className="text-body-soft text-[0.95rem] leading-relaxed">{f.body}</p>
                </GlassCard>
              </LandingMotion>
            ))}
          </div>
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
                <h2 className="text-h1">Free to start. A free AI video, every day.</h2>
                <p className="text-body-soft mx-auto mt-4 max-w-xl text-lg">
                  The Free tier includes daily tokens — enough for 1 AI video every day plus free image renders. Paid tiers unlock every enabled model with much larger quotas.
                </p>
                <Link href="/pricing" className="btn-primary mt-9 inline-block px-8 py-3">See pricing</Link>
              </div>
            </GlassCard>
          </LandingMotion>
        </section>
        <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <LandingMotion>
            <div className="mx-auto max-w-3xl">
              <h2 className="text-h2 text-center">Straight answers about who we are</h2>
              <p className="text-body-soft mt-3 text-center">
                No fine print, no catch. Here is exactly what IamHujju is and how your money works.
              </p>
              <div className="mt-8 flex flex-col gap-4">
                {[
                  {
                    q: 'What is iamhujju.com?',
                    a: 'An AI generation service where you create images (FLUX.1 Schnell), videos (Wan 2.2 text-to-video) and chat with AI models. Renders run on our own GPUs — not a reseller of someone else\u2019s credits.',
                  },
                  {
                    q: 'How does payment work?',
                    a: 'You buy prepaid token packs in Indian rupees (₹) through Razorpay, India\u2019s largest payment gateway. Each AI image costs a flat 1,000 tokens and each video a flat 8,000 tokens. Packs are one-time top-ups — there is no subscription and no automatic recurring charge.',
                  },
                  {
                    q: 'What happens if a render fails?',
                    a: 'You are refunded automatically, in full, to your token balance. Failed renders are never charged — this is enforced in our billing code, not a manual promise.',
                  },
                  {
                    q: 'Who operates IamHujju?',
                    a: 'IamHujju is built and operated from India by Huzaifa Kazi. Questions or concerns? Write to huzaifakazi1991@gmail.com — a real person answers. Full terms: /terms · Privacy: /privacy.',
                  },
                ].map((item) => (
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

      <footer className="border-t border-forest/8 pb-24 pt-10 md:py-10 dark:border-white/10">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:grid-cols-3 sm:px-6">
          <div>
            <p className="font-display text-sm font-bold">IamHujju</p>
            <p className="text-body-soft mt-2 text-sm leading-relaxed">
              AI images, videos and chat — prepaid in ₹, rendered on our own GPUs. Operated from India by Huzaifa Kazi.
            </p>
            <a href="mailto:huzaifakazi1991@gmail.com" className="mt-3 inline-block text-sm font-semibold text-leaf-deep hover:underline dark:text-leaf">
              huzaifakazi1991@gmail.com
            </a>
          </div>
          <div className="text-sm">
            <p className="font-display text-sm font-bold">Product</p>
            <div className="mt-2 flex flex-col gap-2">
              <Link href="/playground" className="text-body-soft transition-colors hover:text-leaf">Playground</Link>
              <Link href="/pricing" className="text-body-soft transition-colors hover:text-leaf">Pricing & token packs</Link>
              <Link href="/gallery" className="text-body-soft transition-colors hover:text-leaf">Public gallery</Link>
              <Link href="/dashboard" className="text-body-soft transition-colors hover:text-leaf">Dashboard</Link>
            </div>
          </div>
          <div className="text-sm">
            <p className="font-display text-sm font-bold">Legal & trust</p>
            <div className="mt-2 flex flex-col gap-2">
              <Link href="/terms" className="text-body-soft transition-colors hover:text-leaf">Terms of service</Link>
              <Link href="/privacy" className="text-body-soft transition-colors hover:text-leaf">Privacy policy</Link>
              <Link href="/pricing" className="text-body-soft transition-colors hover:text-leaf">Refunds on failed renders</Link>
              <Link href="/#about" className="text-body-soft transition-colors hover:text-leaf">About us</Link>
            </div>
          </div>
        </div>
        <div className="text-body-soft mx-auto mt-8 max-w-6xl px-4 text-xs sm:px-6">
          © {new Date().getFullYear()} IamHujju (iamhujju.com) · Payments processed in Indian rupees (₹) via Razorpay · Prepaid packs only — no auto-renewal · Failed renders are refunded automatically
        </div>
      </footer>
    </div>
  );
}
