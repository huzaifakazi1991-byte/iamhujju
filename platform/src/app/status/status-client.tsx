'use client';

import { useEffect, useState } from 'react';
import { GlassCard } from '@/components/ui/glass';

type Health = { status?: string; db?: string };

type ComponentState = {
  name: string;
  detail: string;
  state: 'ok' | 'down' | 'unknown';
};

export function StatusClient() {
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
    <div>
      <p className="text-body-soft mt-6 text-sm text-right">
        {checkedAt ? `Last checked ${checkedAt.toLocaleTimeString('en-IN')}` : 'Checking…'}
      </p>

      <GlassCard className="flex flex-col gap-4 p-7">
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

      <p className="text-body-soft mt-6 text-sm leading-relaxed">
        The Web/API and Database rows are measured live from your browser against{' '}
        <code className="rounded bg-black/6 px-1.5 py-0.5 font-mono text-xs dark:bg-white/10">/api/health</code>. Components without an
        automated public check are marked honestly rather than assumed healthy.
      </p>
    </div>
  );
}
