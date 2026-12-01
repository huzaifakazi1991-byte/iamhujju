'use client';

import { useEffect, useState } from 'react';
import { Nav } from '@/components/nav';
import { useToast } from '@/components/toast';
import { api } from '@/lib/client';

type ProviderCost = {
  provider: string; kind: string | null; gpuLabel: string; usdPerHour: number;
  renders: number; completed: number; failed: number; gpuMinutes: number;
  tokensBilled: number; costInr: number; revenueInr: number; marginPct: number | null;
  models: { slug: string; capability: string; renders: number; completed: number; flatTokens: number }[];
};

type CostsData = {
  days: number; usdPerInr: number; tokenValueInr: number; tokenValueBasis: string;
  providers: ProviderCost[];
  totals: { renders: number; completed: number; costInr: number; revenueInr: number; marginPct: number | null };
  storage: {
    storedGb: number | null; windowGb: number; rendersMeasured: number;
    storageUsedPctOfFree: number | null; storageCostInr: number; egressCostInr: number;
    egressBasisNote: string; providerLabel: string;
    freeStorageGb: number; freeEgressGb: number; usdPerGbMonth: number; usdPerGbEgress: number;
  };
};

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function AdminCostsPage() {
  const { toast } = useToast();
  const [data, setData] = useState<CostsData | null>(null);
  const [days, setDays] = useState(7);
  const [rateInputs, setRateInputs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);

  async function load(d = days) {
    try {
      setData(await api<CostsData>(`/api/admin/costs?days=${d}`));
    } catch (err) { toast(err instanceof Error ? err.message : 'Load failed', 'error'); }
  }
  useEffect(() => { load(days); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [days]);

  async function saveRate(p: ProviderCost) {
    const raw = rateInputs[p.provider];
    const usdPerHour = Number(raw);
    if (raw === undefined || raw.trim() === '' || !Number.isFinite(usdPerHour) || usdPerHour < 0.05 || usdPerHour > 50) {
      toast('Enter a USD/hour between 0.05 and 50.', 'error');
      return;
    }
    setSaving(p.provider);
    try {
      await api('/api/admin/costs', { method: 'PUT', body: JSON.stringify({ rates: { [p.provider]: { usdPerHour, gpuLabel: p.gpuLabel } } }) });
      toast(`Saved ${p.provider} at $${usdPerHour}/GPU-hour.`, 'success');
      setRateInputs((r) => ({ ...r, [p.provider]: '' }));
      await load();
    } catch (err) { toast(err instanceof Error ? err.message : 'Save failed', 'error'); } finally { setSaving(null); }
  }

  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">💰 GPU cost vs token revenue</h1>
      <p className="mt-1 mb-6 text-sm text-ink-soft dark:text-white/60">
        Estimated own-GPU cost per render (GPU time × rate × live FX) against the flat token fee users pay. Revenue is priced at the cheapest top-up pack (worst case) — subscription revenue is better.
      </p>

      <div className="mb-6 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-ink-soft dark:text-white/60">Window:</span>
        {[1, 7, 30].map((d) => (
          <button key={d} onClick={() => setDays(d)} className={`rounded-full px-3 py-1 ${days === d ? 'bg-leaf/15 font-semibold text-leaf-deep dark:bg-leaf/20 dark:text-leaf' : 'text-ink-soft hover:bg-black/5 dark:text-white/60 dark:hover:bg-white/10'}`}>
            {d === 1 ? '24 hours' : `${d} days`}
          </button>
        ))}
        {data && (
          <span className="ml-auto flex items-center gap-3 text-xs text-ink-soft dark:text-white/55">
            <a href={`/api/admin/costs/export?days=${days}`} className="btn-ghost px-3 py-1 text-xs">⬇ Export CSV (reconcile vs RunPod)</a>
            FX ₹{data.usdPerInr.toFixed(2)}/$ · token value {(data.tokenValueInr * 1000).toFixed(2)} ₹/1k ({data.tokenValueBasis})
          </span>
        )}
      </div>

      {data && data.totals.renders > 0 && (
        <div className="mb-8 grid gap-4 sm:grid-cols-4">
          <div className="card p-4"><p className="text-xs text-ink-soft dark:text-white/55">Renders (completed)</p><p className="mt-1 text-xl font-bold">{data.totals.completed}<span className="text-sm font-normal text-ink-soft dark:text-white/50"> / {data.totals.renders}</span></p></div>
          <div className="card p-4"><p className="text-xs text-ink-soft dark:text-white/55">Est. GPU cost</p><p className="mt-1 text-xl font-bold">{inr(data.totals.costInr)}</p></div>
          <div className="card p-4"><p className="text-xs text-ink-soft dark:text-white/55">Token revenue (worst case)</p><p className="mt-1 text-xl font-bold">{inr(data.totals.revenueInr)}</p></div>
          <div className="card p-4"><p className="text-xs text-ink-soft dark:text-white/55">Margin</p><p className={`mt-1 text-xl font-bold ${data.totals.marginPct !== null && data.totals.marginPct >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>{data.totals.marginPct === null ? '—' : `${data.totals.marginPct}%`}</p></div>
        </div>
      )}

      {data && data.storage.storedGb !== null && (
        <div className="mb-8 grid gap-4 sm:grid-cols-3">
          <div className="card p-4">
            <p className="text-xs text-ink-soft dark:text-white/55">Storage used ({data.storage.providerLabel})</p>
            <p className="mt-1 text-xl font-bold">{data.storage.storedGb} GB<span className="text-sm font-normal text-ink-soft dark:text-white/50"> / {data.storage.freeStorageGb} GB free</span></p>
            <p className="mt-1 text-xs text-ink-soft dark:text-white/50">{data.storage.storageUsedPctOfFree}% of free tier · est. overage {inr(data.storage.storageCostInr)}/mo beyond free</p>
          </div>
          <div className="card p-4">
            <p className="text-xs text-ink-soft dark:text-white/55">Egress (media rendered in window)</p>
            <p className="mt-1 text-xl font-bold">{data.storage.windowGb} GB<span className="text-sm font-normal text-ink-soft dark:text-white/50"> / {data.storage.freeEgressGb} GB free/mo</span></p>
            <p className="mt-1 text-xs text-ink-soft dark:text-white/50">est. {inr(data.storage.egressCostInr)} · ${data.storage.usdPerGbEgress}/GB beyond free · {data.storage.egressBasisNote}</p>
          </div>
          <div className="card p-4">
            <p className="text-xs text-ink-soft dark:text-white/55">Total infra est. (GPU + storage + egress)</p>
            <p className="mt-1 text-xl font-bold">{inr(Math.round((data.totals.costInr + data.storage.storageCostInr + data.storage.egressCostInr) * 100) / 100)}</p>
            <p className="mt-1 text-xs text-ink-soft dark:text-white/50">for the selected {days === 1 ? '24 hours' : `${days} days`} · storage overage is monthly, not per-window</p>
          </div>
        </div>
      )}

      {!data && <div className="skeleton h-40" />}
      {data && data.providers.length === 0 && (
        <div className="card p-10 text-center text-sm text-ink-soft dark:text-white/60">No image/video renders in this window yet — run one from the playground and it shows up here.</div>
      )}

      <div className="grid gap-4">
        {data?.providers.map((p) => (
          <div key={p.provider} className="card p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-bold">{p.provider} <span className="ml-2 text-xs font-normal text-ink-soft dark:text-white/55">{p.gpuLabel}</span></p>
                <p className="mt-0.5 text-xs text-ink-soft dark:text-white/55">
                  {p.completed} completed · {p.failed} failed/aborted · {p.gpuMinutes} GPU-min · {p.tokensBilled.toLocaleString('en-IN')} flat tokens billed
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-ink-soft dark:text-white/55">cost {inr(p.costInr)} → revenue {inr(p.revenueInr)}</p>
                <p className={`font-bold ${p.marginPct !== null && p.marginPct >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                  {p.marginPct === null ? '—' : `${p.marginPct}% margin`}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {p.models.map((m) => (
                <span key={m.slug} className="rounded-full border border-black/8 bg-white/50 px-2.5 py-0.5 text-[11px] dark:border-white/10 dark:bg-white/5">
                  {m.slug} · {m.capability} · {m.completed}/{m.renders} ok · {m.flatTokens.toLocaleString('en-IN')} tokens
                </span>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input className="input max-w-[180px] py-1.5 text-sm" type="number" step="0.01" min="0.05" max="50" placeholder={`$${p.usdPerHour}/hr — change…`} value={rateInputs[p.provider] ?? ''} onChange={(e) => setRateInputs((r) => ({ ...r, [p.provider]: e.target.value }))} />
              <button className="btn-ghost px-4 py-1.5 text-xs" disabled={saving === p.provider} onClick={() => saveRate(p)}>{saving === p.provider ? 'Saving…' : 'Save rate'}</button>
            </div>
          </div>
        ))}
      </div>

      <div className="card mt-8 p-6">
        <h2 className="font-bold">ℹ️ How this is calculated</h2>
        <ul className="mt-3 list-inside list-disc space-y-1.5 text-sm text-ink-soft dark:text-white/65">
          <li><strong>GPU cost</strong> = total render latency × provider USD/hr × live USD/INR (billing rate). Cold-start boot time is inside the latency window, so it is included.</li>
          <li><strong>Token revenue</strong> = completed renders × flat token fee (image 1,000 / video 8,000) × cheapest top-up pack price — the worst case. Actual revenue is higher.</li>
          <li>Failed and aborted renders cost GPU time but bill nothing — the <strong>failed</strong> count is your invisible cost line.</li>
          <li>Adjust the USD/hr per provider if you switch GPU class in RunPod (it takes effect immediately, no redeploy).</li>
          <li><strong>Storage / egress</strong> = size of each render's media file (captured at completion) vs Supabase free tier (1 GB storage, 5 GB egress). Overage rates: $0.021/GB-mo storage, $0.09/GB egress. Egress is a lower bound — replays add more.</li>
          <li><strong>Reconciliation</strong>: export the CSV and compare its GPU-minutes and ₹ totals against your RunPod billing page for the same window.</li>
        </ul>
      </div>
    </div>
  );
}
