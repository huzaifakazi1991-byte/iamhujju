import Link from 'next/link';
import { Nav } from '@/components/nav';
import { LandingMotion } from '@/components/landing-motion';
import { GlassCard } from '@/components/ui/glass';
import { getSessionClaims } from '@/lib/session';
import { resolvePlan } from '@/lib/gateway/run';
import { PLAN_FACTS, YEARLY_DISCOUNT, formatInrRupees, formatTokens } from '@/lib/plans';
import { TOPUP_PACKS } from '@/lib/topup';
import { getFxRate } from '@/lib/fx';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Pricing — IamHujju AI Gateway',
  description: 'Prepaid token pricing for chat, image, and video AI. Chat is billed per token; images are a flat 1,000 tokens; videos a flat 8,000 tokens. Failed renders are refunded automatically.',
  alternates: { canonical: '/pricing' },
};

// Numbers come from lib/plans.ts (single source of truth shared with seed + prompts);
// only marketing copy is authored here.
const PLAN_COPY: Record<string, { tagline: string; items: string[] }> = {
  free: {
    tagline: 'A free AI video, every single day.',
    items: ['1 free AI video every day (5s, Wan 2.2)', 'Free image renders (FLUX) from your daily tokens', 'Playground + conversation history', 'Community support'],
  },
  pro: {
    tagline: 'For daily builders.',
    items: ['All enabled models', 'API keys for programmatic access', 'Priority support'],
  },
  business: {
    tagline: 'Scale without ceilings.',
    items: ['Every enabled model', 'Usage analytics export', 'Dedicated support'],
  },
};

const PLANS = PLAN_FACTS.map((f) => ({
  slug: f.slug,
  name: f.name,
  featured: f.slug === 'pro',
  price: formatInrRupees(f.priceMonthlyInrPaise),
  yearly: f.priceYearlyInrPaise !== null
    ? `${formatInrRupees(f.priceYearlyInrPaise)} / year — save ${YEARLY_DISCOUNT * 100}%`
    : null,
  ...PLAN_COPY[f.slug],
  items: [
    `${formatTokens(f.dailyTokens)} tokens / day`,
    `${formatTokens(f.monthlyTokens)} tokens / month`,
    `${f.requestsPerMin} requests / minute`,
    ...PLAN_COPY[f.slug].items,
  ],
}));

export default async function PricingPage() {
  const claims = await getSessionClaims();
  const authed = !!claims;
  const currentPlanSlug = claims ? ((await resolvePlan(claims.sub))?.slug ?? 'free') : null;
  const fx = await getFxRate();
  const tierOf = (slug: string) => PLANS.findIndex((p) => p.slug === slug);
  return (
    <div className="min-h-screen">
      <Nav />
      <main className="hero-glow min-h-[70vh] px-4 py-16 sm:px-6">
        <div className="mx-auto max-w-6xl">
          <LandingMotion>
            <h1 className="text-h1 text-center sm:text-display sm:!text-[clamp(2.5rem,5vw,3.5rem)]">Simple, honest pricing.</h1>
            <p className="text-body-soft mx-auto mt-4 max-w-xl text-center text-lg">
              Pay for tokens, not seats. Upgrade or cancel any time — plus pay-as-you-go top-ups (from ₹499) whenever you need a bigger balance.
            </p>
            <p className="text-body-soft mx-auto mt-3 max-w-xl text-center text-sm">
              <span className="inline-block rounded-full border border-white/10 bg-white/5 px-3 py-1">
                💱 Live rate: 1 USD = ₹{fx.rate.toFixed(2)} · {fx.source} · updated {new Date(fx.fetchedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
              </span>
            </p>
          </LandingMotion>
          <div className="mt-14 grid gap-6 lg:grid-cols-3 lg:pt-4">
            {PLANS.map((p, i) => (
              <LandingMotion key={p.slug} delay={i * 0.08}>
                <GlassCard
                  hover
                  className={`relative flex h-full flex-col p-8 ${p.featured ? 'shadow-[0_0_0_2px_var(--color-amber),0_24px_64px_-24px_rgba(245,178,60,0.5)]' : ''}`}
                >
                  {p.featured && (
                    <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 rounded-full bg-gradient-to-b from-amber to-amber-deep px-4 py-1 text-xs font-bold tracking-wide text-[#241703] shadow-lg">
                      MOST POPULAR
                    </span>
                  )}
                  <h2 className="font-display text-xl font-bold">{p.name}</h2>
                  <p className="text-body-soft mt-1 text-sm">{p.tagline}</p>
                  <div className="mt-6 flex items-baseline gap-1">
                    <span className="text-num text-4xl">{p.price}</span>
                    <span className="text-body-soft text-sm">/ month</span>
                  </div>
                  {p.yearly && <p className="text-leaf mt-1 text-xs">{p.yearly}</p>}
                  <ul className="mt-6 flex flex-1 flex-col gap-2.5 text-sm">
                    {p.items.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <span className="mt-0.5 text-leaf" aria-hidden>✓</span>
                        {item}
                      </li>
                    ))}
                  </ul>
                  {currentPlanSlug === p.slug ? (
                    <span className="mt-8 block rounded-full bg-green-100 py-2.5 text-center text-sm font-semibold text-green-700 dark:bg-green-900 dark:text-green-200">Your current plan</span>
                  ) : p.slug === 'free' && authed && currentPlanSlug !== 'free' ? (
                    <span className="mt-8 block rounded-full bg-black/5 py-2.5 text-center text-sm dark:bg-white/10">Included with your plan</span>
                  ) : (
                  <Link
                    href={p.slug === 'free' ? (authed ? '/playground' : '/signup') : (authed ? `/billing?plan=${p.slug}` : '/login')}
                    className={`mt-8 block rounded-full py-2.5 text-center text-sm font-semibold ${p.featured ? 'btn-primary' : 'btn-ghost'}`}
                  >
                    {p.slug === 'free'
                      ? 'Start free'
                      : currentPlanSlug && tierOf(p.slug) < tierOf(currentPlanSlug)
                        ? `Switch to ${p.name}`
                        : `Upgrade to ${p.name}`}
                  </Link>
                  )}
                </GlassCard>
              </LandingMotion>
            ))}
          </div>

          <section className="mt-20">
            <h2 className="text-h2 text-center">How tokens are spent</h2>
            <p className="text-body-soft mx-auto mt-3 max-w-2xl text-center">
              One balance for every modality. You always see the amount payable before confirming a payment.
            </p>
            <div className="mt-8 grid gap-5 sm:grid-cols-3">
              {[
                { icon: '💬', title: 'Chat', body: 'Billed per token — input and output are metered per request against your balance.' },
                { icon: '🖼️', title: 'Images', body: 'Flat 1,000 tokens per successful image, regardless of prompt length.' },
                { icon: '🎬', title: 'Videos', body: 'Flat 8,000 tokens per successful video. Failed renders are refunded automatically.' },
              ].map((c) => (
                <GlassCard key={c.title} className="p-6">
                  <div className="mb-3 text-2xl">{c.icon}</div>
                  <h3 className="font-display text-base font-bold">{c.title}</h3>
                  <p className="text-body-soft mt-1.5 text-sm leading-relaxed">{c.body}</p>
                </GlassCard>
              ))}
            </div>
          </section>

          <section className="mt-20">
            <h2 className="text-h2 text-center">Pay-as-you-go top-ups</h2>
            <p className="text-body-soft mx-auto mt-3 max-w-2xl text-center">
              One-time packs — no subscription, no auto-renewal. They stack on top of any plan.
            </p>
            <div className="mt-8 grid gap-5 sm:grid-cols-3">
              {TOPUP_PACKS.map((pack) => (
                <GlassCard key={pack.id} hover className="p-6">
                  <h3 className="font-display text-base font-bold">{pack.name}</h3>
                  <p className="text-body-soft mt-1 text-sm">{pack.tagline}</p>
                  <div className="mt-4 flex items-baseline gap-2">
                    <span className="text-num text-3xl">{formatInrRupees(pack.inrPaise)}</span>
                    <span className="text-body-soft text-sm">one-time</span>
                  </div>
                  <p className="text-leaf mt-2 text-sm font-semibold">{formatTokens(pack.tokens)} tokens</p>
                  <Link
                    href={authed ? `/billing?pack=${pack.id}` : '/login'}
                    className="btn-ghost mt-5 block rounded-full py-2 text-center text-sm font-semibold"
                  >
                    {authed ? `Buy ${pack.name}` : 'Sign in to buy'}
                  </Link>
                </GlassCard>
              ))}
            </div>
          </section>

          <section className="mt-20">
            <div className="glass rounded-2xl p-7">
              <h2 className="text-h2">Billing units, rounding &amp; settlement</h2>
              <ul className="text-body-soft mt-4 flex flex-col gap-2.5 text-sm leading-relaxed">
                <li className="flex items-start gap-2"><span className="text-leaf">•</span><span><span className="font-semibold">What a “token” means:</span> for chat, tokens are the standard language-model units reported for your request — input and output are metered separately and summed. Images and videos use the same wallet: an image costs a flat <span className="font-semibold">1,000 tokens</span>, a video a flat <span className="font-semibold">8,000 tokens</span> per successful render, regardless of prompt length or clip length.</span></li>
                <li className="flex items-start gap-2"><span className="text-leaf">•</span><span><span className="font-semibold">Rounding &amp; minimums:</span> token usage is counted in whole tokens with no rounding-up games, and there are no hidden per-request minimums — chat is billed only for the tokens your request actually consumed, media only on success.</span></li>
                <li className="flex items-start gap-2"><span className="text-leaf">•</span><span><span className="font-semibold">Reserved vs. settled:</span> when an image or video job starts, we reserve its known maximum charge before any GPU work begins; when the render finishes we settle the final charge and instantly release any unused reservation back to your balance. Chat requests settle their exact per-token cost when the response completes.</span></li>
                <li className="flex items-start gap-2"><span className="text-leaf">•</span><span><span className="font-semibold">Failures cost nothing:</span> if a render fails before producing output, the reservation is released and nothing is charged — enforced by our billing ledger in code, not by a manual refund promise. Every request is settled exactly once (network retries can never double-charge you).</span></li>
              </ul>
            </div>
          </section>

          <section className="mt-12">
            <div className="glass rounded-2xl p-7 text-center">
              <h2 className="text-h2">Ways to pay</h2>
              <p className="text-body-soft mx-auto mt-3 max-w-2xl leading-relaxed">
                India: UPI, cards, netbanking and wallets in &#8377; via <span className="font-semibold">Razorpay</span>. Global customers:
                international cards in USD via <span className="font-semibold">Stripe</span> at the live exchange rate shown above. Plan
                subscriptions renew until cancelled; top-up packs never auto-renew.
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
