'use client';

import { useEffect, useState } from 'react';
import { Nav } from '@/components/nav';
import { SiteFooter } from '@/components/site-footer';
import { GlassCard } from '@/components/ui/glass';

type Health = { status?: string; db?: string };

type ComponentState = {
  name: string;
  detail: string;
  state: 'ok' | 'down' | 'unknown';
};

export default function StatusPage() {
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [components, setComponents] = useState<ComponentState[]>([
    { name: 'Web & API', detail: 'Checking…', state: 'unknown' },
    { name: 'Database', detail: 'Checking…', state: 'unknown' },
    { name: 'Chat gateway', detail: 'Live check unavailable — reports from the chat API only', state: 'unknown' },
    { name: 'Media pipeline (image & video)', detail: 'Live check unavailable — check the Playground', state: 'unknown' },
    { name: 'Payments (Razorpay / Stripe)', detail: 'See provider dashboards', state: 'unknown' },
  ]);

  useEffect(() => {
    fetch('/api/health', { cache: 'no-store' })
      .then((r) => r.json() as Promise<Health>)
      .then((h) => {
        const apiOk = h.status === 'ok';
        const dbOk = h.db === 'up';
        setComponents((c) => c.map((x) => {
          if (x.name === 'Web & API') return { ...x, state: apiOk ? 'ok' : 'down', detail: apiOk ? 'Serving requests' : 'Health check failed' };
          if (x.name === 'Database') return { ...x, state: dbOk ? 'ok' : 'down', detail: dbOk ? 'Connected' : 'Health check reported database down' };
          return x;
        }));
        setCheckedAt(new Date());
      })
      .catch(() => {
        setComponents((c) => c.map((x) => (x.name === 'Web & API' ? { ...x, state: 'down', detail: 'Could not reach health endpoint' } : x)));
        setCheckedAt(new Date());
      });
  }, []);

  const dot = (s: ComponentState['state']) =>
    s === 'ok' ? 'bg-leaf' : s === 'down' ? 'bg-red-500' : 'bg-amber-400';

  return (
    <div className="min-h-screen">
      <Nav />
      <main className="hero-glow px-4 pb-24 pt-16 sm:px-6">
        <div className="mx-auto max-w-3xl">
          <h1 className="text-h1 text-center">System status</h1>
          <p className="text-body-soft mt-4 text-center">
            Live health of the gateway{checkedAt ? ` · checked ${checkedAt.toLocaleTimeString('en-IN')}` : ''}
          </p>

          <GlassCard className="mt-10 flex flex-col gap-4 p-7">
            {components.map((c) => (
              <div key={c.name} className="flex items-start gap-3">
                <span className={`mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full ${dot(c.state)}`} aria-hidden />
                <div>
                  <p className="text-sm font-semibold">{c.name}</p>
                  <p className="text-body-soft text-sm">{c.detail}</p>
                </div>
              </div>
            ))}
          </GlassCard>

          <p className="text-body-soft mt-8 text-sm leading-relaxed">
            The Web/API and Database rows are measured live from your browser against{' '}
            <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">/api/health</code>. Components without an
            automated public check are marked honestly rather than assumed healthy. Historic incidents are not yet published here — if
            something looks wrong, email{' '}
            <a href="mailto:huzaifakazi1991@gmail.com" className="font-semibold text-leaf-deep hover:underline dark:text-leaf">huzaifakazi1991@gmail.com</a>.
          </p>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
