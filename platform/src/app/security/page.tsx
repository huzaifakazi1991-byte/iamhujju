import { Nav } from '@/components/nav';
import { SiteFooter } from '@/components/site-footer';
import { GlassCard } from '@/components/ui/glass';
import { LandingMotion } from '@/components/landing-motion';

export const metadata = {
  title: 'Security — IamHujju AI Gateway',
  description: 'How IamHujju handles your data, secures API keys and credentials, processes payments, and which infrastructure providers we rely on.',
};

const SECTIONS = [
  {
    title: 'Data handling',
    items: [
      'Conversations, usage records, and billing history are stored in a managed PostgreSQL database (Neon) and associated with your account only.',
      'Generated media is stored in object storage (Supabase) and served through authenticated or expiring links.',
      'We do not sell your data. We do not use your content to train models — model behaviour is determined by the upstream providers you call through us.',
      'You can delete conversations and generated media from your account at any time.',
    ],
  },
  {
    title: 'Keys & credentials',
    items: [
      'Account passwords are hashed with bcrypt — never stored or logged in plain text.',
      'API keys are stored only as SHA-256 hashes. A key is displayed once at creation; after that it can only be revoked, never recovered.',
      'Upstream provider credentials (the keys we use to reach AI providers) are encrypted at rest with AES-256-GCM and decrypted only in memory when a request is served.',
      'Sign-in sessions use signed JWTs with rotation; you can review and revoke active sessions from your account settings.',
    ],
  },
  {
    title: 'Payments',
    items: [
      'Card and UPI details never touch our servers. Payments are processed by Razorpay (INR) and Stripe (USD) — both PCI DSS compliant — and we only receive payment identifiers and status.',
      'Purchased tokens are credited only after a payment is verified, and webhook processing is replay-safe: retries can never double-credit an account.',
      'Failed renders are refunded automatically by the billing core — refunds are enforced in code, not by manual intervention.',
    ],
  },
];

const SUBPROCESSORS = [
  { name: 'Render', role: 'Application hosting' },
  { name: 'Neon', role: 'Managed PostgreSQL' },
  { name: 'Supabase', role: 'Media object storage' },
  { name: 'RunPod', role: 'GPU compute for image/video workers' },
  { name: 'Razorpay', role: 'INR payment processing' },
  { name: 'Stripe', role: 'USD payment processing' },
  { name: 'Google', role: 'OAuth sign-in (when you use Google sign-in)' },
];

export default function SecurityPage() {
  return (
    <div className="min-h-screen">
      <Nav />
      <main className="hero-glow px-4 pb-24 pt-16 sm:px-6">
        <div className="mx-auto max-w-4xl">
          <LandingMotion>
            <p className="text-caption text-center">Security</p>
            <h1 className="text-h1 mt-3 text-center">How we protect your data and your money</h1>
            <p className="text-body-soft mx-auto mt-5 max-w-2xl text-center text-lg">
              A small company with production-grade discipline: hashed keys, encrypted credentials, replay-safe payments, and an append-only billing ledger.
            </p>
          </LandingMotion>

          <div className="mt-14 flex flex-col gap-6">
            {SECTIONS.map((s) => (
              <GlassCard key={s.title} className="p-8">
                <h2 className="text-h2">{s.title}</h2>
                <ul className="mt-4 flex flex-col gap-2.5">
                  {s.items.map((item) => (
                    <li key={item} className="text-body-soft flex items-start gap-2 leading-relaxed">
                      <span className="mt-0.5 text-leaf" aria-hidden>✓</span>
                      {item}
                    </li>
                  ))}
                </ul>
              </GlassCard>
            ))}

            <GlassCard className="p-8">
              <h2 className="text-h2">Infrastructure &amp; subprocessors</h2>
              <p className="text-body-soft mt-3 leading-relaxed">
                These providers process data as part of operating the service:
              </p>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {SUBPROCESSORS.map((p) => (
                  <div key={p.name} className="rounded-xl border border-black/8 px-4 py-3 dark:border-white/10">
                    <p className="text-sm font-semibold">{p.name}</p>
                    <p className="text-body-soft text-xs">{p.role}</p>
                  </div>
                ))}
              </div>
            </GlassCard>

            <GlassCard className="p-8">
              <h2 className="text-h2">Responsible disclosure</h2>
              <p className="text-body-soft mt-3 leading-relaxed">
                Found a security issue? Email{' '}
                <a href="mailto:huzaifakazi1991@gmail.com?subject=Security%20report" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">huzaifakazi1991@gmail.com</a>{' '}
                with details. We take every report seriously and will work with you on a fix. Please do not test against other users&rsquo; accounts or data.
              </p>
            </GlassCard>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
